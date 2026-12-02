# Browser extension (Milestone 15)

`extension/` — Manifest V3, plain JavaScript, no build step, no third-party code. Chrome, Edge, Brave and other
Chromium browsers; Firefox (≥ 121) uses the same files (`browser_specific_settings` is set). Safari needs conversion
with `xcrun safari-web-extension-converter` (not done).

## What it does
* **Toolbar popup**: save the current page, or your current selection, with an optional note; search your vault from
  the popup. ⌘/Ctrl+Shift+B opens it.
* **Right-click menu**: *Save selection*, *Save link*, *Save page*. Result: a badge ✓ (or ! on failure).
* Everything is saved as a **proposal** in the Memory Inbox (selection quoted with its source URL); you approve it there.
  Page text is read only from the tab you act on, only when you click (`activeTab` + `scripting`).

## Permissions (minimal by design)
`activeTab`, `contextMenus`, `storage`, `scripting`; host access only to `http://127.0.0.1/*` and `http://localhost/*`.
No content scripts, no `<all_urls>`, no `tabs`, `history`, `cookies` or `webRequest`. Checked by a test
(test/extension.test.ts). Your key is stored in the extension's local storage.

## Setup
1. `brain token create browser --write propose` (read access lets the popup search; `--sensitive` is off).
2. Load it: `chrome://extensions` → Developer mode → *Load unpacked* → the `extension/` folder (or
   `scripts/pack-extension.sh` for a zip). Firefox: `about:debugging` → *Load Temporary Add-on* → `manifest.json`.
3. Extension options: app address (default `http://127.0.0.1:7878`, the macOS app and `brain ui` default) and the key.

## Server side
The local API accepts `chrome-extension://`, `moz-extension://` and `safari-web-extension://` origins **only** on `/v1`
(scoped keys required, CORS preflight answered) — never on the app's own `/api`. Ordinary websites are refused.

## Verification
Tested: manifest minimality, proposal building, CORS preflight, key auth, arrival in the Memory Inbox, origin refusals
(live API, Node). **Not tested in a real browser**: loading the unpacked extension, the popup UI, context menus.
Not built: reading mode, annotations stored on the page, Safari package, store listings.
