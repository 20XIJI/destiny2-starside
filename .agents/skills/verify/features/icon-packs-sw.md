# Site-wide SSIP icon packs & Service Worker

Starside bundles all referenced site icons without duplication into `site/assets/packs/*.bin` (`SSIP` v1, including `emblems-boot` and `emblems-*` shards) and serves them alongside manifest-versioned HTML/JS/CSS shell assets via a 7-slot strict-whitelist Service Worker (`site/sw.js`, registered by `shell.SW` with `updateViaCache: "none"` and version-skew guard `assets/packs/sw-ver.js`), plus direct parallel loading on `/weapons/index.html` (`window.WPN_PACKS`), bypassing `tcbgw`'s HTTP/1.1 connection serialization and 5-minute TTL.

## Sub-features

- `sw-register` registers `site/sw.js` with `updateViaCache: "none"` on `DOMContentLoaded` + `requestAnimationFrame` on `http:`/`https:` (skipped on `localhost`/`127.0.0.1` unless `?sw=1` is present) and activates cleanly (`navigator.serviceWorker.controller` non-null, `starside-meta-v1` populated with `assets/packs/index.json.gz?v=<PACK_VER>`).
- `sw-shell-cache` caches non-admin/non-rotation static `.js`/`.css` in the 7th cache bucket `starside-shell-v1` (Cache-First keyed by `<url>?__ssv=<8-char-md5>`), serves normal HTML via SWR (`<canon>?__ssv=<PACK_VER>`) and `STRICT_HTML` (`weapons/`, `builds/`, `builds/sets/`, `builds/view/`) network-first with offline fallback, while passing through `api/*`, `admin/*`, `rotation/*`, `sw.js`, `assets/packs/sw-ver.js`, `SEMANTIC_SKIP`, and `.json`/`.json.gz`/`.bin`.
- `sw-version-skew` probes `assets/packs/sw-ver.js?_=<ts>_<seq>` (`cache: 'no-store'`) on HTML navigations; when `remoteVer !== PACK_VER`, SW refuses to cache new HTML under the old version, triggers `self.registration.update()`, and bypasses `starside-shell-v1` for that `resultingClientId` (`freshClients`) so new HTML never pairs with stale cached JS/CSS.
- `sw-pack-intercept` collapses icon requests on icon-heavy pages (`/dps-ranking/index.html` -> `local-dps-ranking.bin`, `/armor-sets/index.html` -> `sets.bin`, `/rotation/index.html` -> `local-raid-guides.bin` + `local-rotation.bin`, `/calc/index.html` -> `local-calc.bin`, `/emblems/index.html` -> `emblems-boot.bin` + `emblems-*.bin`) into `.bin` fetches (`starside-packs-v1`) and serves warm reloads with `0` `.bin`/`.webp`/`.woff2`/JS/CSS requests.
- `sw-canvas-safe` serves same-origin icon `Response` objects that draw cleanly onto `<canvas>` (`toDataURL` succeeds without taint errors, preserving `builds/shot.js` and `img-studio.js`).
- `sw-kill-switch` unregisters all active Service Workers when visiting any page with `?nosw=1`.

## How to get to it (user POV)

- On production (`https://starside.work`), `sw.js` registers automatically on `DOMContentLoaded` + `requestAnimationFrame` on every page.
- On local isolated verification (`http://127.0.0.1:$PORT`), append `?sw=1` once (e.g., `/index.html?sw=1`) to opt in, and append `?nosw=1` to unregister.

## Driving it with playwright-cli

Preconditions:

- Starside is healthy at `http://127.0.0.1:$PORT/` with HTTP access logs written to `$SCRATCH/http.log`.
- CloudBase API and `**/rotation/stats.json` routes are stubbed and `dialog.ss-notice` is dismissed once on the origin.

- **Activate SW on localhost (`sw-register`).** Navigate to `http://127.0.0.1:$PORT/index.html?sw=1`, wait for `navigator.serviceWorker.controller`, and verify `reg.active.state === "activated"`, `controlled === true`, and `caches.keys()` includes `starside-meta-v1` and `starside-shell-v1`.
- **Verify `.bin` pack interception, `starside-shell-v1`, warm reload & Emblems pack (`sw-pack-intercept`, `sw-shell-cache`).**
  - Record line count `L0` of `$SCRATCH/http.log`, navigate to `/dps-ranking/index.html`, and verify log slice has `1` `GET /assets/packs/local-dps-ranking.bin?v=…`, `0` `GET /dps-ranking/icons/*.webp`, and `starside-shell-v1` contains `?__ssv=` entries for `/dps-ranking/index.html` and page JS/CSS.
  - Record `L1` and revisit `/dps-ranking/index.html`: verify `0` `.bin`, `0` `.webp`, `0` `.woff2`, and `0` `.js`/`.css` requests hit the server (only background SWR `sw-ver.js?_=…` and `/dps-ranking/index.html`).
  - Record `L2` and visit `/emblems/index.html`: verify `emblems-boot.bin` is fetched and `emblems` images load (`loadedImgs > 0`). (Note: 2 emblem icons reused on home previews live in `site-misc`, which is outside `emblems/`'s cold-pack allowlist, so seeing `<= 2` individual `emblems/icons/*.webp` fallback hits on cold load is expected zero-duplication behavior.)
- **Verify Canvas non-taint (`sw-canvas-safe`).** On `/dps-ranking/index.html` under SW control, draw the first loaded `main img` onto an offscreen `<canvas>` and assert `canvas.toDataURL('image/png').length > 100`.
- **Verify unregister kill-switch (`sw-kill-switch`).** Navigate to `http://127.0.0.1:$PORT/index.html?nosw=1`, wait ~0.8 s, and assert `(await navigator.serviceWorker.getRegistrations()).length === 0`.
- **Proof.** Capture a viewport screenshot under active SW control (`evidence/icon-packs-sw.png`) and retain `$SCRATCH/http.log` slice counts + `starside-shell-v1` key checks in run notes.

## Gotchas

- `shell.SW` skips registration on `localhost` / `127.0.0.1` unless `?sw=1` is present; meanwhile `assets/boot.js` and `shell.emit_sspre` always bypass `starside-data-v1` / `starside-builds-v1` on `localhost`/`127.0.0.1` (`isLocalHost()`), so local `?sw=1` runs populate `starside-{meta,packs,ico,shell}-v1` but not `starside-data-v1`.
- Because normal HTML uses SWR, a warm reload of `/dps-ranking/index.html` still emits background `GET /assets/packs/sw-ver.js?_=…` and `GET /dps-ranking/index.html` in `http.log` while serving `0` `.bin`/`.webp`/`.woff2`/JS/CSS requests.
- `KEEP_CACHES` has **7** slots (`starside-packs-v1`, `starside-ico-v1`, `starside-meta-v1`, `starside-shell-v1`, `starside-wpn-v1`, `starside-builds-v1`, `starside-data-v1`); `admin/*`, `rotation/*`, `api/*`, `sw.js`, `assets/packs/sw-ver.js`, and `SEMANTIC_SKIP` (`assets/icons/{dust,coin,glimmer,silver}.webp`) always bypass `sw.js`.
