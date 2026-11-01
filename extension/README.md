# AskVdio browser extension

Adds **Index this video** (and **Index playlist**, up to 10 videos) to YouTube. The transcript is read in your
browser and sent to the AskVdio API, so the server never requests anything from YouTube.

Manifest V3. Works in Chrome, Edge and Brave.

## Install (unpacked)

1. Download `askvdio-extension.zip` from the AskVdio site and unzip it (or use this `extension/` folder).
   After changing files here, run `python scripts/package_extension.py` and commit the new zip.
2. `chrome://extensions` → turn on **Developer mode** → **Load unpacked** → pick the folder.
3. Open AskVdio → **Settings** → **Connect extension** (or click **Connect to AskVdio** in the popup).
   The app creates a personal key named "Browser extension" and hands it to the extension. You can revoke it in Settings.

## Deploying somewhere other than the defaults

The extension starts pointed at production: `https://askvdio-api.onrender.com` (API) and
`https://askvdio.vercel.app` (app). For local development, open `http://localhost:5173/app/settings` and click
**Connect extension** there; the app sends its own URLs, so the extension switches to localhost until you
disconnect. If your deployed URLs differ, edit:

- `manifest.json`: `host_permissions` (your API URL) and the `bridge.js` `matches` (your app URL)
- `config.js`: `DEFAULTS` and `APP_ORIGINS`

Then click the reload icon on the extension card. Optionally add `chrome-extension://<extension id>` to the
backend's `ALLOWED_ORIGINS`.

## How it reads a transcript

1. The caption track the page already lists (`captionTracks`), manual captions before auto-generated, English first.
2. If YouTube returns an empty file (it now often requires an extra token), the caption request the player itself
   makes is reused. `content/page-hook.js` records those URLs; if there are none yet, CC is switched on briefly.
3. Otherwise it opens **Show transcript** and reads each line and timestamp from the page.

If all three fail it says "Couldn't read this transcript, try Paste transcript". Playlist videos other than the one
that's open can only use method 1; any that fail are listed so you can index them one by one.

## Files

| File | What it does |
|---|---|
| `background.js` | Stores the key, makes all API calls (`POST /videos/import`, `GET /me/usage`) |
| `content/youtube.js` | Button, transcript reading, playlist import |
| `content/page-hook.js` | Runs in YouTube's page context: player data and caption URLs |
| `content/bridge.js` | Runs on the AskVdio site: receives the key from Settings |
| `popup.*` | Sign-in state, index buttons, progress, today's usage |
