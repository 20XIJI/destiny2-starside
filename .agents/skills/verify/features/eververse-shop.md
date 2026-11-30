# Eververse, Xûr & Ada-1 rotation shop

The Rotation Shop (`/eververse/index.html`) displays the current Eververse bright-dust and silver inventory, Xûr's weekend offerings (including legendary weapon plug columns, official armor slot names, armory links, and an embedded `ArmorRng` ghost-mod stat calculator), and Ada-1's weekly armor shaders from same-origin JSON payloads (`../rotation/eververse.json` and `../rotation/xur.json`), with a status bar (`.ev-dot`, `#ev-cur-cycle`, `#ev-next-reset`, `#ev-last-fetch`, `#ev-prog`) and vendor tab switching (`body[data-vendor]`).

## Sub-features

- `shop-tabs` switches between `永恒之诗 · 光尘与银币` (`#eververse`), `仄（Xûr）` (`#xur`), and `装甲合成 · 艾达-1（Ada-1）` (`#ada`), updating `aria-pressed`, `body[data-vendor]`, active pane visibility, and URL hash (also supports `?tab=xur` / `?tab=ada`).
- `shop-render` populates `#ev-primary`, `#ev-secondary`, `#ev-silver`, `#ev-cur-cycle` / `#ev-next-reset` / `#ev-last-fetch`, and `#ev-prog` from `../rotation/eververse.json`, replacing `.ev-skeleton` placeholders (and flagging `.ev-status-bar.is-stale` when timestamps are expired or fetches fail).
- `shop-xur-calc` renders Xûr exotic/legendary weapons (`.xur-r-weapon` with official plug columns `枪管`/`弹匣`/`特性1`/`特性2`/`起源特性` and `.ev-wpn-link`), legendary armor matrix using official slot names (`头盔`/`臂铠`/`胸部护甲`/`腿部护甲`/`泰坦印记`/`猎人披风`/`术士臂环`), and lazy-loads `assets/armor-rng.js` into `#xur-armor-calc` synced with clickable `[data-xur-armor]` cards.
- `shop-ada` renders Ada-1 shaders from `eververse.json`'s `ada.items` into `#ev-ada`, surfacing `.ev-error` banners when payloads fail and no cached payload exists.

## How to get to it (user POV)

- Click the `光尘商店` card or `.hero-rota` strip link on the home page, or navigate directly to `http://127.0.0.1:$PORT/eververse/index.html`.
- Switch tabs using `.ev-scope` buttons (`#eververse`, `#xur`, `#ada`) or jump directly via `#xur` / `#ada` or `?tab=xur` / `?tab=ada`.

## Driving it with playwright-cli

Preconditions:

- Starside is healthy at `http://127.0.0.1:$PORT/eververse/index.html`.
- `localStorage` is clean (`d2_ev_cache_v10` / `d2_xur_cache_v1` absent) and `dialog.ss-notice` is dismissed.
- Intercept `**/rotation/eververse.json*` and `**/rotation/xur.json*` with **future** `resetAt` / `departure` timestamps (past dates trigger `.ev-status-bar.is-stale`).

- **Stub rotation JSONs & open shop (`shop-render`).** Register routes for `eververse.json` (covering all 3 Eververse groups + `ada.items`, with canonical `updatedAt`, `cycleStart`, and `currency: "dust"`) and `xur.json` (using `updatedAt` and live compact keys `n`, `sec`, `cls`, `ty`, `cost: {n}`, `cols: [{lb, ops: [{name}]}]`):
  ```bash
  playwright-cli -s="$RUN_ID" route "**/rotation/eververse.json*" --body='{"updatedAt":"2026-11-30T00:00:00Z","cycleStart":"2026-11-29T17:00:00Z","resetAt":"2099-12-08T17:00:00Z","items":[{"name":"测试光尘皮肤","type":"武器皮肤","group":"主要光尘优惠","cost":1200,"currency":"dust","icon":"../assets/icons/dust.webp"},{"name":"测试其他","type":"机灵外壳","group":"其他光尘优惠","cost":700,"currency":"dust","icon":"../assets/icons/dust.webp"},{"name":"测试银币","type":"动作","group":"银币新品","cost":500,"currency":"silver","icon":"../assets/icons/silver.webp"}],"ada":{"cycleStart":"2026-11-24T17:00:00Z","resetAt":"2099-12-08T17:00:00Z","items":[{"name":"测试着色器","type":"着色器","cost":10000,"currency":"glimmer","icon":"../assets/icons/glimmer.webp"}]}}'
  playwright-cli -s="$RUN_ID" route "**/rotation/xur.json*" --body='{"updatedAt":"2026-11-30T00:00:00Z","arrival":"2026-11-27T17:00:00Z","departure":"2099-12-01T17:00:00Z","items":[{"n":"星界夜鹰","sec":"异域护甲","cls":"猎人","ty":"头盔","cost":{"n":41},"icon":"../assets/icons/coin.webp"},{"n":"单人合唱","sec":"异域武器","cost":{"n":23},"rolled":true,"hash":"3698448090","icon":"../assets/icons/coin.webp"},{"n":"测试传说手炮","sec":"传说武器","ty":"手炮","cost":{"n":17},"hash":"123","icon":"../assets/icons/coin.webp","cols":[{"lb":"枪管","ops":[{"name":"小口径"}]},{"lb":"弹匣","ops":[{"name":"精准弹药"}]},{"lb":"特性1","ops":[{"name":"狂乱"}]},{"lb":"特性2","ops":[{"name":"爆发装填"}]},{"lb":"起源特性","ops":[{"name":"先锋辩护"}]}]},{"n":"测试头盔","sec":"传说护甲","cls":"泰坦","ty":"头盔","cost":{"n":17},"icon":"../assets/icons/coin.webp"}]}'
  playwright-cli -s="$RUN_ID" goto "http://127.0.0.1:$PORT/eververse/index.html"
  ```
  Verify `document.querySelectorAll('#ev-pane-eververse .ev-skeleton').length === 0`, `!document.querySelector('.ev-status-bar').classList.contains('is-stale')`, `#ev-cur-cycle` and `#ev-last-fetch` are not `'--'`, and `!document.getElementById('ev-prog').hidden`.
- **Switch to Xûr & verify embedded `ArmorRng` (`shop-tabs`, `shop-xur-calc`).** Click `#xur` and wait for `#xur-armor-calc [data-ac="status"]`. Run `playwright-cli -s="$RUN_ID" --raw eval "() => ({vendor: document.body.dataset.vendor, legWpns: document.querySelectorAll('article.xur-r-weapon').length, tag: document.querySelector('#xur-armor-calc [data-ac=\"item-tag\"]')?.textContent})"`. Expect `{vendor: "xur", legWpns: 1, tag: "猎人 · 星界夜鹰"}` (note `.xur-r-weapon` alone matches both the `.r-head` header and `article` rows).
- **Switch to Ada-1 (`shop-ada`).** Click `#ada` and confirm `#ada` has `aria-pressed="true"` and `#ev-ada .ev-card` count is `1`.
- **Proof.** Capture the active tab view: `playwright-cli -s="$RUN_ID" snapshot --filename="evidence/eververse-shop.yaml"` and `playwright-cli -s="$RUN_ID" screenshot --filename="evidence/eververse-shop.png"`.

## Gotchas

- `eververse/app.js` only clears `#ev-secondary` and `#ev-silver` skeletons when those groups have at least 1 item in the stub payload; include items in all three groups when asserting zero `.ev-skeleton` across `#ev-pane-eververse`.
- `localStorage['d2_ev_cache_v10']` and `localStorage['d2_xur_cache_v1']` suppress `.ev-error` on HTTP 404 when a prior valid payload is cached; clear `localStorage` before testing error banners.
- `eververse/app.js` appends `?v=<latestExpectedSyncMs>` to JSON URLs; always use wildcard suffixes (`**/rotation/eververse.json*`, `**/rotation/xur.json*`) in `playwright-cli route`.
