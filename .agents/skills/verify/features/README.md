# Starside verification map

This directory is the maintained source for verifying the user-facing behavior of Destiny 2 Starside (`destiny2-starside`). Read this index before driving the app, then follow the matching feature file as the recipe.

## Baseline preconditions

- `npm run build` and `npm test` pass from `/Users/eliver/code/MISC/destiny2-starside`.
- Launch an isolated HTTP server serving `site/` at `http://127.0.0.1:$PORT` with `RUN_ID="ss-$(date +%s)"`, `SCRATCH="/tmp/starside-verify-$RUN_ID"`, and `EVIDENCE_DIR="$SCRATCH/evidence"`.
- Run `playwright-cli` inside `$SCRATCH` using session `-s="$RUN_ID"` resized to `1440 900`.
- Intercept CloudBase API calls (`https://*.service.tcloudbase.com/api*`) with `playwright-cli -s="$RUN_ID" route` so offline runs are deterministic and never mutate production counters or submissions.
- On a clean browser profile, acknowledge `dialog.ss-notice` once (click `.ss-notice-ok`) unless testing the notice popup itself (`notices-and-raids.md`).
- Run the Doctor check from [`SKILL.md`](../SKILL.md) and require the expected `$PORT`, live server PID, and clean repo working tree.
- Never drive an instance or browser session that was not started by this verification run.

## Driving conventions

- Start every recipe from the baseline state unless its preconditions state otherwise.
- Always use explicit `/index.html` URLs (`cleanUrls` is disabled in `serve.json`).
- Prefer ARIA roles, accessible names, and stable `data-*` attributes over DOM position.
- Treat every command as literal. Keep quoted names and flags unchanged.
- Use `window.scrollTo({top: ..., behavior: 'instant'})` before reading layout or capturing a scrolled viewport.
- Retain all proof artifacts in `$EVIDENCE_DIR` during cleanup.

## Proof and skip reporting

- Capture the user action and the resulting state, not only the final screen.
- UI proof includes an ARIA snapshot (`.yaml`), a `1440×900` viewport screenshot (`.png`) with the page identity visible, and `--raw eval` state verification.
- Never use `--full-page` screenshots on pages with `content-visibility: auto`.
- Record the feature ID and entry point used with every artifact.
- Report an unreachable path with the attempted command and the unmet precondition.
- Do not report a skipped entry point as verified through a different path.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible behavior. It then uses exactly four H2 sections in this order:

1. `Sub-features` lists short IDs with one line for each behavior.
2. `How to get to it (user POV)` lists every user entry point.
3. `Driving it with playwright-cli` starts with `Preconditions:` and uses labeled bullets that pair each user action with an exact command and observable result.
4. `Gotchas` lists traps that can waste or invalidate a verification run.

Keep implementation details out of the map. Name only user paths, stable handles, required state, commands, and observable proof.

## Features

- [Global search & home preview](./global-search.md) covers pre-rendered home search with scope modes (`名称`/`详情`/`全部`), lazy-loaded `search.json.gz` + `pinyin-match.js` / `pinyin-dict.json.gz`, Chinese/pinyin/English matching, weapons armory jump links, two-step `Escape` clearing, and landing-page row filtering.
- [Weapons armory & perk simulator](./weapons-armory.md) covers `.json.gz` + SSIP binary icon pack (`WPN_PACKS`) boot and fallbacks, DIM-syntax and strict `perk1:`/`perk2:` queries, scope switching (weapons, exotic armor, armor sets), quick-filter presets, weapon detail perk & multi-choice catalyst (`N 选 1` + `.cat-meta`) selection, real-time `.stats-box` calculation, and PvE/PvP mode switching.
- [Builds directory & single-shell viewer](./builds-directory.md) covers thin-shell `catalog.json.gz` directories (`/builds/index.html`, `/builds/sets/index.html`), 5-axis open exclusive facet console + default `隐藏 Aegis`, full-equipment pinyin search, single-shell detail rendering (`/builds/view/index.html?id=s29/<slug>`), `.dpanel` tooltips, `shot.js` PNG share modal, `.to-wpn` links, and set view toggling.
- [Build forge (creation, import & export)](./build-forge.md) covers `boot.js` + `vocab.json.gz` loading, interactive slot pickers with lazy pinyin search, scene-scoped facets, live markdown export in `#out`, unified `#imp-dlg` modal (Starside markdown + `dim.gg`/DIM export URL reverse import), and required-field submission validation.
- [Reference pages & interactive toolbars](./reference-pages.md) covers in-page search and section chips (`artifact-mods`), 20 `RecPack` thin-shell record pages (`assets/rec/*.json.gz` + `assets/engine.js`, `data-facets`), column-group toggles (`weapon-frames`), the 3-mode Power Delta observer (`power-delta` + `.cd-slider`), DPS ranking filters & sparklines (`dps-ranking`), and weekly/daily rotation wheel & live clock (`rotation`).
- [Armor 3.0 vendor stat calculator](./armor-rng.md) covers ghost-mod RNG roll locking (`[data-pick-*]`), 23-column weight ruler toggling, priority-stat hit verdicts, and `localStorage` ghost-mod persistence on `/armor-rng/index.html`.
- [Eververse, Xûr & Ada-1 rotation shop](./eververse-shop.md) covers vendor tab switching (`body[data-vendor]`), status bar / `.is-stale` / progressbar rendering, stubbed `eververse.json` + `xur.json` payloads (official plug columns and armor slot names), and embedded Xûr `ArmorRng` calculator sync.
- [Site notices & Raid/Dungeon guides](./notices-and-raids.md) covers the first-visit `dialog.ss-notice` modal dismissal and exact `localStorage.sn` ID persistence, `/notices/index.html` auto-acknowledgment, and the static 23-card `/raid-guides/index.html` directory.
- [Admin console login & review gate](./admin-gate.md) covers the starry dual-bezel login gate, password visibility toggle, stranger UID screen, role-gated `#sync-shop` / `[data-view="eds"]` controls on offline-stubbed `boot`, and sign-out reset.
- [Site-wide SSIP icon packs & Service Worker](./icon-packs-sw.md) covers opt-in local SW registration (`?sw=1`), single-request `.bin` pack interception across static pages, `Cache API` warm reloads, Canvas export compatibility, non-icon / semantic-icon passthrough, and the `?nosw=1` unregister kill-switch.
