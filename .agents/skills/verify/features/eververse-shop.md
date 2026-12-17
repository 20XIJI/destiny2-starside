# Eververse, Xûr & Ada-1 rotation shop

The Rotation Shop (`/eververse/index.html`) displays the current Eververse bright-dust and silver inventory, Xûr's weekend offerings (exotic weapons, legendary weapon plug columns, official armor slot names, armory links, and an embedded `ArmorRng` ghost-mod stat calculator), and Ada-1's weekly armor shaders from same-origin JSON payloads (`../rotation/eververse.json` and `../rotation/xur.json`), with a status bar (`.ev-dot`, `#ev-cur-cycle`, `#ev-next-reset`, `#ev-last-fetch`, `#ev-prog`) and vendor tab switching (`body[data-vendor]`).

## Sub-features

- `shop-tabs` switches between `永恒之诗 · 光尘与银币` (`#eververse`), `仄（Xûr）` (`#xur`), and `装甲合成 · 艾达-1（Ada-1）` (`#ada`), updating `aria-pressed`, `body[data-vendor]`, active pane visibility, and URL hash (also supports `?tab=xur` / `?tab=ada`).
- `shop-render` populates `#ev-primary`, `#ev-secondary`, `#ev-silver`, `#ev-cur-cycle` / `#ev-next-reset` / `#ev-last-fetch`, and `#ev-prog` from `../rotation/eververse.json`, clearing and hiding empty groups (`#ev-sec-secondary`, `#ev-sec-silver`) and flagging `.ev-status-bar.is-stale` when timestamps expire (`resetAt + 4min`), `stale` is set, or fetches fail.
- `shop-xur-calc` renders Xûr exotic weapons (`article.ev-card-exo-wpn` with `.xur-perk-strip` and `.ev-wpn-link`), legendary weapons (`div.r-head.xur-r-weapon` + `article.rec.xur-r-weapon` with rendered columns `武器`/`枪管`/`弹匣`/`Perk 1`/`Perk 2`/`起源特性`/`大师杰作` mapped from JSON `cols[].lb` `枪管`/`弹匣`/`特性1`/`特性2`/`起源特性`), legendary armor matrix using official slot names (`头盔`/`臂铠`/`胸部护甲`/`腿部护甲`/`泰坦印记`/`猎人披风`/`术士臂环`), and lazy-loads `../armor-rng/style.css` + `../assets/armor-rng.js` into `#xur-armor-calc` synced with clickable `[data-xur-armor]` buttons, exotic cards, and legendary armor cells.
- `shop-ada` renders Ada-1 shaders from `eververse.json`'s `ada.items` into `#ev-ada`, surfacing `.ev-error` banners when payloads fail and no cached payload exists.

## How to get to it (user POV)

- Click the `光尘商店` card or `.hero-rota` strip link on the home page, or navigate directly to `http://127.0.0.1:$PORT/eververse/index.html`.
- Switch tabs using `.ev-scope` buttons (`#eververse`, `#xur`, `#ada`) or jump directly via `#xur` / `#ada` or `?tab=xur` / `?tab=ada`.

## Driving it with playwright-cli

Preconditions:

- Starside is healthy at `http://127.0.0.1:$PORT/eververse/index.html`.
- `localStorage` is clean (`d2_ev_cache_v10` / `d2_xur_cache_v1` absent), CloudBase/stats routes are stubbed, and `**/rotation/eververse.json*` + `**/rotation/xur.json*` are intercepted with **future** `resetAt` / `departure` timestamps.

- **Stub rotation JSONs, dismiss notice & open shop (`shop-render`).** Register routes for `eververse.json` and `xur.json` (with realistic numeric hashes and `tier: "异域"` on exotic armor), navigate, and dismiss first-visit `dialog.ss-notice` if open:
  ```bash
  playwright-cli -s="$RUN_ID" route "**/rotation/eververse.json*" --body='{"updatedAt":"2026-12-16T00:00:00Z","cycleStart":"2026-12-15T17:00:00Z","resetAt":"2099-12-08T17:00:00Z","items":[{"name":"测试光尘皮肤","type":"武器皮肤","tier":"exotic","group":"主要光尘优惠","cost":1200,"currency":"dust","icon":"../assets/icons/dust.webp"},{"name":"测试其他","type":"机灵外壳","tier":"legendary","group":"其他光尘优惠","cost":700,"currency":"dust","icon":"../assets/icons/dust.webp"},{"name":"测试银币","type":"动作","tier":"exotic","group":"银币新品","cost":500,"currency":"silver","icon":"../assets/icons/silver.webp"}],"ada":{"cycleStart":"2026-12-15T17:00:00Z","resetAt":"2099-12-08T17:00:00Z","items":[{"name":"测试着色器","type":"着色器","tier":"legendary","cost":10000,"currency":"glimmer","icon":"../assets/icons/glimmer.webp"}]}}'
  playwright-cli -s="$RUN_ID" route "**/rotation/xur.json*" --body='{"updatedAt":"2026-12-16T00:00:00Z","arrival":"2026-12-11T17:00:00Z","departure":"2099-12-01T17:00:00Z","location":"高塔 · 集市","armorSetName":"测试套装","items":[{"hash":1667080810,"n":"星界夜鹰","sec":"异域护甲","tier":"异域","cls":"猎人","ty":"头盔","cost":{"n":41},"icon":"../assets/icons/coin.webp"},{"hash":3698448090,"n":"单人合唱","sec":"异域武器","tier":"异域","cost":{"n":23},"rolled":true,"icon":"../assets/icons/coin.webp"},{"hash":123,"n":"测试传说手炮","sec":"传说武器","tier":"传说","ty":"手炮","cost":{"n":17},"icon":"../assets/icons/coin.webp","cols":[{"lb":"枪管","ops":[{"name":"小口径"}]},{"lb":"弹匣","ops":[{"name":"精准弹药"}]},{"lb":"特性1","ops":[{"name":"狂乱"}]},{"lb":"特性2","ops":[{"name":"爆发装填"}]},{"lb":"起源特性","ops":[{"name":"先锋辩护"}]}],"mw":{"stat":"射程","tier":1,"rec":1}},{"hash":456,"n":"测试头盔","sec":"传说护甲","tier":"传说","cls":"泰坦","ty":"头盔","cost":{"n":17},"icon":"../assets/icons/coin.webp"}]}'
  playwright-cli -s="$RUN_ID" goto "http://127.0.0.1:$PORT/eververse/index.html"
  playwright-cli -s="$RUN_ID" --raw eval "() => { document.querySelector('dialog.ss-notice .ss-notice-ok')?.click(); return {vendor: document.body.dataset.vendor, skeletons: document.querySelectorAll('#ev-pane-eververse .ev-skeleton').length, cards: document.querySelectorAll('#ev-pane-eververse .ev-card').length, stale: document.querySelector('.ev-status-bar').classList.contains('is-stale')}; }"
  ```
  Expect `vendor: "eververse"`, `skeletons: 0`, `cards: 3`, `stale: false`, `#ev-cur-cycle` / `#ev-last-fetch` non-`'--'`, and `!document.getElementById('ev-prog').hidden`.
- **Switch to Xûr & verify embedded `ArmorRng` (`shop-tabs`, `shop-xur-calc`).** Click `#xur`, wait for `#xur-armor-calc [data-ac="status"]`, and verify `body.dataset.vendor === "xur"`, `article.ev-card-exo-wpn` count `=== 1`, `article.xur-r-weapon` count `=== 1`, initial `#xur-armor-calc [data-ac="item-tag"]` reads `猎人 · 星界夜鹰`, and clicking `.xur-armor-piece[data-xur-armor]` updates it to `泰坦 · 测试头盔（头盔）`.
- **Switch to Ada-1 (`shop-ada`).** Click `#ada` and confirm `#ada` has `aria-pressed="true"`, `#ev-ada .ev-card` count is `1`, and `.ev-status-bar` is not `.is-stale`.
- **Proof.** Capture the active tab view: `playwright-cli -s="$RUN_ID" snapshot --filename="evidence/eververse-xur.yaml"` and `playwright-cli -s="$RUN_ID" screenshot --filename="evidence/eververse-xur.png"`.

## Gotchas

- `renderData()` clears and hides empty Eververse groups (`#ev-sec-secondary`, `#ev-sec-silver`); skeletons only remain when `data.items` as a whole is empty or a fetch fails before hydration.
- `localStorage['d2_ev_cache_v10']` and `localStorage['d2_xur_cache_v1']` suppress `.ev-error` on HTTP 404 when a prior valid payload is cached; clear `localStorage` before testing error banners.
- `eververse/app.js` appends `?v=<latestExpectedSyncMs>` to JSON URLs; always use wildcard suffixes (`**/rotation/eververse.json*`, `**/rotation/xur.json*`) in `playwright-cli route`.
- Xûr `.is-stale` only triggers on a past `departure` during an active Xûr weekend window (or when `xurData.stale.arrival` matches the current window), whereas Eververse/Ada flag `.is-stale` whenever `now >= resetAt + 4min`; keep future timestamps in stubs to stay deterministic on any weekday.
