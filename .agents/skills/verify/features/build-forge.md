# Build forge (creation, import & export)

The Build Forge (`/builds/new/index.html` and `/builds/new/set/index.html`) loads `builds/vocab.json.gz` at boot via `builds/boot.js` (and lazily loads two-tier `desc-live.json.gz` / `desc-form.json.gz` descriptions on first `[data-d]` hover/focus), lets a user author a single build or multi-build set (up to 12) from live candidate pickers with lazy pinyin search, exports Starside markdown in `#out`, imports Starside markdown or `dim.gg` / DIM export URLs via the unified `#imp-dlg` modal, and validates required fields before submission.

## Sub-features

- `forge-boot` loads `window.starsideBoot` + `vocab.json.gz` (falling back to `vocab.js`) and exposes `window.starsideForm`.
- `forge-pick` opens `.picker` for any `[data-slot]` (`职业`, `元素`, `超能`, `异域护甲`, `异域武器`, etc.), lazy-loads `assets/boot.js` + `assets/pinyin-match.js` + `assets/pinyin-dict.json.gz` on `.picker input.tool-search` focus or input (falling back to `assets/pinyin.js`), narrows candidates by class/slot/tier rules, and supports dynamic controls (`[data-add="移动"]`, `[data-count="碎片"] [data-step]`, `.ex-perks` / `.spirits`, 6-stat picker).
- `forge-facets` toggles scene (`适用环境`), tier (`强度`), and scene-scoped tags (`标签` only shown for `突袭`/`地牢` or `PVP`).
- `forge-import` opens `<dialog id="imp-dlg">` via `#open-import`, accepts Starside markdown, `dim.gg/<id>` short links, or DIM export URLs (`?loadout=…`) in `#in`, imports on `#do-import`, closes `#imp-dlg`, and reports `导入完成` / `已从 DIM 导入` in `#copy-tip` and `.imp-toast-msg`.
- `forge-submit-guard` blocks submission (`#send`) when any of the 7 required fields (`名字`, `推荐人`, `职业`, `属性`, `场景`, `强度`, `核心`) are missing on `/builds/new/index.html` (or on `/builds/new/set/index.html`, fewer than 2 complete builds / `SET_MAX = 12` / per-build `PER` fields), focuses the first missing control, and sends `POST {a:"sub",md}` when complete.

## How to get to it (user POV)

- Click `配装工具` or `合集工具` on the home page, click `投稿配装` in the Builds Directory header, or navigate directly to `http://127.0.0.1:$PORT/builds/new/index.html` (or `/builds/new/set/index.html`).

## Driving it with playwright-cli

Preconditions:

- Starside is healthy at `http://127.0.0.1:$PORT/builds/new/index.html`.
- CloudBase API requests are stubbed with `playwright-cli -s="$RUN_ID" route "https://*.service.tcloudbase.com/api*" --body='{"ok":1}'` and any `dialog.ss-notice` modal is dismissed.

- **Open Build Forge (`forge-boot`).** Navigate to `/builds/new/index.html` and wait for `window.starsideForm`. Verify `Boolean(window.starsideBoot && window.starsideForm && document.getElementById('imp-dlg'))` is `true`.
- **Check submission guard on empty form (`forge-submit-guard`).** Click `#send` (`投稿`) on a blank form and run `playwright-cli -s="$RUN_ID" --raw eval "() => document.getElementById('copy-tip').textContent"`. Result reads `尚未填写：名字、推荐人、职业、属性、场景、强度、核心，补齐后再投稿`.
- **Pick class, element, and test lazy pinyin (`forge-pick`).** Click `[data-slot='职业']`, pick `.picker .picker-grid button.item >> nth=0` (`猎人`); click `[data-slot='元素']`, pick `.picker .picker-grid button.item:has-text('棱镜')`; assert `#sheet.b-prismatic` and `.cls-id` contains `猎人 · 棱镜`. Open `[data-slot='手雷']`, fill `.picker input.tool-search` with `cy`, and confirm `Boolean(window.starsidePy)` loads and narrows the candidate grid.
- **Toggle scene-scoped tags (`forge-facets`).** Click `.facets button:has-text('突袭')` and `.facets button:has-text('meta')`, confirming `!document.querySelector("button[data-for*='突袭']").hidden`.
- **Unified import modal — Starside markdown & DIM reverse import (`forge-import`).** Click `#open-import`, verify `document.getElementById('imp-dlg').open === true`, fill `#in` with a DIM export URL (`https://app.destinyitemmanager.com/loadouts?loadout=%7B%22name%22%3A%22DIM%E6%B5%8B%E8%AF%95%22%2C%22classType%22%3A1%2C%22equipped%22%3A%5B%7B%22hash%22%3A4282591831%7D%5D%7D`), and click `#do-import`. Verify `#imp-dlg` closes, `#copy-tip` starts with `已从 DIM 导入`, and `#out` reflects `# DIM测试` / `分支：棱镜`. Repeat `#open-import` with a complete 7-field Starside markdown payload and `#do-import`, verifying `#copy-tip` reads `导入完成`, then click `#send` to confirm `投稿成功，等待审核`.
- **Proof.** Expand `#src` (`document.getElementById('src').open = true`) and capture `evidence/build-forge.yaml` and `evidence/build-forge.png`.

## Gotchas

- `#imp` and `#to-import` were removed; importing requires opening `#imp-dlg` via `#open-import` and clicking `#do-import` (plain `input` events on `#in` do not trigger import).
- Candidate buttons inside `.picker .picker-grid` use `button.item` (there is no `.pick-item` class).
- Prose inputs (`描述`, `注解`, `审核意见`, `合集介绍`) use an overlay `.ink` mirror (`el.style.color = 'transparent'`) to render `{token|…}` color markers; `#out` is a `<textarea>`, so read `document.getElementById('out').value` (not `.textContent`) for serialized markdown.
- Editing the form marks it dirty and registers a `beforeunload` confirmation prompt; when navigating away in the same browser session, accept the prompt via `playwright-cli -s="$RUN_ID" dialog-accept`.
- `#f-verdict` (`审核意见`) stays hidden for public users unless `starsideForm.review(true)` is invoked or an imported build contains `## 审核意见`.
