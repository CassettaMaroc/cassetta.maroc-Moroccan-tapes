/* Cassetta Maroc: Android PWA + offline catalogue/media */
(() => {
  "use strict";
  const DB_NAME = "cassetta-maroc-offline";
  const DB_VERSION = 1;
  const MEDIA_CACHE = "cassetta-maroc-v1-media";
  let dbPromise;

  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains("catalogue")) db.createObjectStore("catalogue", {keyPath:"id"});
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return dbPromise;
  }

  async function storeCatalogue(tapes) {
    if (!Array.isArray(tapes) || !tapes.length) return;
    if (navigator.storage && navigator.storage.persist) {
      try { await navigator.storage.persist(); } catch (_) {}
    }
    const db = await openDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction("catalogue", "readwrite");
      tx.objectStore("catalogue").put({id:"main", savedAt:Date.now(), data:tapes});
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  }

  async function restoreCatalogue() {
    try {
      const db = await openDB();
      const saved = await new Promise((resolve, reject) => {
        const tx = db.transaction("catalogue", "readonly");
        const req = tx.objectStore("catalogue").get("main");
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
      if (!saved || !Array.isArray(saved.data) || !saved.data.length) return false;
      if (typeof ALL_TAPES !== "undefined" && !ALL_TAPES.length) {
        ALL_TAPES = saved.data;
        if (typeof renderDashboard === "function") renderDashboard();
        if (typeof renderCollection === "function") renderCollection();
        if (typeof doSearch === "function") doSearch();
        if (typeof buildFilters === "function") buildFilters();
        if (typeof setStatus === "function") setStatus("ok", "Offline catalogue ready · " + saved.data.length + " cassettes");
      }
      return true;
    } catch (error) {
      console.warn("Offline catalogue restore failed", error);
      return false;
    }
  }

  async function getRegistration() {
    if (!("serviceWorker" in navigator)) throw new Error("Service workers are not supported in this browser.");
    return navigator.serviceWorker.ready;
  }

  function workerRequest(url) {
    return getRegistration().then(reg => {
      const worker = reg.active || reg.waiting || reg.installing;
      if (!worker) throw new Error("Offline worker is not ready. Reload the app and try again.");
      return new Promise((resolve, reject) => {
        const channel = new MessageChannel();
        const timeout = setTimeout(() => reject(new Error("Media download timed out.")), 120000);
        channel.port1.onmessage = event => {
          clearTimeout(timeout);
          event.data && event.data.ok ? resolve(event.data) : reject(new Error(event.data?.error || "Could not save media."));
        };
        worker.postMessage({type:"CACHE_MEDIA", url}, [channel.port2]);
      });
    });
  }

  function safeArtwork(tape) {
    if (!tape || !tape.artwork) return "";
    try {
      return typeof fixArtUrl === "function" ? fixArtUrl(tape.artwork) : tape.artwork;
    } catch (_) { return ""; }
  }

  function archiveItemId(value) {
    const match = String(value || "").match(/archive\.org\/(?:details|download)\/([^/?#]+)/i);
    return match ? decodeURIComponent(match[1]) : "";
  }

  async function audioUrlsForTape(tape) {
    const value = String(tape.music || "").trim();
    if (!value) return [];
    if (/\.(mp3|ogg|wav|m4a|flac|aac|opus)(\?.*)?$/i.test(value)) return [value];
    const id = archiveItemId(value);
    if (!id) return [];
    const response = await fetch("https://archive.org/metadata/" + encodeURIComponent(id));
    if (!response.ok) throw new Error("Archive.org metadata unavailable for " + (tape.artist || tape.ref));
    const metadata = await response.json();
    const files = (metadata.files || [])
      .filter(file => /\.(mp3|ogg|flac|m4a|opus)$/i.test(file.name || "") && file.source !== "metadata")
      .sort((a,b) => {
        const score = f => /\.mp3$/i.test(f.name) ? 0 : /\.ogg$/i.test(f.name) ? 1 : 2;
        return score(a) - score(b);
      });
    const seen = new Set();
    return files.filter(file => {
      const base = file.name.replace(/\.(mp3|ogg|flac|m4a|opus)$/i, "").toLowerCase();
      if (seen.has(base)) return false;
      seen.add(base);
      return true;
    }).map(file => "https://archive.org/download/" + encodeURIComponent(id) + "/" + file.name.split("/").map(encodeURIComponent).join("/"));
  }

  async function mediaKeys() {
    if (!("caches" in window)) return [];
    try {
      const cache = await caches.open(MEDIA_CACHE);
      return await cache.keys();
    } catch (_) { return []; }
  }

  function injectUI() {
    if (document.getElementById("cm-offline-button")) return;
    const nav = document.getElementById("masthead");
    if (nav) {
      const button = document.createElement("button");
      button.id = "cm-offline-button";
      button.type = "button";
      button.textContent = "↓ Offline";
      button.style.cssText = "border:1px solid #d9e1d9;background:#f4f8f3;color:#1f4d35;border-radius:7px;padding:7px 10px;font:600 12px Arial;white-space:nowrap;margin-left:6px";
      button.addEventListener("click", openPanel);
      (nav.querySelector(".nav-right") || nav).appendChild(button);
    }

    const style = document.createElement("style");
    style.textContent = "#cm-offline-panel{position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,.45);display:none;align-items:flex-end;justify-content:center;padding:12px;font-family:Arial,sans-serif}#cm-offline-panel.open{display:flex}#cm-offline-card{background:#fff;color:#202820;width:min(100%,520px);max-height:85vh;overflow:auto;border-radius:16px;padding:20px;box-shadow:0 10px 40px #0003}#cm-offline-card h2{font-size:20px;margin:0 0 8px}#cm-offline-card p{font-size:13px;line-height:1.5;color:#606960;margin:8px 0}#cm-offline-card button{font:600 13px Arial;border-radius:8px;padding:11px 13px;border:1px solid #d7dfd7;background:#f6f8f5;color:#23452e;margin:5px 5px 5px 0}#cm-offline-card button.primary{background:#1f4d35;color:white;border-color:#1f4d35}#cm-offline-card button:disabled{opacity:.5}#cm-offline-progress{height:7px;background:#e9eee9;border-radius:9px;overflow:hidden;margin:12px 0}#cm-offline-progress>i{display:block;height:100%;width:0;background:#1f4d35;transition:width .2s}#cm-offline-status{font-size:12px;color:#526052;min-height:18px}#cm-offline-close{float:right}";
    document.head.appendChild(style);

    const panel = document.createElement("div");
    panel.id = "cm-offline-panel";
    panel.innerHTML = '<section id="cm-offline-card" role="dialog" aria-modal="true" aria-labelledby="cm-offline-title"><button id="cm-offline-close" type="button">Close ✕</button><h2 id="cm-offline-title">Cassetta Maroc Offline</h2><p id="cm-offline-summary">Save the catalogue, cassette covers and Archive.org audio on this phone. Downloads use your phone storage.</p><p id="cm-offline-storage">Checking storage…</p><div id="cm-offline-progress"><i></i></div><div id="cm-offline-status" aria-live="polite">Preparing offline tools…</div><div style="margin-top:12px"><button class="primary" id="cm-save-catalogue">Save catalogue</button><button id="cm-save-covers">Download all covers</button><button id="cm-save-audio">Download Archive.org audio</button><button id="cm-clear-media">Remove downloaded media</button></div><p>Audio downloads include only direct audio files and files found in Archive.org items linked in your catalogue. External YouTube, Instagram and Apple Music previews are not downloaded.</p></section>';
    panel.addEventListener("click", event => { if (event.target === panel) panel.classList.remove("open"); });
    document.body.appendChild(panel);
    document.getElementById("cm-offline-close").addEventListener("click", () => panel.classList.remove("open"));
    document.getElementById("cm-save-catalogue").addEventListener("click", async () => {
      try { await storeCatalogue(typeof ALL_TAPES !== "undefined" ? ALL_TAPES : []); setMessage("Catalogue saved on this phone."); } catch(e) { setMessage(e.message); }
    });
    document.getElementById("cm-save-covers").addEventListener("click", downloadCovers);
    document.getElementById("cm-save-audio").addEventListener("click", downloadAudio);
    document.getElementById("cm-clear-media").addEventListener("click", clearMedia);
    refreshStorage();
  }

  function openPanel() {
    injectUI();
    document.getElementById("cm-offline-panel").classList.add("open");
    refreshStorage();
  }

  function setMessage(message, progress) {
    const status = document.getElementById("cm-offline-status");
    const bar = document.querySelector("#cm-offline-progress > i");
    if (status) status.textContent = message;
    if (bar && typeof progress === "number") bar.style.width = Math.max(0, Math.min(100, progress)) + "%";
  }

  async function refreshStorage() {
    const el = document.getElementById("cm-offline-storage");
    if (!el) return;
    const keys = await mediaKeys();
    let quotaText = "";
    if (navigator.storage && navigator.storage.estimate) {
      try {
        const estimate = await navigator.storage.estimate();
        const used = (estimate.usage || 0) / 1048576;
        const quota = (estimate.quota || 0) / 1048576;
        quotaText = " · " + used.toFixed(1) + " MB used of " + quota.toFixed(0) + " MB estimated";
      } catch (_) {}
    }
    el.textContent = keys.length + " media files saved" + quotaText;
  }

  async function downloadCovers() {
    const tapes = typeof ALL_TAPES !== "undefined" ? ALL_TAPES : [];
    const urls = [...new Set(tapes.map(safeArtwork).filter(url => /^https?:\/\//i.test(url)))];
    if (!urls.length) { setMessage("No cover image links were found in the catalogue."); return; }
    await downloadList(urls, "covers");
  }

  async function downloadAudio() {
    const tapes = typeof ALL_TAPES !== "undefined" ? ALL_TAPES : [];
    const withAudio = tapes.filter(tape => tape.music);
    if (!withAudio.length) { setMessage("No audio links were found in the catalogue."); return; }
    const urls = [];
    let skipped = 0;
    setMessage("Reading Archive.org audio lists…", 0);
    for (let i = 0; i < withAudio.length; i++) {
      try { urls.push(...await audioUrlsForTape(withAudio[i])); }
      catch (error) { skipped++; console.warn(error); }
    }
    const unique = [...new Set(urls)];
    if (!unique.length) { setMessage("No downloadable audio files found. " + skipped + " item(s) could not be read."); return; }
    const estimate = "Found " + unique.length + " audio file(s)" + (skipped ? "; " + skipped + " item(s) unavailable." : ".");
    if (!confirm(estimate + " They may use substantial phone storage. Continue?")) return;
    await downloadList(unique, "audio");
    if (skipped) setMessage("Audio saved where available. " + skipped + " Archive.org item(s) could not be read.");
  }

  async function downloadList(urls, label) {
    let done = 0, failed = 0;
    for (const url of urls) {
      try { await workerRequest(url); } catch (error) { failed++; console.warn("Offline media:", url, error); }
      done++;
      setMessage("Saving " + label + " · " + done + "/" + urls.length + (failed ? " · " + failed + " failed" : ""), done / urls.length * 100);
    }
    await refreshStorage();
    setMessage(label + " download finished · " + (done - failed) + " saved · " + failed + " failed", 100);
  }

  async function clearMedia() {
    if (!confirm("Remove all downloaded covers and audio from this phone? The catalogue will remain saved.")) return;
    await caches.delete(MEDIA_CACHE);
    await refreshStorage();
    setMessage("Downloaded media removed.");
  }

  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    const swUrl = new URL("./service-worker.js", location.href);
    navigator.serviceWorker.register(swUrl, {scope:"./"}).then(() => {
      console.info("Cassetta Maroc offline support ready.");
    }).catch(error => console.warn("Service worker registration failed:", error));
  }

  window.CassettaOffline = {
    saveCatalogue: storeCatalogue,
    restore: restoreCatalogue,
    openPanel,
    refresh: refreshStorage
  };

  document.addEventListener("DOMContentLoaded", () => {
    injectUI();
    if (typeof ALL_TAPES !== "undefined" && ALL_TAPES.length) storeCatalogue(ALL_TAPES).catch(() => {});
  });
})();
