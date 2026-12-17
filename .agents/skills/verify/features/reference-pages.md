# Reference pages & interactive toolbars

Generated reference pages (`/artifact-mods/`, `/weapon-frames/`, `/power-delta/`, `/dps-ranking/`, `/rotation/`, `/seasons/`, `/palette/`, and lazy-hydrated record pages such as `/weapon-perks/` and `/exotic-weapon/`) provide in-page search with section jump chips, table column-group toggles, the Power Delta chart observer, DPS ranking filters and sparklines, and the live weekly/daily rotation wheel.

## Sub-features

- `ref-search-chips` filters rows or cards via `.tool-search-wrap .tool-search` (with lazy pinyin on catalog items), hides empty sections and chips, and jumps smoothly without polluting browser history.
- `ref-recpack` hydrates record-block pages incrementally while searching across all records.
- `ref-col-groups` switches mutually exclusive numeric table column groups on `/weapon-frames/`, `/dps-ranking/`, `/dps/`, and `/swap-dps/`.
- `ref-chart` renders the 3-mode Power Delta observer (`/power-delta/index.html`) with slider, preset chips, zoom, curve overlay, two-point pin comparison, and data-table toggle.
- `ref-dps-ranking` combines column-group toggles, inline sparklines (`.spk svg`), class filters, and `.dps-filters` on `/dps-ranking/index.html`.
- `ref-rotation` renders the live rotation wheel, countdown bar, cycle boards, and active clock highlights on `/rotation/index.html`.
- `ref-seasons-palette` covers the Seasons Chronicle (`/seasons/index.html`) and static Color Palette (`/palette/index.html`).

## How to get to it (user POV)

- Open any reference card on `/index.html` or navigate directly to `/artifact-mods/index.html`, `/weapon-frames/index.html`, `/power-delta/index.html`, `/dps-ranking/index.html`, `/rotation/index.html`, `/seasons/index.html`, `/palette/index.html`, or `/weapon-perks/index.html`.

## Driving it with verify_site.cjs & playwright-cli

Preconditions:

- `node tools/verify_site.cjs --doctor` passes; for manual visual checks, isolated server and `playwright-cli -s="$RUN_ID"` are running at `1440×900` with `dialog.ss-notice` dismissed.

- **Automated baseline across representative reference pages.** Run `node tools/verify_site.cjs --route /artifact-mods/index.html --route /weapon-frames/index.html --route /power-delta/index.html --route /dps-ranking/index.html --route /rotation/index.html --route /seasons/index.html --route /palette/index.html --route /weapon-perks/index.html`. Expect `routes 8/8` (search/pinyin, DPS filters, zero errors/overflow/broken images).
- **Column groups & non-vacuous sparklines (`ref-col-groups`, `ref-dps-ranking`).** Run `playwright-cli -s="$RUN_ID" goto "http://127.0.0.1:$PORT/dps-ranking/index.html"`, click `.toolbar .tool-chips button.toggle:has-text("分段 DPS")`, and assert `table.gen[data-spk] .spk svg` has `getBoundingClientRect().width > 0`.
- **Power Delta observer (`ref-chart`).** Run `playwright-cli -s="$RUN_ID" goto "http://127.0.0.1:$PORT/power-delta/index.html"`, switch `[data-mode="marginal"]`, toggle `.chart-tog.zoom` and `数据表`, and run `probe_interactive.py` on `.cd-slider` when auditing continuous slider behavior.
- **Proof.** Run `playwright-cli -s="$RUN_ID" snapshot --filename="evidence/reference-pages.yaml"` and `playwright-cli -s="$RUN_ID" screenshot --filename="evidence/reference-pages.png"`.

## Gotchas

- On reference pages whose `.toolbar` lives inside `.site-head`, search mounts in `.tool-search-wrap .tool-search` (and `.toolbar` hides completely on chip-less pages like `/sources/`). Press `Enter` or wait > 90 ms after `fill`.
- On `/dps-ranking/index.html`, `.spk svg` exists in the DOM even while the `分段 DPS` column group is hidden; always assert rendered width `> 0`.
- Long table and non-element record pages apply `content-visibility: auto`; never use `--full-page` screenshots.
