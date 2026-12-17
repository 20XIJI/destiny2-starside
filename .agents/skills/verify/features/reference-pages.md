# Reference pages & interactive toolbars

Reference pages (`/artifact-mods/index.html`, `/weapon-frames/index.html`, `/power-delta/index.html`, `/dps-ranking/index.html`, `/rotation/index.html`, `/seasons/index.html`, `/palette/index.html`, 20 `RecPack` thin-shell record pages such as `/weapon-perks/index.html` and `/exotic-weapon/index.html`, and 71 total `data-src` generated pages) provide toolbar and interactive modules driven by `assets/app.js`, `assets/boot.js`, `assets/engine.js`, `assets/chart.js`, `assets/spark.js`, `assets/rota.js`, and `dps-ranking/filter.js`: `.tool-search-wrap` in-page search with section jump chips and `data-facets`, lazy `RecPack` hydration, column-group visibility toggles (`data-cols` / `data-solo`), the 3-mode Power Delta observer (`data-chart`), DPS ranking filters & inline sparklines, the live rotation wheel, 15 cycle boards & clock, the Seasons Chronicle, and the static Color Palette.

## Sub-features

- `ref-search-chips` mounts `.tool-search` and `.tool-count` inside `nav.site-nav > .tool-search-wrap` on all 37 reference pages whose `.toolbar` sits inside `.site-head`, filters `.mod` / `.set` / `.rec` / `.gen tbody tr:not(.lane)` / `.ch-row` (`/seasons/`) items with a 90 ms input debounce (`Enter` flushes immediately; bare `Enter` focuses search) plus lazy pinyin, hides empty sections and their `.chip` links, and scrolls instantaneously (`behavior: 'instant'`) via `replaceState` with `.chip-glide.is-on` on chip click.
- `ref-recpack` boots the 20 `recpack.RECPACK_PAGES` record-block pages (`main[data-rec-pack]`) from `assets/rec/*.json.gz` via `assets/engine.js`, initially rendering `INITIAL_BATCH = 12` `.rec` nodes while filtering across all unhydrated records once `window.starsideEngine.ready` resolves.
- `ref-col-groups` toggles table column groups on `/weapon-frames/index.html`, `/dps-ranking/index.html`, `/dps/index.html`, and `/swap-dps/index.html` (`data-cols`, `data-solo`, `.cg-h`/`.cg-c` body row classes), enforcing mutual exclusion among solo numeric groups while keeping identity columns visible.
- `ref-chart` renders the interactive Power Delta observer on `/power-delta/index.html` (`960×320`) with 3 modes (`mult` / `marginal` / `ehp`), combat-zone zoom (`.chart-tog.zoom`), curve overlay (`.chart-tog.s1`), mark toggle (`标注`, hidden outside `mult`), bottom deck slider (`.cd-slider` / `.cd-num`), 8 preset chips (`.cd-qchip`), two-point click-to-pin comparison (`.cd-clear`), and source table drawer (`数据表`).
- `ref-dps-ranking` renders column-group toggles, inline 10s–60s sparklines (`table.gen[data-spk] .spk svg` via `assets/spark.js`), class dropdown (`details.class-filter`), and `.dps-filters` (`通用`/`专精`/`支援`, `仅可续`, `排除整活/BUG`) on `/dps-ranking/index.html`.
- `ref-rotation` renders the weekly rotation wheel (`.rota` via `assets/rota.js`), live countdown bar (`.rota-clocks`), **15** `data-cycle` boards (`.cyc-board` across 5 modes), 11 section chips (`data-chip-break="幽梦之城"`), and live table clock highlights (`1` `tr[data-now-row]` and `24` `td[data-now-col]`) on `/rotation/index.html`.
- `ref-seasons-palette` covers `/seasons/index.html` (8 eras `section.block.ch-era`, 29 seasons `article.ch-row`, 1 `.is-live` row, 8 era chips, `.tool-search-wrap` search) and `/palette/index.html` (static 4-section color token reference with 28 render colors in `#sec-1`, no `.toolbar`, and `[data-se-lock="1"]` Edit Studio locks).

## How to get to it (user POV)

- Click `神器模组`, `武器框架`, `压光伤害`, `输出手法 DPS 排行`, `轮换速查表`, `历代赛季编年史`, or `配色总览` on the home page, or navigate directly to `/artifact-mods/index.html`, `/weapon-frames/index.html`, `/power-delta/index.html`, `/dps-ranking/index.html`, `/rotation/index.html`, `/seasons/index.html`, or `/palette/index.html`.

## Driving it with playwright-cli

Preconditions:

- Starside is healthy at `http://127.0.0.1:$PORT/`.
- CloudBase API and `**/rotation/stats.json` routes are stubbed and any `dialog.ss-notice` modal is dismissed.

- **Artifact Mods search & chip jump (`ref-search-chips`).** Navigate to `/artifact-mods/index.html`, fill `.tool-search-wrap .tool-search` with `狙击手冥想`, press `Enter` (flushes 90 ms debounce), and verify `.tool-search-wrap .tool-count` reads `2 / 147`, `visibleArts === 2`, and `totalMods === 147`. Clear search (`""`), record `history.length`, click `.toolbar .tool-chips a.chip >> nth=-1`, and confirm `location.hash` updates (`#art-7`) via `replaceState` without incrementing `history.length` while `.chip-glide.is-on` activates.
- **Weapon Frames column-group toggles (`ref-col-groups`).** Navigate to `/weapon-frames/index.html`, click `.toolbar .tool-chips button.toggle:has-text('首领 DPS')`, and verify `基础数值` becomes `aria-pressed="false"`, `首领 DPS` becomes `aria-pressed="true"`, and `.gen tbody tr.cg-h` count > 0.
- **Power Delta observer (`ref-chart`).** Navigate to `/power-delta/index.html`, confirm `[data-mode="mult"][aria-pressed="true"]`, `.off-screen > table.gen` tucked, and `8` `.cd-qchip` presets. Switch to `[data-mode="marginal"]` (`标注` hides), toggle `.chart-tog.zoom` and `数据表` (`.off-screen` removed). Use `probe_interactive.py` on `.cd-slider` when verifying continuous readout stability.
- **DPS Ranking filters & non-vacuous sparklines (`ref-dps-ranking`).** Navigate to `/dps-ranking/index.html`, click `.toolbar .tool-chips button.toggle:has-text('分段 DPS')`, and verify `table.gen[data-spk] .spk svg` has `getBoundingClientRect().width > 0` and `配装图标` toggles to `aria-pressed="false"`. Click `.dps-filters button.toggle:has-text('支援')` (`14` visible rows), toggle off, then click `仅可续` (`38` visible rows).
- **Rotation wheel, 15 cycle boards & live clock (`ref-rotation`).** Navigate to `/rotation/index.html` and verify `.rota .rota-card.is-now`, `.rota-clocks`, `document.querySelectorAll('.cyc-board').length === 15`, `tr[data-now-row]` count `=== 1`, and `td[data-now-col]` count `=== 24`.
- **RecPack thin-shell hydration, Seasons Chronicle & Palette (`ref-recpack`, `ref-seasons-palette`).**
  - On `/weapon-perks/index.html`, await `window.starsideEngine.ready`, verify `main[data-rec-pack]`, initial `.rec` count `=== 12`, total `records.length === 395`; fill `.tool-search-wrap .tool-search` with `狂乱` + press `Enter` -> `.tool-search-wrap .tool-count` reads `1 / 395` with `1` visible `.rec`.
  - On `/seasons/index.html`, verify `8` `.ch-era` eras, `29` `.ch-row` rows (`1` `.is-live`), `8` chips; fill `.tool-search-wrap .tool-search` with `回响` + press `Enter` -> `1 / 29` (`1` visible era).
  - On `/palette/index.html`, verify `4` sections, `28` `#sec-1 tbody tr:not(.lane)` rows, live `td.c-arc` computed color `rgb(95, 216, 224)`, and `[data-se-lock="1"]` locks.
- **Proof.** Capture viewport snapshots and screenshots: `evidence/reference-pages.{yaml,png}` and `evidence/seasons.{yaml,png}`.

## Gotchas

- On all 37 reference pages with `.toolbar` inside `.site-head`, `app.js` mounts `.tool-search` and `.tool-count` inside `.tool-search-wrap` (inside `nav.site-nav`), NOT inside `.toolbar` — and hides `.toolbar` completely on `NO_CHIPS` pages (`exotic-weapons`, `farming-sets`, `shopping-other`, `sources`). Always use `.tool-search-wrap .tool-search` / `.tool-search-wrap .tool-count`, and press `Enter` (or wait >90 ms) after `fill`.
- Never pass Playwright's `:has-text(...)` pseudo-selector into `document.querySelector()` inside `--raw eval` (throws `DOMException`); use `[...document.querySelectorAll(...)].find(...)` in `eval`.
- On `/dps-ranking/index.html`, `spark.js` injects `.spk svg` on initial load even while the `分段 DPS` column group is hidden; asserting `!!document.querySelector('.spk svg')` is vacuous — assert `getBoundingClientRect().width > 0`.
- `content-visibility: auto` applies on `/artifact-mods/`, `/armor-sets/`, **13** non-`/elements/*` RecPack pages (the 7 `/elements/*` pages do not set it), and long table pages (`/dps/`, `/game-mechanics/`, `/skill-damage/`, `/armor-mods/`, `/swap-dps/`, `/ability-cooldown/`); never use `--full-page` screenshots on them.
