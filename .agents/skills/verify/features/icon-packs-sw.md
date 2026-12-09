# Site-wide SSIP icon packs & Service Worker

Starside bundles all referenced site icons without duplication into `site/assets/packs/*.bin` (`SSIP` v1) and serves them via a strict-whitelist Service Worker (`site/sw.js`, registered by `shell.SW` with `updateViaCache: "none"`) plus direct parallel loading on `/weapons/index.html` (`window.WPN_PACKS`), bypassing `tcbgw`'s HTTP/1.1 6-connection serialization and 5-minute cache limit.

## Sub-features

- `sw-register` registers `site/sw.js` with `updateViaCache: "none"` on `https:` (and on `localhost`/`127.0.0.1` only when `?sw=1` is present) and activates cleanly (`navigator.serviceWorker.controller` non-null).
- `sw-pack-intercept` collapses 100+ icon requests on icon-heavy pages (`/dps-ranking/index.html`, `/armor-sets/index.html`, `/rotation/index.html` mapped to both `local-raid-guides` and `local-rotation`, `/calc/index.html` using `local-calc.bin` alongside shared packs, and dynamically rendered `/builds/index.html` spanning multiple packs) into `.bin` pack fetches (`starside-packs-v1`) with `0` individual packed icon requests, and serves warm reloads with `0` network icon/pack/font requests.
- `sw-canvas-safe` serves same-origin icon `Response` objects that draw cleanly onto `<canvas>` (`toDataURL` succeeds without taint errors, preserving `builds/shot.js`).
- `sw-kill-switch` unregisters all active Service Workers when visiting any page with `?nosw=1`.

## How to get to it (user POV)

- On production (`https://starside.work`), `sw.js` registers automatically on `window.load` on every page.
- On local isolated verification (`http://127.0.0.1:$PORT`), append `?sw=1` once (e.g. `/index.html?sw=1`) to opt in, and append `?nosw=1` to unregister.

## Driving it with playwright-cli

Preconditions:

- Starside is healthy at `http://127.0.0.1:$PORT/` with HTTP access logs written to `$SCRATCH/http.log`.
- CloudBase API requests are stubbed and `dialog.ss-notice` is dismissed once on the origin.

- **Activate SW on localhost (`sw-register`).** Navigate to `http://127.0.0.1:$PORT/index.html?sw=1`, wait ~1s, and run `playwright-cli -s="$RUN_ID" --raw eval "async () => { const reg = await navigator.serviceWorker.ready; return {state: reg.active?.state, controlled: !!navigator.serviceWorker.controller}; }"`. Result is `{state: "activated", controlled: true}`.
- **Verify `.bin` pack interception & warm reload (`sw-pack-intercept`).** Record current line count of `$SCRATCH/http.log`, navigate to `/dps-ranking/index.html`, scroll to `y=900` (`behavior: 'instant'`), and verify visible images are loaded (`ok === vis`) while `$SCRATCH/http.log` shows `1` request for `/assets/packs/local-dps-ranking.bin?v=…` and `0` requests for `/dps-ranking/icons/*.webp`. Navigate to `/dps-ranking/index.html` a second time and verify `0` `.bin` and `0` `.webp` requests hit the server. Repeat on `/armor-sets/index.html` (`1` request for `sets.bin`, `0` `/armor-sets/icons/*.png`), `/rotation/index.html` (`local-raid-guides.bin` + `local-rotation.bin`, `0` `/rotation/icons/*.webp`), and `/calc/index.html` (`local-calc.bin` + shared packs, `0` `/calc/icons/*.webp`).
- **Verify Canvas non-taint (`sw-canvas-safe`).** On a SW-controlled page with loaded icons, draw the first loaded `main img` to an offscreen `<canvas>` and assert `canvas.toDataURL('image/png').length > 100`.
- **Verify unregister kill-switch (`sw-kill-switch`).** Navigate to `http://127.0.0.1:$PORT/index.html?nosw=1`, wait ~0.8s, and run `playwright-cli -s="$RUN_ID" --raw eval "async () => (await navigator.serviceWorker.getRegistrations()).length"`. Result is `0`.
- **Proof.** Capture a viewport screenshot of `/dps-ranking/index.html` or `/builds/index.html` under active SW control (`evidence/icon-packs-sw.png`) and retain the server log slice counts in run notes.

## Gotchas

- `shell.SW` intentionally skips registration on `localhost` / `127.0.0.1` without `?sw=1` so local editing is never obscured by stale SW caches.
- `sw.js` intercepts and caches `assets/fonts/*.woff2` (in `starside-ico-v1`) as well as packed `.webp` / `armor-sets/icons/*.png` icons (note `/rotation/` maps to both `local-raid-guides` and `local-rotation`, and `/calc/` uses `local-calc.bin` plus shared `builds-*` / `wpn-*` / `docs-assets` packs in `assets/packs/index.json.gz`), and internally caches `assets/packs/index.json.gz?v=` (`starside-meta-v1`) and `*.bin?v=` (`starside-packs-v1`). Semantic currency icons (`assets/icons/{dust,coin,glimmer,silver}.webp`) and other non-icon/non-font resources (HTML, JS, CSS, JSON, `rotation/*.json`, `/api`) pass through uncached by `sw.js`.
- `shell.SW` only registers `sw.js` on `https:` or `localhost` / `127.0.0.1` with `?sw=1`.
