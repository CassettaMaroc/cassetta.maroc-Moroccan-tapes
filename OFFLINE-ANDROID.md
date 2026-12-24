# Cassetta Maroc — Android offline PWA

This branch adds an installable Progressive Web App layer to the existing GitHub Pages catalogue.

## What is included

- `manifest.webmanifest`: standalone Android app metadata.
- `icon.svg`: app icon.
- `service-worker.js`: caches the app shell, same-origin app assets, viewed images/audio, explicitly downloaded media, and Archive.org metadata responses.
- `offline.js`: IndexedDB catalogue backup/restore and an Offline panel to save the catalogue, download cover images, download audio linked in the catalogue, and remove downloaded media.

## Test on Android

1. Merge this branch into `main` (or publish this branch temporarily with GitHub Pages).
2. Open the GitHub Pages URL in Chrome on Android while online.
3. Wait for the page and catalogue to finish loading. The catalogue is automatically saved locally.
4. Open **↓ Offline** in the navigation bar.
5. Select **Download all covers** and **Download Archive.org audio** as desired. Audio can use substantial storage; the app asks for confirmation.
6. In Chrome, use **⋮ → Install app** or **Add to Home screen**.
7. Open the installed app once while online, then enable airplane mode and test search, collection browsing, covers, and downloaded audio.

## Data and playback notes

- The public Google Sheets CSV remains the online source of truth. The normalized catalogue is stored in IndexedDB and restored when offline.
- Visitor/admin permissions are unchanged: visitors browse; the existing admin tools remain online.
- Cover and audio URLs must be publicly accessible. Some hosts block cross-origin downloads or prevent offline caching; those files will be reported as failed.
- Archive.org item links are resolved to audio files using the Archive.org metadata endpoint. Metadata responses are cached for subsequent offline playback.
- YouTube, Instagram, Apple Music previews, Spotify, and other external streaming pages are not downloaded.
- The current music field supports direct audio-file links and Archive.org item URLs. Other link types are skipped.
- Offline media is stored in the browser's Cache Storage for this app on this device. It is not copied into a portable music folder.
- Android/browser storage quotas vary. Large audio downloads may fail if the device runs low on storage or the source server disallows caching.

## Updating the catalogue

When online, tap the existing **Sync** button. A successful refresh updates the app's IndexedDB catalogue. Offline mode uses the last saved catalogue.

## Important

This is a first offline-capable PWA implementation. Test with the actual catalogue and Android devices before announcing it publicly. The service worker is scoped to the GitHub Pages project path.
