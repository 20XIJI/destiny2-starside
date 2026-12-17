# Starside verification map

This directory is the maintained source for verifying the user-facing behavior of Destiny 2 Starside (`destiny2-starside`). Read this index before driving the app, then follow the matching feature file as the recipe.

## Baseline preconditions

- Run the Launch, Doctor, and Drive baseline from [`SKILL.md`](../SKILL.md): passing `npm run build` / `npm test`, isolated `127.0.0.1:$PORT` server, `1440×900` session `-s="$RUN_ID"` in `$SCRATCH`, CloudBase/counter route stubs, and first-visit `dialog.ss-notice` dismissal (unless testing `notices-and-raids.md`).
- Never drive a server instance or browser session started outside this verification run.

## Driving conventions

- Start every recipe from the baseline state unless its preconditions state otherwise; use explicit `/index.html` URLs and `behavior: 'instant'` scrolling per [`SKILL.md`](../SKILL.md#drive).
- Prefer ARIA roles, accessible names, and stable `data-*` attributes over DOM position, and treat quoted command names and flags as literal.

## Proof and skip reporting

- Capture both the user action and resulting state using the ARIA snapshot (`.yaml`), `1440×900` viewport screenshot (`.png`, never `--full-page` on `content-visibility: auto`), and `--raw eval` rules in [`SKILL.md`](../SKILL.md#evidence), retaining artifacts in `$EVIDENCE_DIR`.
- Record the feature ID and entry point with every artifact; report any unreachable path with its attempted command and unmet precondition, and never mark a skipped entry point verified via another path.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible behavior. It then uses exactly four H2 sections in this order:

1. `Sub-features` lists short IDs with one line for each behavior.
2. `How to get to it (user POV)` lists every user entry point.
3. `Driving it with playwright-cli` starts with `Preconditions:` and uses labeled bullets that pair each user action with an exact command and observable result.
4. `Gotchas` lists traps that can waste or invalidate a verification run.

Keep implementation details out of the map. Name only user paths, stable handles, required state, commands, and observable proof.

## Features

- [Global search & home preview](./global-search.md) covers pre-rendered home search with scope modes (`名称`/`详情`/`全部`), lazy-loaded `search.json.gz` + `pinyin-match.js` / `pinyin-dict.json.gz`, Chinese/pinyin/English & raid-alias matching, single-source `aria-selected` highlight & `.hits a` prerender exclusion, `.hero-clear` & two-step `Escape`, sticky `.home-nav` category bar (8 chips / 39 cards), and `.tool-search-wrap` landing-page row filtering.
- [Weapons armory & perk simulator](./weapons-armory.md) covers on-demand `.json.gz` + SSIP binary icon pack (`WPN_PACKS`) boot, chip-based DIM-syntax and strict `perk1:`/`perk2:` queries (`.wpn-chips .wpn-pill`), scope switching (weapons, exotic armor, armor sets), quick-filter presets, starlink rail & weapon detail perk / 3-choice catalyst (`N 选 1` + `.cat-meta`), tiered enhanced weapon mods (`T1`–`T5`), `perk-fx` / active effects, real-time `.stats-box` calculation, and PvE/PvP interactive sliders.
- [Weapon damage & DR calculator](./calc.md) covers `wd.json.gz` (294 sources, 8 targets, 7 payload categories across 9 browse tabs, 7 artifacts) and `dr.json.gz` (145 sources, 11 categories, 7 artifacts) interactive stacking, single-artifact mutual exclusion, power delta/threat/twisted modifiers, `Enter` search focus + lazy pinyin, `#calc-dialog` detail modal, build-import deep links (`?from=s29/<slug>` & `[data-imp-gun]`), `?m=&s=` share URL round-trips, and `dialog.ss-studio` (`img-studio.js`) PNG export.
- [Builds directory & single-shell viewer](./builds-directory.md) covers thin-shell `catalog.json.gz` directories (`/builds/index.html`, `/builds/sets/index.html`), 5-axis open exclusive facet console + default `隐藏 Aegis`, full-equipment pinyin search & `清空筛选` reset semantics, single-shell detail rendering (`/builds/view/index.html?id=s29/<slug>` via `builds/view.bundle.js`), `.dpanel` tooltips, `攻防计算` deep links, `dialog.ss-studio` PNG share modal, `.to-wpn` links, and set view toggling.
- [Build forge (creation, import & export)](./build-forge.md) covers `boot.js` + `vocab.json.gz` loading on both `/builds/new/index.html` and `/builds/new/set/index.html`, interactive slot pickers with lazy pinyin search, dynamic legendary weapon rigs (`[data-add-rig]`), scene-scoped facets, live markdown export in `#out`, unified `#imp-dlg` modal (Starside markdown + `dim.gg`/DIM export URL reverse import), and relabeled required-field submission validation (`formatLack()`).
- [Reference pages & interactive toolbars](./reference-pages.md) covers `.tool-search-wrap` in-page search (90 ms debounce / `Enter` flush) and section chips (`artifact-mods`, `/seasons/` chronicle), static color palette (`/palette/`), 20 `RecPack` thin-shell record pages (`assets/rec/*.json.gz` + `assets/engine.js`, `data-facets`), column-group toggles (`weapon-frames`, `dps`, `swap-dps`), the 3-mode Power Delta observer (`power-delta` + `.cd-slider` + `.cd-qchip`), DPS ranking filters & sparklines (`dps-ranking`), and weekly/daily rotation wheel, 15 cycle boards & live clock (`rotation`).
- [Armor 3.0 vendor stat calculator](./armor-rng.md) covers ghost-mod RNG roll locking (`[data-pick-*]`), 23-column weight ruler toggling, priority-stat hit verdicts, and `localStorage` ghost-mod persistence on `/armor-rng/index.html`.
- [Eververse, Xûr & Ada-1 rotation shop](./eververse-shop.md) covers vendor tab switching (`body[data-vendor]`), status bar / `.is-stale` / progressbar rendering, stubbed `eververse.json` + `xur.json` payloads (`article.ev-card-exo-wpn` exotic weapons, `article.xur-r-weapon` legendary weapons, official armor slot names), and embedded Xûr `ArmorRng` calculator sync.
- [Site notices & Raid/Dungeon guides](./notices-and-raids.md) covers the post-`load` first-visit `dialog.ss-notice` modal dismissal (including backdrop drag-out guard) and exact `localStorage.sn` ID persistence, `/notices/index.html` auto-acknowledgment, and the static 23-card `/raid-guides/index.html` directory.
- [Emblems catalog](./emblems.md) covers `/emblems/index.html` (1,071 bilingual emblems, 7 hues, 15 categories, 49 free redeem codes + copy-all, lazy pinyin search, URL state sync, batched `BATCH = 90` grid, and `#em-dlg` detail modal with in-game nameplate preview).
- [Tier list generator](./tier-list.md) covers `/tier/index.html` (2,384 pool items across 8 categories, tier presets including `从夯到拉`, pointer drag-and-drop from bench to rows, lazy pinyin & season-artifact filters, `dialog.ss-studio` PNG export, and `dialog.ss-dlg` reset confirmation).
- [Poster generator](./poster-studio.md) covers `/poster/index.html` (3 layout variants, 8 accents, 3 widths, 3 built-in templates, `{token|text}` & auto-coloring, IndexedDB draft persistence across reload, `dialog.ss-dlg` overwrite guard, and `SVG foreignObject` 2× PNG export via `dialog.ss-studio`).
- [Admin console & in-page WYSIWYG Edit Studio](./admin-gate.md) covers the starry dual-bezel login gate, stranger UID screen, `#top` + `#views` + `#ib` inbox workflows (`bdiscard`, `version`-guarded `emark`, `nextCursor` pagination, `insert_after`/`delete`/`reorder` diffs, role-gated `#sync-shop`/`[data-view="eds"]`), and the live in-page WYSIWYG Edit Studio (`admin/edit.js` + `admin/edit-studio.js`, `.se-desk`, rich-text token palette, gear icon picker vs locked icons, table row insert/delete, pointer-driven key/card reorder, `sa_studio_drafts_v1` drafts, and `chg_batch`/`edrop`).
- [Site-wide SSIP icon packs & Service Worker](./icon-packs-sw.md) covers opt-in local SW registration (`?sw=1`, `DOMContentLoaded` + `rAF`), 7-slot cache architecture including `starside-shell-v1` (Cache-First JS/CSS, SWR HTML, `STRICT_HTML` network-first) and `sw-ver.js` version-skew protection, single-request `.bin` pack interception across static & emblems pages, warm reloads, Canvas export compatibility, bypass rules, and the `?nosw=1` unregister kill-switch.
