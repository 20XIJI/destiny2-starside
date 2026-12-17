# Weapons armory & perk simulator

The Weapons Armory (`/weapons/index.html`) lets a user search and filter 2,208 weapons (1,874 representative cards), 348 exotic armor pieces (141 cards), and 56 armor sets using a chip-based DIM query box or quick-filter presets, load icons on demand via parallel SSIP binary packs (`window.WPN_PACKS`), open a split starlink inspector with selectable perks, integrated catalyst column (`N 选 1` + `.cat-meta`), masterworks, tiered enhanced weapon mods (`T1`–`T5`), `perk-fx` / active effects, and switch between PvE and interactive PvP (TTK) stat panels.

## Sub-features

- `wpn-gz-packs` boots `window.WPN` from `index.json.gz` via `DecompressionStream('gzip')` in parallel with only the active scope's boot SSIP pack (`wpn-boot.bin` on weapons, `wpn-armor.bin` + `wpn-boot.bin` on `?s=armor`, `sets.bin` on `?s=sets`, racing a 220 ms cap before injecting `app.js`). Secondary payloads (`pool.json.gz`, `wpn-pool-0..1`, `text.json.gz`, `builds/catalog.json.gz`, `wpn-rest-0..2`) load strictly on demand (scope hover/click, opening detail, pool queries, or scrolling cards).
- `wpn-scope` switches between `武器`, `异域护甲` (`?s=armor`), and `护甲套装` (`?s=sets`) scopes and updates the card grid and quick filters.
- `wpn-query` uses a chip-based `.wpn-box` (`.wpn-chips .wpn-pill`, `[data-act="editpill"]`, `[data-act="unpill"][data-src="box"]`, `.wpn-clear`, `#wpn-ac` autocomplete, `.wpn-syntax` help) supporting DIM syntax (`is:`, `perk:`, strict `perk1:`/`perk2:`, `col1:`–`col5:`, `stat:`, `frame:`, `source:`, `season:`, `breaker:`, `aegis:`, `lgpig:`), mutually exclusive quick-filter presets (`.wpn-quick`), lazy pinyin search, and removable condition pills (`.wpn-conds`, 120 ms draft debounce).
- `wpn-detail-perks` opens a weapon's split view (`.wpn-split` with collapsible/draggable starlink `.wpn-rail` + `.wpn-detail`), loads `pool.json.gz` (including 637 `fx` entries) and `text.json.gz`, renders `svg.links` perk connectors, recalculates `.stats-box` stats and URL state (`?w=…&p=…&cat=…&t=…&mod=…`) when perks, stackable `.perk-stack-badge`, catalyst (`.col.col-cat` `[data-act="cat"]`), masterwork, active effects (`[data-act="fxopen"]`), or tier (`T1`–`T5`) change, and renders `.cat-meta` (`催化来源` / `解锁进度`).
- `wpn-tiered-mods` filters `[data-act="modslot"]` / `[data-act="modpick"]` options by tier on tiered weapons (`T1`–`T3` base mods only; `T4`–`T5` swaps paired mods to enhanced and unlocks enhanced-only mods such as `强化稳定性`), and auto-syncs/unequips incompatible mods when switching tiers.
- `wpn-pvp` switches `.stats-box` between `PvE` (`.stats-list`) and `PvP` (`.pvp-stats` 230 HP TTK via lazy-loaded `pvp.js`) with interactive accuracy (`pvpacc`), magazine (`pvpmag`/`pvpmagnum`), and 0–200 weapon stat (`pvpstat`/`pvpstatnum` with 100-knee `.is-over100`) sliders plus clickable `.pvp-perk-badge[data-act="perkstep"]`.

## How to get to it (user POV)

- Click the flagship `装备库` card on the home page or navigate directly to `http://127.0.0.1:$PORT/weapons/index.html`.
- Click a weapon jump link (`装备库`) from home global search results, or click a `.to-wpn` link on a build detail page.

## Driving it with playwright-cli

Preconditions:

- Starside is healthy at `http://127.0.0.1:$PORT/weapons/index.html`.
- `localStorage` is clean (`playwright-cli -s="$RUN_ID" localstorage-clear`), CloudBase/stats routes are stubbed, and any `dialog.ss-notice` modal is dismissed.

- **Open Weapons Armory & verify `.json.gz` + SSIP packs (`wpn-gz-packs`).** Navigate to `/weapons/index.html` and run:
  ```bash
  playwright-cli -s="$RUN_ID" goto "http://127.0.0.1:$PORT/weapons/index.html"
  playwright-cli -s="$RUN_ID" --raw eval "() => {
    const res = performance.getEntriesByType('resource').map(e => e.name);
    return {
      gz: res.some(u => u.includes('weapons/index.json.gz')),
      bootBin: res.some(u => u.includes('assets/packs/wpn-boot.bin')),
      counts: [window.WPN.w.length, window.WPN.a.length, window.WPN.t.length],
      blobs: [...document.querySelectorAll('.wpn-grid img')].filter(i => i.src.startsWith('blob:')).length
    };
  }"
  ```
  Expect `gz: true`, `bootBin: true`, `counts: [2208, 348, 56]`, and `blobs > 0`.
- **Chip search, mutually exclusive quick presets & strict column query (`wpn-query`).** Click `.wpn-quick [data-act='preset'][data-v='is:手炮']` then `data-v='is:脉冲步枪'`; confirm `.wpn-chips .wpn-pill-body` reads `['is:脉冲步枪']`, `new URLSearchParams(location.search).get('q') === 'is:脉冲步枪'`, and `.wpn-input` remains `""`. Click `.wpn-clear`, fill `.wpn-input` with `perk1:治疗弹匣 perk2:狂乱`, wait >150 ms for `pool.json.gz` + debounce, and confirm `perk1:治疗弹匣` commits as a chip in `.wpn-chips` while matching cards appear in `#find [data-act="open"]`.
- **Open multi-perk/catalyst weapon detail & simulate rolls (`wpn-detail-perks`).** Navigate to `http://127.0.0.1:$PORT/weapons/index.html?w=3698448090` (`单人合唱`). Verify `.wpn-split`, `.stats-box .stats-list`, `.col-cat .col-sub` (`3 选 1`), `.cat-meta` (`2` `<dt>` entries), `window.WPN_POOL.ver === window.WPN.ver`, `Object.keys(window.WPN_POOL.fx || {}).length > 0`, and `.matrix > svg.links path`. Click `[data-act="perk"][aria-pressed="false"] >> nth=0` and `[data-act="cat"][aria-pressed="false"] >> nth=0`; verify `location.search` gains `&p=` and `&cat=`.
- **Tiered enhanced weapon mods & PvP sliders (`wpn-tiered-mods`, `wpn-pvp`).** Navigate to `http://127.0.0.1:$PORT/weapons/index.html?w=214545213` (`痛苦的饥饿`, tiered weapon). Click `[data-act="modslot"]`, confirm enhanced-only `强化稳定性` appears at default `T5`, pick it, then click `[data-act="tier"][data-v="3"]` and assert `[data-act="modslot"] .slot-now span` reverts to `未装`. Click `[data-act="statsmode"][data-v="pvp"]`, wait for `input[data-act="pvpstat"]`, and verify `.pvp-stats` (run `probe_interactive.py --selector 'input[data-act="pvpstat"]' --scope '.pvp-stats' --thresholds '0,100,150,200'` when auditing continuous slider behavior).
- **Switch scopes (`wpn-scope`).** Click `.wpn-scope [data-act='scope'][data-v='armor']` (`?s=armor`) and `data-v='sets'` (`?s=sets`, `56 套`).
- **Proof.** Capture the weapon detail view: `playwright-cli -s="$RUN_ID" snapshot --filename="evidence/weapons-armory.yaml"` and `playwright-cli -s="$RUN_ID" screenshot --filename="evidence/weapons-armory.png"`.

## Gotchas

- Quick-filter presets, facets, and space-delimited terms commit into `.wpn-chips .wpn-pill`, leaving `.wpn-input` empty for the next draft token; assert active queries via `.wpn-chips .wpn-pill-body` or `location.search` (`q`), not `.wpn-input.value`.
- There is no global `/` shortcut anywhere on Starside (only `Esc` closes popups/syntax cards or clears focus).
- Many exotic hand cannons (e.g., `叛贼`) have fixed single-option perk columns, so `[data-act="perk"][aria-pressed="false"]` matches 0 elements on them; use a multi-perk weapon (`?w=3698448090` `单人合唱`) or a tiered legendary (`?w=214545213` `痛苦的饥饿`).
- `Cache API` (`starside-wpn-v1` and `starside-packs-v1`) is bypassed on `localhost`/`127.0.0.1` so rebuilds are never served stale.
- `.wpn-input` has a 120 ms draft debounce; `localStorage` persists `wpn.rolls`, `wpn.view`, `wpn.rail`, `wpn.railOff`, `wpn.pins`, and `wpn.hideAegis`.
