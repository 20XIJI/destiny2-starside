# Reference pages & interactive toolbars

Reference pages (`/artifact-mods/index.html`, `/weapon-frames/index.html`, `/power-delta/index.html`, `/dps-ranking/index.html`, `/rotation/index.html`, 20 `RecPack` thin-shell record pages such as `/weapon-perks/index.html` and `/exotic-weapon/index.html`, and 60+ generated pages) provide toolbar and interactive modules driven by `assets/app.js`, `assets/boot.js`, `assets/engine.js`, `assets/chart.js`, `assets/spark.js`, `assets/rota.js`, and `dps-ranking/filter.js`: in-page text/pinyin search with section jump chips and `data-facets`, lazy `RecPack` hydration, column-group visibility toggles (`data-cols` / `data-solo`), the 3-mode Power Delta observer (`data-chart`), DPS ranking filters & inline sparklines, and the live rotation wheel & clock.

## Sub-features

- `ref-search-chips` filters `.mod` / `.set` / `.rec` / `.gen tbody tr:not(.lane)` items by substring, `data-facets`, or item-name pinyin (lazy-loading `assets/boot.js` → `assets/pinyin-match.js` → `assets/pinyin-dict.json.gz`, with `assets/pinyin.js` as `file://`/fallback), hides empty sections and their `.chip` links, and scrolls instantaneously (`behavior: 'instant'`) to a section via `replaceState` on chip click.
- `ref-recpack` boots the 20 `NEW` record-block pages (`main[data-rec-pack]`) from `assets/rec/*.json.gz` via `assets/engine.js`, initially rendering `INITIAL_BATCH = 12` `.rec` nodes while filtering across all unhydrated records on search/facet input once `window.starsideEngine.ready` resolves.
- `ref-col-groups` toggles table column groups on `/weapon-frames/index.html` (`data-cols`, `data-solo`), enforcing mutual exclusion among numeric DPS/reload column groups while keeping identity columns visible.
- `ref-chart` renders the interactive Power Delta observer on `/power-delta/index.html` (`960×320`) with three modes (`mult` / `marginal` / `ehp`), combat-zone zoom (`.chart-tog.zoom`), curve overlay (`.chart-tog.s1`), mark toggle (`标注`, hidden outside `mult`), bottom deck slider (`.cd-slider` / `.cd-num`), and source table drawer (`数据表`).
- `ref-dps-ranking` renders column-group toggles, inline 10s–60s sparklines (`table.gen[data-spk] .spk svg` via `assets/spark.js`), class dropdown (`details.class-filter`), and `.dps-filters` (category buttons derived from the `类别` column in `通用`/`专精`/`支援` order, plus `仅可续` and `排除整活/BUG`) on `/dps-ranking/index.html`.
- `ref-rotation` renders the weekly rotation wheel (`.rota` via `assets/rota.js`), live countdown bar (`.rota-clocks`), cycle highlights (`.is-now`), and live table clock highlights (`tr[data-now-row]` and `td[data-now-col]`) on `/rotation/index.html`.

## How to get to it (user POV)

- Click `神器模组`, `武器框架`, `压光伤害`, `DPS 排行`, or `轮换速查表` on the home page, or navigate directly to `/artifact-mods/index.html`, `/weapon-frames/index.html`, `/power-delta/index.html`, `/dps-ranking/index.html`, or `/rotation/index.html`.

## Driving it with playwright-cli

Preconditions:

- Starside is healthy at `http://127.0.0.1:$PORT/`.
- CloudBase API requests are stubbed and any `dialog.ss-notice` modal is dismissed.

- **Artifact Mods search & chip jump (`ref-search-chips`).** Navigate to `/artifact-mods/index.html`, fill `.toolbar .tool-search` with `狙击手冥想`, and run `playwright-cli -s="$RUN_ID" --raw eval "() => ({count: document.querySelector('.toolbar .tool-count')?.textContent, visibleArts: document.querySelectorAll('.artifact:not([hidden])').length, totalMods: document.querySelectorAll('.mod').length})"`. Expect `{count: "2 / 147", visibleArts: 2, totalMods: 147}`. Clear search (`""`), record `history.length`, click `.tool-chips a.chip >> nth=-1`, and confirm `location.hash` updates via `replaceState` without incrementing `history.length`.
- **Weapon Frames column-group toggles (`ref-col-groups`).** Navigate to `/weapon-frames/index.html`, click `.tool-chips button.toggle:has-text('首领 DPS')`, and run `playwright-cli -s="$RUN_ID" --raw eval "() => { const b = n => [...document.querySelectorAll('.tool-chips button.toggle')].find(x => x.textContent.trim() === n)?.getAttribute('aria-pressed'); return {base: b('基础数值'), boss: b('首领 DPS')}; }"`. Expect `{base: "false", boss: "true"}`.
- **Power Delta observer (`ref-chart`).** Navigate to `/power-delta/index.html`, wait for `.chart-seg` and `.cd-slider`, and confirm `[data-mode="mult"]` has `aria-pressed="true"` and `.off-screen > table.gen` is tucked. Switch to `[data-mode="marginal"]` (`标注` hides), toggle `.chart-tog.zoom`, `.chart-tog.s1`, and `数据表` (`.off-screen` removed). Use `probe_interactive.py` on `.cd-slider` when verifying continuous slider readout stability.
- **DPS Ranking filters & sparklines (`ref-dps-ranking`).** Navigate to `/dps-ranking/index.html`, click `.tool-chips button.toggle:has-text('分段 DPS')` and verify `!!document.querySelector('table.gen[data-spk] .spk svg')` is `true`. Click `.dps-filters button.toggle:has-text('支援')` and confirm visible `.gen tbody tr:not([hidden])` equals `14` (all rows have `类别 === '支援'`), toggle it off, then click `仅可续` and verify visible rows shrink (e.g., `38` of `107` rows) and every visible row matches sustainability.
- **Rotation wheel & live clock (`ref-rotation`).** Navigate to `/rotation/index.html`, wait for `.rota` and `.rota-clocks`, and verify `!!document.querySelector('.rota') && !!document.querySelector('.rota-clocks')`, `document.querySelectorAll('.is-now').length > 0`, `document.querySelectorAll('tr[data-now-row]').length === 1`, and `document.querySelectorAll('td[data-now-col]').length === 24` (do not rely on `[aria-current]`, which unconditionally matches the static breadcrumb and scroll-spy chip).
- **RecPack thin-shell hydration & search (`ref-recpack`).** Navigate to `/weapon-perks/index.html`, await `window.starsideEngine.ready`, and verify `!!document.querySelector('main[data-rec-pack]')` and initial `document.querySelectorAll('.rec').length === 12`. Fill `.toolbar .tool-search` with `狂乱` and verify `.toolbar .tool-count` matches across the full pack (e.g., `1 / 395`) and materializes the matching `.rec` card(s).
- **Proof.** Capture a viewport screenshot and ARIA snapshot: `playwright-cli -s="$RUN_ID" snapshot --filename="evidence/reference-pages.yaml"` and `playwright-cli -s="$RUN_ID" screenshot --filename="evidence/reference-pages.png"`.

## Gotchas

- Never pass Playwright's `:has-text(...)` pseudo-selector into `document.querySelector()` inside `--raw eval` (it throws `DOMException`); use `[...document.querySelectorAll(...)].find(...)` in `eval`.
- Twenty `NEW` record-block pages use `RecPack` (`assets/rec/*.json.gz` + `assets/engine.js`, including `exotic-armor`, `exotic-armors`, `exotic-weapon`, `exotic-weapons`, `shopping-heavy`, `shopping-primary`, `shopping-special`, `weapon-perks`). Wait for `window.starsideEngine.ready` (and call `await window.starsideEngine.hydrateAll()` if asserting full-page DOM counts beyond `INITIAL_BATCH = 12`).
- Never use `playwright-cli screenshot --full-page` on `/artifact-mods/index.html`, `/armor-sets/index.html`, the 20 `RecPack` pages (`.block` uses `content-visibility: auto`), or table pages with `content-visibility: auto` (`/dps/`, `/game-mechanics/`, `/skill-damage/`, `/armor-mods/`, `/swap-dps/`, `/ability-cooldown/`) — off-screen rows render blank; scroll with `behavior: 'instant'` and take a viewport screenshot.
