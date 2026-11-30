# Weapons armory & perk simulator

The Weapons Armory (`/weapons/index.html`) lets a user search and filter 2,208 weapons (1,874 representative cards), 348 exotic armor pieces (141 cards), and 56 armor sets using DIM query syntax or quick-filter buttons, load icons via parallel SSIP binary packs (`window.WPN_PACKS`), open a split detail view with selectable perks, integrated catalyst column (`N 选 1` + source/progress metadata), masterworks, and tiers, and switch between PvE and PvP (TTK) stat panels.

## Sub-features

- `wpn-gz-packs` boots `window.WPN` from `index.json.gz` via `DecompressionStream('gzip')` (falling back to `index.js`) in parallel with `window.WPN_PACKS` (`wpn-boot.bin` on weapons, `wpn-armor.bin` + `wpn-boot.bin` on `?s=armor`, `sets.bin` on `?s=sets`, lazily hydrated to `blob:` URLs), and warms `pool.json.gz`, `wpn-pool-0..1`, `wpn-rest-0..2`, `wpn-armor`, and `sets` after `load`.
- `wpn-scope` switches between `武器`, `异域护甲` (`?s=armor`), and `护甲套装` (`?s=sets`) scopes and updates the card grid and quick filters.
- `wpn-query` filters items by DIM syntax (`is:`, `perk:`, strict `perk1:`/`perk2:`, `col1:`–`col5:`, `stat:`, `breaker:`, `aegis:`, `lgpig:`), per-group (`slot`/`ty`/`el`/`br`/`cls`) mutually exclusive quick-filter preset icons, lazy pinyin search, and removable condition pills (with 120 ms input debounce).
- `wpn-detail-perks` opens a weapon's split view (`.wpn-split`), loads `pool.json.gz` and `text.json.gz`, recalculates `.stats-box` stats and URL state (`?w=…&p=…&cat=…`) when perks, catalyst (`.col.col-cat` `[data-act="cat"]`), masterwork, or tier (`T1`–`T5`) change, and renders `.cat-meta` (`催化来源` / `解锁进度`).
- `wpn-pvp` switches `.stats-box` between `PvE` (`.stats-list`) and `PvP` (`.pvp-stats` TTK / optimal kill metrics via lazy-loaded `pvp.js`).

## How to get to it (user POV)

- Click the `装备库` card on the home page or navigate directly to `http://127.0.0.1:$PORT/weapons/index.html`.
- Click a weapon jump link (`装备库`) from the home page global search results, or click a `.to-wpn` link on a build detail page.

## Driving it with playwright-cli

Preconditions:

- Starside is healthy at `http://127.0.0.1:$PORT/weapons/index.html`.
- `localStorage` is clean (`playwright-cli -s="$RUN_ID" localstorage-clear`) and any `dialog.ss-notice` modal is dismissed.

- **Open Weapons Armory & verify `.json.gz` + SSIP packs (`wpn-gz-packs`).** Navigate to `/weapons/index.html` and run:
  ```bash
  playwright-cli -s="$RUN_ID" goto "http://127.0.0.1:$PORT/weapons/index.html"
  playwright-cli -s="$RUN_ID" --raw eval "() => {
    const res = performance.getEntriesByType('resource').map(e => e.name);
    return {
      gz: res.some(u => u.includes('weapons/index.json.gz')),
      js: res.some(u => u.includes('weapons/index.js')),
      bootBin: res.some(u => u.includes('assets/packs/wpn-boot.bin')),
      counts: [window.WPN.w.length, window.WPN.a.length, window.WPN.t.length],
      blobs: [...document.querySelectorAll('.wpn-grid img')].filter(i => i.src.startsWith('blob:')).length
    };
  }"
  ```
  Expect `gz: true`, `js: false`, `bootBin: true`, `counts: [2208, 348, 56]`, and `blobs > 0`.
- **Verify `.js` fallback path (`wpn-gz-packs`).** Route `**/weapons/index.json.gz*` to HTTP `404`, reload, confirm `weapons/index.js` loaded and `window.WPN.ver` is populated, then `unroute "**/weapons/index.json.gz*"`.
- **Quick-filter presets & strict column query (`wpn-query`).** Click `.wpn-quick [data-act='preset'][data-v='is:手炮']` then `data-v='is:脉冲步枪'`, confirming `.wpn-input` replaces `is:手炮` with `is:脉冲步枪`. Fill `.wpn-input` with `perk1:治疗弹匣 perk2:狂乱`, wait >150 ms for the 120 ms debounce + `pool.json.gz`, and assert matching cards appear in `#find [data-act="open"]`.
- **Open multi-perk/catalyst weapon detail & simulate rolls (`wpn-detail-perks`).** Navigate to `http://127.0.0.1:$PORT/weapons/index.html?w=3698448090` (`单人合唱`, which has selectable perk columns, 3-choice catalyst `.col-cat`, and `.cat-meta`). Verify `.wpn-split`, `.stats-box .stats-list`, `.col-cat .col-sub` (`3 选 1`), `.cat-meta` (`2` `<dt>` entries), and `window.WPN_POOL.ver === window.WPN.ver`. Click `[data-act="perk"][aria-pressed="false"] >> nth=0` and `[data-act="cat"][aria-pressed="false"] >> nth=0`; verify `location.search` gains `&p=` and `&cat=` and `.stats-box .stats-list` numbers update.
- **Switch PvE / PvP stats (`wpn-pvp`).** Click `[data-act='statsmode'][data-v='pvp']`, wait for `.stats-box .pvp-stats`, and confirm `aria-pressed="true"` and TTK metrics render.
- **Switch scopes (`wpn-scope`).** Click `.wpn-scope [data-act='scope'][data-v='armor']` (`?s=armor`, exotic armor cards with `blob:` icons) and `data-v='sets'` (`?s=sets`, `56 套`).
- **Proof.** Capture the weapon detail view: `playwright-cli -s="$RUN_ID" snapshot --filename="evidence/weapons-detail.yaml"` and `playwright-cli -s="$RUN_ID" screenshot --filename="evidence/weapons-detail.png"`.

## Gotchas

- There is no global `/` shortcut anywhere on Starside (only `Esc` closes popups/syntax cards or clears focus).
- Many exotic hand cannons (e.g., `叛贼` at top of `is:手炮 is:异域`) have fixed single-option perk columns, so `[data-act="perk"][aria-pressed="false"]` matches 0 elements on them; use a multi-perk weapon (such as `?w=3698448090` `单人合唱` or a legendary weapon) to test perk toggling.
- `Cache API` (`starside-wpn-v1` and `starside-packs-v1`) is bypassed on `localhost`/`127.0.0.1` so rebuilds are never served stale.
- `.wpn-input` has a 120 ms input debounce; `localStorage` persists `wpn.rolls`, `wpn.view`, `wpn.rail`, `wpn.railOff`, `wpn.pins`, and `wpn.hideAegis`.
