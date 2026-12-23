# Tempo Companion — Free Chess Review

An unofficial Manifest V3 Chrome extension that adds a **Review Free with Dex** button on finished Chess.com and Lichess games so you can open them directly in Tempo.

> **Unofficial companion extension. Not affiliated with Chess.com or Lichess.**

## Privacy & Permissions

- **Zero `permissions`** and **zero `host_permissions`** in `manifest.json`.
- Only injects `content.js` and `content.css` on:
  - `https://www.chess.com/game/*`
  - `https://www.chess.com/analysis/game/*`
  - `https://lichess.org/*`
- Does not make background network requests or collect data. It only opens your configured Tempo URL in a new tab (`noopener,noreferrer`) when you click the button.

## Load Unpacked in Chrome

1. Open `chrome://extensions` in Chrome (or any Chromium browser).
2. Enable **Developer mode** (toggle in the top-right corner).
3. Click **Load unpacked**.
4. Select the `extension/` folder (`d:\chess review\extension`).
5. Open a finished game on Chess.com or Lichess and click **Review Free with Dex**.

## Configure `TEMPO_BASE_URL`

By default, the extension points at a local Tempo server in `content.js`:

```js
const TEMPO_BASE_URL = 'http://127.0.0.1:8080'; // Replace with your deployed Tempo URL
```

Before deploying or publishing:

1. Open `extension/content.js`.
2. Replace `http://127.0.0.1:8080` with your deployed HTTPS Tempo URL (no trailing slash needed).
3. Go to `chrome://extensions` and click the **Reload** icon on **Tempo Companion — Free Chess Review**.

## Package for the Chrome Web Store

Zip the **contents** of `extension/` so that `manifest.json` sits at the root of the archive (not nested inside an extra `extension/` folder).

**PowerShell (Windows):**

```powershell
Compress-Archive -Path "d:\chess review\extension\*" -DestinationPath "d:\chess review\tempo-companion-v1.0.0.zip" -Force
```

**macOS / Linux:**

```bash
cd extension && zip -r ../tempo-companion-v1.0.0.zip manifest.json content.js content.css README.md
```

Upload the resulting `.zip` file in the [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole).

## Files

- `manifest.json` — Manifest V3 metadata and `content_scripts` matches.
- `content.js` — SPA-safe observer, Chess.com/Lichess ID & finish detection, and Tempo deep-link builder.
- `content.css` — Scoped emerald pill styling (`.tempo-ext-*` / `[data-tempo-btn="true"]`).
- `README.md` — Setup, configuration, and packaging guide.

## Local Checks

```bash
node --check extension/content.js
```
