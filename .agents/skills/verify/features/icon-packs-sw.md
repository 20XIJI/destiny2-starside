# Site-wide SSIP icon packs & Service Worker

Starside bundles referenced icons into binary packs (`site/assets/packs/*.bin`) and serves them alongside manifest-versioned HTML/JS/CSS shell assets through `site/sw.js` with cross-version skew protection (`assets/packs/sw-ver.js`), warm-reload caching, canvas-safe icon responses, and a `?nosw=1` unregister kill-switch.

## Sub-features

- `sw-register` registers `site/sw.js` automatically in production and on `127.0.0.1`/`localhost` when opted in with `?sw=1`.
- `sw-shell-cache` caches non-admin/non-rotation static JS/CSS and HTML (SWR for normal pages, network-first for strict dynamic pages) while bypassing `/api`, `/admin/`, `/rotation/`, and `sw-ver.js`.
- `sw-version-skew` detects version bumps in `assets/packs/sw-ver.js` so new HTML never pairs with stale cached JS/CSS.
- `sw-pack-intercept` collapses icon requests into `.bin` pack fetches on cold loads and serves warm reloads without re-fetching icons or shell JS/CSS.
- `sw-canvas-safe` serves icon responses that draw onto `<canvas>` without tainting PNG exports.
- `sw-kill-switch` unregisters all active Service Workers when visiting any page with `?nosw=1`.

## How to get to it (user POV)

- On production (`https://starside.work`), the Service Worker activates automatically on every page.
- Locally on `http://127.0.0.1:$PORT`, visit any page with `?sw=1` to activate and `?nosw=1` to unregister.

## Driving it with verify_site.cjs & playwright-cli

Preconditions:

- `node tools/verify_site.cjs --doctor` passes.

- **Automated SW activation, cross-version skew bypass & kill-switch (`sw-register`, `sw-shell-cache`, `sw-version-skew`, `sw-kill-switch`).** Run `node tools/verify_site.cjs --probe sw-skew`. Expect `probes 1/1` (registers SW on `?sw=1`, populates `starside-shell-v1`, verifies SWR reload #1 coherence, verifies reload #2 after `sw-ver.js` version bump receives matching new HTML + new JS without stale cache mix, and confirms `?nosw=1` clears all registrations).
- **Cold pack interception, warm reload & Canvas non-taint (`sw-pack-intercept`, `sw-canvas-safe`).** In an isolated `playwright-cli -s="$RUN_ID"` session logging HTTP requests to `$SCRATCH/http.log`, visit `/index.html?sw=1`, navigate to `/dps-ranking/index.html` (confirm `.bin` pack fetch and `0` individual icon hits), revisit `/dps-ranking/index.html` (confirm `0` `.bin`/`.webp`/`.js`/`.css` hits), draw a loaded `main img` onto an offscreen `<canvas>` (`toDataURL().length > 100`), then visit `/index.html?nosw=1`.
- **Proof.** Run `playwright-cli -s="$RUN_ID" screenshot --filename="evidence/icon-packs-sw.png"` and record `$SCRATCH/http.log` request counts.

## Gotchas

- `localhost` / `127.0.0.1` skips SW registration unless `?sw=1` is passed, and data-payload Cache API buckets bypass localhost so local rebuilds are never served stale.
- Normal HTML pages use SWR: warm reloads still log background `sw-ver.js` and HTML revalidation requests while serving `0` icon/JS/CSS network fetches.
- A couple of emblem icons shared with home previews live in a shared pack rather than the emblems cold-pack list, so `<= 2` individual fallback icon fetches on cold `/emblems/` load are expected.
