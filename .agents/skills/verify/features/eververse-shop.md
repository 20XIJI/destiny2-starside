# Eververse, Xûr & Ada-1 rotation shop

The Rotation Shop (`/eververse/index.html`) displays Eververse bright-dust and silver items, Xûr's weekend weapons, armor, and embedded Armor 3.0 calculator, and Ada-1's weekly shaders from same-origin rotation JSON payloads, with a cycle status bar and vendor tab switcher.

## Sub-features

- `shop-tabs` switches between `永恒之诗` (`#eververse`), `仄（Xûr）` (`#xur`), and `艾达-1（Ada-1）` (`#ada`), updating `body[data-vendor]` and URL hash (also supports `?tab=xur` / `?tab=ada`).
- `shop-render` populates Eververse groups, cycle timestamps, and progress bar, hiding empty groups and flagging `.ev-status-bar.is-stale` when timestamps expire or fetches fail.
- `shop-xur-calc` renders Xûr exotic/legendary weapons, legendary armor with official slot names, armory links, and the embedded `#xur-armor-calc` calculator synced with clickable armor pieces.
- `shop-ada` renders Ada-1 shaders and displays `.ev-error` when payloads fail without cached data.

## How to get to it (user POV)

- Click `光尘商店` or the `.hero-rota` strip link on `/index.html`, or navigate directly to `/eververse/index.html` (`#xur` / `#ada` or `?tab=xur` / `?tab=ada`).

## Driving it with verify_site.cjs & playwright-cli

Preconditions:

- `node tools/verify_site.cjs --doctor` passes; for manual populated-shop checks, clear `localStorage` and stub `**/rotation/eververse.json*` and `**/rotation/xur.json*` with future `resetAt` / `departure` timestamps.

- **Automated baseline.** Run `node tools/verify_site.cjs --route /eververse/index.html`. Expect `routes 1/1`.
- **Populated tabs & embedded Xûr calculator (`shop-render`, `shop-tabs`, `shop-xur-calc`, `shop-ada`).** Stub `eververse.json*` and `xur.json*` via `playwright-cli -s="$RUN_ID" route`, navigate to `/eververse/index.html`, confirm `.ev-card` items render with `.ev-status-bar` not `.is-stale`, click `#xur` (confirm `article.ev-card-exo-wpn`, `article.xur-r-weapon`, and `#xur-armor-calc [data-ac="item-tag"]` updating on `.xur-armor-piece[data-xur-armor]` click), then click `#ada` and confirm `#ev-ada .ev-card` renders.
- **Proof.** Run `playwright-cli -s="$RUN_ID" snapshot --filename="evidence/eververse-xur.yaml"` and `playwright-cli -s="$RUN_ID" screenshot --filename="evidence/eververse-xur.png"`.

## Gotchas

- Rotation JSON requests include a cache-busting query string; always match with wildcard suffixes (`**/rotation/eververse.json*`, `**/rotation/xur.json*`).
- Cached payloads in `localStorage` suppress `.ev-error` on 404; clear `localStorage` before testing offline error banners.
- Keep stubbed `resetAt` and `departure` timestamps in the future so `.is-stale` checks remain deterministic on any day of the week.
