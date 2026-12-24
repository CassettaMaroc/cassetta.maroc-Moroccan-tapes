from __future__ import annotations

import base64
import csv
import hashlib
import hmac
import io
import json
import os
import secrets
import sqlite3
import time
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, File, Header, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

ROOT = Path(__file__).resolve().parents[2]
load_dotenv(ROOT / "server" / ".env")
DATA_DIR = Path(os.getenv("CM_DATA_DIR", str(ROOT / "server" / "data"))).resolve()
MEDIA_DIR = DATA_DIR / "media"
COVERS_DIR = MEDIA_DIR / "covers"
DB_PATH = DATA_DIR / "cassetta_maroc.sqlite3"
for directory in (DATA_DIR, MEDIA_DIR, COVERS_DIR):
    directory.mkdir(parents=True, exist_ok=True)

APP_SECRET = os.getenv("CM_SECRET_KEY", "").strip()
if not APP_SECRET:
    secret_file = DATA_DIR / ".secret_key"
    if secret_file.exists():
        APP_SECRET = secret_file.read_text(encoding="utf-8").strip()
    else:
        APP_SECRET = secrets.token_urlsafe(48)
        secret_file.write_text(APP_SECRET, encoding="utf-8")
        try:
            secret_file.chmod(0o600)
        except OSError:
            pass

ADMIN_PASSWORD = os.getenv("CM_ADMIN_PASSWORD", "")
ALLOWED_ORIGINS = [
    value.strip()
    for value in os.getenv("CM_ALLOWED_ORIGINS", "http://localhost:8000").split(",")
    if value.strip()
]
TOKEN_TTL_SECONDS = 60 * 60 * 12
MAX_COVER_BYTES = 12 * 1024 * 1024
ALLOWED_IMAGE_TYPES = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
    "image/gif": ".gif",
}

app = FastAPI(title="Cassetta Maroc API", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)
app.mount("/media", StaticFiles(directory=str(MEDIA_DIR)), name="media")


def connect() -> sqlite3.Connection:
    connection = sqlite3.connect(DB_PATH)
    connection.row_factory = sqlite3.Row
    return connection


def init_db() -> None:
    with connect() as db:
        db.execute("""
            CREATE TABLE IF NOT EXISTS tapes (
                ref TEXT PRIMARY KEY,
                data_json TEXT NOT NULL,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            )
        """)
        db.execute("CREATE INDEX IF NOT EXISTS idx_tapes_updated ON tapes(updated_at)")


init_db()


class LoginInput(BaseModel):
    password: str = Field(min_length=1, max_length=256)


class TapeInput(BaseModel):
    data: dict[str, Any]


def issue_token() -> str:
    expires = int(time.time()) + TOKEN_TTL_SECONDS
    payload = f"admin:{expires}:{secrets.token_urlsafe(12)}".encode()
    encoded = base64.urlsafe_b64encode(payload).decode().rstrip("=")
    signature = hmac.new(APP_SECRET.encode(), encoded.encode(), hashlib.sha256).hexdigest()
    return f"{encoded}.{signature}"


def valid_token(token: str) -> bool:
    try:
        encoded, supplied_signature = token.split(".", 1)
        expected = hmac.new(APP_SECRET.encode(), encoded.encode(), hashlib.sha256).hexdigest()
        if not hmac.compare_digest(supplied_signature, expected):
            return False
        padded = encoded + "=" * (-len(encoded) % 4)
        payload = base64.urlsafe_b64decode(padded).decode()
        role, expiry, _nonce = payload.split(":", 2)
        return role == "admin" and int(expiry) > int(time.time())
    except (ValueError, TypeError, UnicodeDecodeError):
        return False


def require_admin(authorization: str | None = Header(default=None)) -> None:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Admin sign-in required")
    if not valid_token(authorization[7:].strip()):
        raise HTTPException(status_code=401, detail="Session expired or invalid")


def get_ref(data: dict[str, Any]) -> str:
    ref = str(data.get("REF") or data.get("ref") or "").strip()
    if not ref:
        raise HTTPException(status_code=422, detail="Every cassette needs a REF value")
    return ref


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "Cassetta Maroc API"}


@app.get("/api/tapes")
def list_tapes() -> list[dict[str, Any]]:
    """Public, read-only catalogue using the original sheet column names."""
    with connect() as db:
        rows = db.execute("SELECT data_json FROM tapes ORDER BY CAST(ref AS INTEGER), ref").fetchall()
    return [json.loads(row["data_json"]) for row in rows]


@app.get("/api/tapes.csv", response_class=PlainTextResponse)
def tapes_csv() -> str:
    with connect() as db:
        rows = db.execute("SELECT data_json FROM tapes ORDER BY CAST(ref AS INTEGER), ref").fetchall()
    records = [json.loads(row["data_json"]) for row in rows]
    if not records:
        return ""
    columns: list[str] = []
    for record in records:
        for key in record:
            if key not in columns:
                columns.append(key)
    output = io.StringIO(newline="")
    writer = csv.DictWriter(output, fieldnames=columns, extrasaction="ignore")
    writer.writeheader()
    writer.writerows(records)
    return output.getvalue()


@app.post("/api/admin/login")
def admin_login(payload: LoginInput) -> dict[str, str | int]:
    if not ADMIN_PASSWORD:
        raise HTTPException(status_code=503, detail="Set CM_ADMIN_PASSWORD and restart the server")
    if not hmac.compare_digest(payload.password, ADMIN_PASSWORD):
        raise HTTPException(status_code=401, detail="Incorrect password")
    return {"access_token": issue_token(), "token_type": "bearer", "expires_in": TOKEN_TTL_SECONDS}


@app.get("/api/admin/tapes", dependencies=[Depends(require_admin)])
def admin_list_tapes() -> list[dict[str, Any]]:
    return list_tapes()


@app.post("/api/admin/tapes", dependencies=[Depends(require_admin)])
def create_tape(payload: TapeInput) -> dict[str, Any]:
    data = dict(payload.data)
    ref = get_ref(data)
    data["REF"] = ref
    try:
        with connect() as db:
            db.execute("INSERT INTO tapes(ref, data_json) VALUES (?, ?)", (ref, json.dumps(data, ensure_ascii=False)))
    except sqlite3.IntegrityError:
        raise HTTPException(status_code=409, detail=f"Cassette REF {ref} already exists")
    return data


@app.put("/api/admin/tapes/{ref}", dependencies=[Depends(require_admin)])
def update_tape(ref: str, payload: TapeInput) -> dict[str, Any]:
    data = dict(payload.data)
    data["REF"] = ref
    with connect() as db:
        result = db.execute(
            "UPDATE tapes SET data_json=?, updated_at=CURRENT_TIMESTAMP WHERE ref=?",
            (json.dumps(data, ensure_ascii=False), ref),
        )
        if result.rowcount == 0:
            raise HTTPException(status_code=404, detail="Cassette not found")
    return data


@app.delete("/api/admin/tapes/{ref}", dependencies=[Depends(require_admin)])
def delete_tape(ref: str) -> dict[str, str]:
    with connect() as db:
        result = db.execute("DELETE FROM tapes WHERE ref=?", (ref,))
        if result.rowcount == 0:
            raise HTTPException(status_code=404, detail="Cassette not found")
    return {"status": "deleted", "ref": ref}


@app.post("/api/admin/covers/{ref}", dependencies=[Depends(require_admin)])
async def upload_cover(ref: str, file: UploadFile = File(...)) -> dict[str, str]:
    extension = ALLOWED_IMAGE_TYPES.get(file.content_type or "")
    if not extension:
        raise HTTPException(status_code=415, detail="Upload a JPG, PNG, WEBP or GIF image")
    content = await file.read(MAX_COVER_BYTES + 1)
    if len(content) > MAX_COVER_BYTES:
        raise HTTPException(status_code=413, detail="Cover image must be 12 MB or smaller")
    if not content:
        raise HTTPException(status_code=400, detail="The uploaded file is empty")
    signatures = {
        ".jpg": content.startswith(b"\xff\xd8\xff"),
        ".png": content.startswith(b"\x89PNG\r\n\x1a\n"),
        ".gif": content.startswith((b"GIF87a", b"GIF89a")),
        ".webp": len(content) >= 12 and content[:4] == b"RIFF" and content[8:12] == b"WEBP",
    }
    if not signatures.get(extension, False):
        raise HTTPException(status_code=415, detail="Image content does not match its file type")
    safe_ref = "".join(ch for ch in ref if ch.isalnum() or ch in "-_")[:48] or "tape"
    filename = f"{safe_ref}-{secrets.token_hex(6)}{extension}"
    destination = COVERS_DIR / filename
    destination.write_bytes(content)
    public_path = f"/media/covers/{filename}"
    with connect() as db:
        row = db.execute("SELECT data_json FROM tapes WHERE ref=?", (ref,)).fetchone()
        if not row:
            destination.unlink(missing_ok=True)
            raise HTTPException(status_code=404, detail="Cassette not found")
        data = json.loads(row["data_json"])
        data["ART Work"] = public_path
        db.execute(
            "UPDATE tapes SET data_json=?, updated_at=CURRENT_TIMESTAMP WHERE ref=?",
            (json.dumps(data, ensure_ascii=False), ref),
        )
    return {"ref": ref, "artwork": public_path}


@app.post("/api/admin/import-csv", dependencies=[Depends(require_admin)])
async def import_csv(file: UploadFile = File(...), replace: bool = False) -> dict[str, int]:
    raw = await file.read(20 * 1024 * 1024 + 1)
    if len(raw) > 20 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="CSV must be 20 MB or smaller")
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise HTTPException(status_code=400, detail="CSV must be UTF-8 encoded")
    csv_rows = list(csv.reader(io.StringIO(text)))
    header_index = next(
        (index for index, row in enumerate(csv_rows[:8])
         if {"REF", "Artist"}.issubset({str(cell).strip() for cell in row})),
        None,
    )
    if header_index is None:
        raise HTTPException(status_code=400, detail="Could not find a CSV header row containing both REF and Artist")
    reader = csv.DictReader(io.StringIO(text), fieldnames=[str(cell).strip() for cell in csv_rows[header_index]])
    for _ in range(header_index + 1):
        next(reader, None)
    imported = 0
    skipped = 0
    with connect() as db:
        if replace:
            db.execute("DELETE FROM tapes")
        for row in reader:
            data = {str(k).strip(): (v or "").strip() for k, v in row.items() if k}
            ref = str(data.get("REF") or "").strip()
            if not ref or not any(data.values()):
                skipped += 1
                continue
            db.execute(
                """INSERT INTO tapes(ref, data_json) VALUES (?, ?)
                   ON CONFLICT(ref) DO UPDATE SET
                     data_json=excluded.data_json, updated_at=CURRENT_TIMESTAMP""",
                (ref, json.dumps(data, ensure_ascii=False)),
            )
            imported += 1
    return {"imported": imported, "skipped": skipped}


@app.get("/")
def home() -> FileResponse:
    return FileResponse(ROOT / "index.html")


@app.get("/{asset_name}")
def root_asset(asset_name: str) -> FileResponse:
    allowed = {"offline.js", "service-worker.js", "manifest.webmanifest", "icon.svg"}
    if asset_name not in allowed:
        raise HTTPException(status_code=404, detail="Not found")
    path = ROOT / asset_name
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Not found")
    return FileResponse(path)
