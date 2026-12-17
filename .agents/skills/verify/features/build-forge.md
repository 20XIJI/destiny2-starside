# Build forge (creation, import & export)

The Build Forge (`/builds/new/index.html` and `/builds/new/set/index.html`) lets a user author a solo build or multi-build set using interactive slot pickers with pinyin search and dynamic weapon rigs, export live Starside markdown in `#out`, import Starside markdown or DIM loadout URLs via `#imp-dlg`, and validate required fields before submission.

## Sub-features

- `forge-pick` opens `.picker` for any `[data-slot]`, narrows candidates by class/slot rules with pinyin search, and manages dynamic legendary weapon rigs (`[data-add-rig]` / `[data-drop-rig]`).
- `forge-facets` toggles scene (`适用环境`), tier (`强度`), and scene-scoped tags (`标签`).
- `forge-set-tabs` adds, duplicates, reorders, and removes member builds on `/builds/new/set/index.html`.
- `forge-import` imports Starside markdown, `dim.gg/<id>` links, or DIM export URLs (`?loadout=…`) through `<dialog id="imp-dlg">`.
- `forge-submit-guard` blocks incomplete submissions on `#send` with user-facing field names in `#copy-tip`, focuses the first missing control, and submits when complete.

## How to get to it (user POV)

- Click `配装工具` or `合集工具` on `/index.html`, click `投稿配装` / `投稿合集` in the Builds Directory header, or navigate directly to `/builds/new/index.html` or `/builds/new/set/index.html`.

## Driving it with verify_site.cjs & playwright-cli

Preconditions:

- `node tools/verify_site.cjs --doctor` passes; for manual checks, stub CloudBase `/api` (`{"ok":1}`) and dismiss `dialog.ss-notice`.

- **Automated baseline (`forge-import`).** Run `node tools/verify_site.cjs --route /builds/new/index.html --route /builds/new/set/index.html`. Expect `routes 2/2` (boot, `#imp-dlg` drag-out guard, zero errors/overflow).
- **Required-field guard & slot pickers (`forge-submit-guard`, `forge-pick`, `forge-facets`).** Run `playwright-cli -s="$RUN_ID" goto "http://127.0.0.1:$PORT/builds/new/index.html"`, click `#send` on a blank form (confirm `#copy-tip` lists missing fields and focuses `[data-key="配装名"]`), pick class/element via `[data-slot="职业"]` and `[data-slot="元素"]`, search inside `.picker input.tool-search` with pinyin `cy`, and click `[data-add-rig]`.
- **DIM & markdown import -> submit (`forge-import`, `forge-submit-guard`).** Click `#open-import`, paste a DIM export URL or complete Starside markdown (matching a populated slot for `核心`) into `#in`, click `#do-import`, then click `#send` and confirm `#copy-tip` reads `投稿成功，等待审核`.
- **Proof.** Expand `#src` or toggle `#preview`, then run `playwright-cli -s="$RUN_ID" snapshot --filename="evidence/build-forge.yaml"` and `playwright-cli -s="$RUN_ID" screenshot --filename="evidence/build-forge.png"`.

## Gotchas

- Markdown import ignores `核心：<name>` unless `<name>` also exists in an icon-bearing slot (such as `超能`, `异域武器`, `传说武器`, or `异域护甲`).
- Leaving a dirty forge triggers native `beforeunload` on browser navigation (`dialog-accept`) and custom `dialog.ss-dlg` on in-page link clicks; a successful `#send` clears the dirty flag.
- `#out` is a `<textarea>` (read `.value`, not `.textContent`), and picker buttons use `.picker .picker-grid button.item`.
