# Weapons armory & perk simulator

The Weapons Armory (`/weapons/index.html`) lets a user browse weapons, exotic armor, and armor sets with chip-based DIM queries and quick-filter presets, open a split perk/catalyst/tier/enhanced-mod inspector that updates stats and URL state live, and switch between PvE and interactive PvP stat panels.

## Sub-features

- `wpn-scope` switches between `武器`, `异域护甲` (`?s=armor`), and `护甲套装` (`?s=sets`) scopes.
- `wpn-query` commits quick-filter presets and DIM syntax terms (`is:`, `perk:`, `perk1:`, `perk2:`, `stat:`, `frame:`, `aegis:`, `lgpig:`) into removable `.wpn-chips .wpn-pill` chips alongside pinyin search.
- `wpn-detail-perks` opens a split weapon inspector with selectable perks, catalysts, masterworks, active effects, and live `.stats-box` / URL synchronization.
- `wpn-tiered-mods` filters enhanced weapon mods by weapon tier (`T1`–`T5`) and unequips incompatible enhanced mods when stepping down to `T1`–`T3`.
- `wpn-pvp` switches `.stats-box` between PvE and interactive PvP TTK sliders (`input.pvp-crit-range`).

## How to get to it (user POV)

- Click the `装备库` card on `/index.html`, click a weapon jump link from global search, click a `.to-wpn` link on a build detail page, or navigate directly to `/weapons/index.html`.

## Driving it with verify_site.cjs & playwright-cli

Preconditions:

- `node tools/verify_site.cjs --doctor` passes; for manual visual checks, clean `localStorage` in isolated `playwright-cli -s="$RUN_ID"`.

- **Automated baseline & PvP probe (`wpn-query`, `wpn-pvp`).** Run `node tools/verify_site.cjs --route /weapons/index.html --probe weapons-pvp`. Expect `routes 1/1` and `probes 1/1` (boot, pinyin query, secondary redraw after perk toggle, non-`NaN` PvP slider readout).
- **Chip presets & strict column query (`wpn-query`).** Run `playwright-cli -s="$RUN_ID" goto "http://127.0.0.1:$PORT/weapons/index.html"`, click `.wpn-quick [data-act="preset"][data-v="is:手炮"]` then `data-v="is:脉冲步枪"` (confirm single chip `is:脉冲步枪`), click `.wpn-clear`, and fill `.wpn-input` with `perk1:治疗弹匣 perk2:狂乱` (confirm chips and filtered cards appear).
- **Tiered enhanced mods & multi-perk inspector (`wpn-detail-perks`, `wpn-tiered-mods`).** Run `playwright-cli -s="$RUN_ID" goto "http://127.0.0.1:$PORT/weapons/index.html?w=214545213"`, click `[data-act="modslot"]`, equip an enhanced-only mod at `T5`, click `[data-act="tier"][data-v="3"]`, and confirm the mod slot reverts to `未装`.
- **Continuous slider audit (`wpn-pvp`).** When auditing slider smoothness or knee behavior, switch `[data-act="statsmode"][data-v="pvp"]` and run `probe_interactive.py` on `input[data-act="pvpstat"]` scoped to `.pvp-stats`.
- **Proof.** Run `playwright-cli -s="$RUN_ID" snapshot --filename="evidence/weapons-armory.yaml"` and `playwright-cli -s="$RUN_ID" screenshot --filename="evidence/weapons-armory.png"`.

## Gotchas

- Quick presets and space-delimited terms move into `.wpn-chips .wpn-pill`, leaving `.wpn-input` empty; assert active queries via chips or `?q=`.
- Many exotic weapons have fixed single-option perk columns; use a multi-perk weapon (`?w=3698448090`) or tiered legendary (`?w=214545213`) when testing roll toggling.
- There is no global `/` shortcut; `Esc` closes popups or clears focus.
