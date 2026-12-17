# Starside verification map

This directory is the maintained user-POV verification map for Destiny 2 Starside (`destiny2-starside`). Run the 0-token Control CLI (`node tools/verify_site.cjs`) first for deterministic invariants, then use the matching feature file below for visual inspection or exploratory flows.

## Baseline preconditions

- Run `npm run build`, `npm test`, and `node tools/verify_site.cjs --doctor` / `--changed` (or `--all`) from [`SKILL.md`](../SKILL.md).
- For manual visual or exploratory checks, launch an isolated `127.0.0.1:$PORT` server and `1440×900` `playwright-cli` session `-s="$RUN_ID"` in `$SCRATCH` with CloudBase/rotation route stubs and `dialog.ss-notice` dismissed (unless testing `notices-and-raids.md`).
- Never drive a server instance or browser session started outside this verification run.

## Driving conventions

- Start every recipe from the Control CLI command, then drive exploratory steps via explicit `/index.html` URLs and `behavior: 'instant'` scrolling.
- Prefer ARIA roles, accessible names, and stable `data-*` attributes over DOM position or volatile item counts.

## Proof and skip reporting

- Automated proof records the `tools/verify_site.cjs` command and pass/fail counts.
- Visual or exploratory proof captures both the user action and resulting state as an ARIA snapshot (`.yaml`) and `1440×900` viewport screenshot (`.png`, never `--full-page` on `content-visibility: auto`) inside `$EVIDENCE_DIR`.
- Report any unreachable path with its attempted command and unmet precondition; never mark a skipped entry point verified via another path.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible behavior. It then uses exactly four H2 sections in this order:

1. `Sub-features` lists short IDs with one line for each behavior.
2. `How to get to it (user POV)` lists every user entry point.
3. `Driving it with verify_site.cjs & playwright-cli` starts with `Preconditions:` and pairs each user check with an exact command and observable result.
4. `Gotchas` lists non-obvious traps that can waste or invalidate a verification run.

Keep internal implementation details and volatile catalog counts out of the map.

## Features

- [Global search & home preview](./global-search.md) covers home search across scope modes (`名称`/`详情`/`全部`), Chinese/pinyin/English and raid-alias matching, single-source keyboard+pointer highlight, clear/Escape behavior, sticky category navigation, and search-to-page landing.
- [Weapons armory & perk simulator](./weapons-armory.md) covers weapon, exotic armor, and armor-set browsing, chip-based DIM queries and presets, split perk/catalyst/tier/enhanced-mod inspection, and PvE/PvP stat sliders.
- [Weapon damage & DR calculator](./calc.md) covers weapon damage and damage resistance mode switching, stacking modifiers, single-artifact mutual exclusion, source detail dialogs, build-import deep links, share URL round-trips, and PNG export.
- [Builds directory & single-shell viewer](./builds-directory.md) covers solo build and build-set directories, 5-axis filtering with `隐藏 Aegis`, empty-state reset behavior, single-shell detail views, tooltips, armory/calculator deep links, and PNG share cards.
- [Build forge (creation, import & export)](./build-forge.md) covers single-build and multi-build set authoring, slot pickers with pinyin search, dynamic weapon rigs, live markdown export, unified markdown/DIM import, and required-field submission validation.
- [Reference pages & interactive toolbars](./reference-pages.md) covers in-page search and section chips, lazy-hydrated record pages, table column-group toggles, the Power Delta chart observer, DPS ranking filters and sparklines, the rotation wheel and cycle boards, Seasons Chronicle, and Color Palette.
- [Armor 3.0 vendor stat calculator](./armor-rng.md) covers ghost-mod roll locking, the 23-column weight ruler, priority-stat hit verdicts, and ghost-mod persistence.
- [Eververse, Xûr & Ada-1 rotation shop](./eververse-shop.md) covers vendor tab switching, status and staleness banners, Eververse/Xûr/Ada-1 inventory rendering, and the embedded Xûr Armor 3.0 calculator.
- [Site notices & Raid/Dungeon guides](./notices-and-raids.md) covers the first-visit site notice modal (including drag-out close guard and persistence), the notice archive, and the Raid & Dungeon guide directory.
- [Emblems catalog](./emblems.md) covers bilingual emblem browsing, official/free-code/special-offer category and hue filtering, pinyin search, URL state sync, one-click copy, and the in-game nameplate preview modal.
- [Tier list generator](./tier-list.md) covers category/pinyin item filtering, tier presets, row customization, pointer drag-and-drop from bench to rows, PNG export, and confirmation-guarded reset.
- [Poster generator](./poster-studio.md) covers layout/accent/width/template switching, live Markdown card preview with auto-coloring, IndexedDB draft persistence across reload, and 2× PNG export.
- [Admin console & in-page WYSIWYG Edit Studio](./admin-gate.md) covers editor sign-in and stranger UID gating, review queue and split inbox workflows, and the in-page WYSIWYG Edit Studio for rich text, icons, table rows, pointer reordering, and batch submission.
- [Site-wide SSIP icon packs & Service Worker](./icon-packs-sw.md) covers opt-in local Service Worker activation, shell/icon-pack caching, cross-version skew protection, canvas export compatibility, and the `?nosw=1` kill-switch.
