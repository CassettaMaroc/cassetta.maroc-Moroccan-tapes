# Cassetta Maroc — Windows self-hosted archive (server milestone 1)

This pull request adds the first self-hosted backend foundation. It is **not yet the production cutover**: the current index.html still contains its legacy Google Sheets/SheetDB browser integration. Do not switch off Google Sheets or publish the new server publicly until the front end is connected to this API and the data migration is checked.

## Architecture

- **Windows PC:** runs FastAPI and stores the SQLite database and uploaded media.
- **Public catalogue:** GET /api/tapes and GET /api/tapes.csv are read-only.
- **Admin:** password login issues a short-lived signed bearer token. All create/update/delete/import/upload routes require that token.
- **Database:** SQLite stores the original sheet columns as JSON so fields such as Artist, Album / Title, Genre / Category, Label / Notes, ART Work, and music survive migration.
- **Media:** cover uploads are stored under server/data/media/covers/; the database stores the relative public path.
- **Android:** the existing PWA offline layer can later cache the new same-origin catalogue and selected media. PWA service workers require HTTPS (or localhost); a phone visiting a plain http://192.168.x.x address will not qualify.

## Install on Windows

1. Install Python 3.11 or newer from python.org. During installation, enable **Add Python to PATH**.
2. Download/clone this repository to the PC that will host the archive.
3. Open PowerShell in the repository folder.
4. Create a virtual environment and install dependencies:

   ~~~powershell
   py -3 -m venv .venv
   .\.venv\Scripts\Activate.ps1
   py -m pip install --upgrade pip
   py -m pip install -r server\requirements.txt
   ~~~

5. Copy server\.env.example to server\.env. Set a unique admin password and generate a long secret key:

   ~~~powershell
   py -c "import secrets; print(secrets.token_urlsafe(48))"
   ~~~

   Keep server\.env private. Do not commit it or share it.

6. Start the local server:

   ~~~powershell
   py -m uvicorn server.app.main:app --host 127.0.0.1 --port 8000
   ~~~

   Open http://127.0.0.1:8000/health. Interactive API documentation is at http://127.0.0.1:8000/docs.

   For LAN-only testing later, bind to 0.0.0.0 and allow port 8000 only on the private Windows network profile. Do not expose this raw port to the internet.

## Import the current Google Sheets catalogue

1. In Google Sheets, export the source tab as **CSV UTF-8**.
2. Sign in to /api/admin/login using the configured password. The API returns an access_token.
3. Upload the CSV to POST /api/admin/import-csv with the bearer token. Use replace=true only when intentionally replacing the whole database.
4. Check /api/tapes and compare the record count and sample records against the sheet before changing the public site.

Example PowerShell commands (replace the password and CSV path):

~~~powershell
$login = Invoke-RestMethod -Method Post -Uri http://127.0.0.1:8000/api/admin/login -ContentType 'application/json' -Body (@{password='YOUR_ADMIN_PASSWORD'} | ConvertTo-Json)
$headers = @{ Authorization = "Bearer $($login.access_token)" }
Invoke-RestMethod -Method Post -Uri http://127.0.0.1:8000/api/admin/import-csv -Headers $headers -Form @{ file = Get-Item '.\cassettes.csv' }
~~~

## API

| Method | Endpoint | Access |
|---|---|---|
| GET | /api/tapes | Public read-only |
| GET | /api/tapes.csv | Public read-only CSV |
| POST | /api/admin/login | Public login |
| GET | /api/admin/tapes | Admin |
| POST | /api/admin/tapes | Admin |
| PUT | /api/admin/tapes/{ref} | Admin |
| DELETE | /api/admin/tapes/{ref} | Admin |
| POST | /api/admin/covers/{ref} | Admin cover upload |
| POST | /api/admin/import-csv | Admin CSV import |

## Data and safety notes

- Back up server/data/cassetta_maroc.sqlite3 and the complete server/data/media/ folder together. Keep at least one copy on a separate external drive.
- Do not commit server/.env, the SQLite database, uploaded covers, or audio files.
- The first version stores metadata and cover images. Audio-library hosting and per-device selective audio downloads are a separate step; streaming links are not automatically downloaded.
- For secure access from outside your home, use a private HTTPS network such as Tailscale. Keep admin routes behind that private access. The public read-only catalogue can be exposed separately after HTTPS, firewall, authentication, backup, and front-end checks.
- This is a development foundation, not a hardened public production deployment.
