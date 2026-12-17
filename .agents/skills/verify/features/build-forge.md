# Build forge (creation, import & export)

The Build Forge (`/builds/new/index.html` and `/builds/new/set/index.html`) loads `builds/vocab.json.gz` at boot via `assets/boot.js` (and lazily loads two-tier `desc-live.json.gz` / `desc-form.json.gz` descriptions on first `[data-d]` hover/focus), lets a user author a single build or multi-build set (up to 12) from live candidate pickers with lazy pinyin search and dynamic weapon rigs, exports Starside markdown in `#out`, imports Starside markdown or `dim.gg` / DIM export URLs via the unified `#imp-dlg` modal, and validates required fields with user-facing labels before submission.

## Sub-features

- `forge-boot` loads `window.starsideBoot` + `vocab.json.gz` (`window.starsideVocab`) and exposes `window.starsideFormReady` and `window.starsideForm`.
- `forge-pick` opens `.picker` for any `[data-slot]` (`职业`, `元素`, `超能`, `异域护甲`, `异域武器`, etc.), lazy-loads `assets/pinyin-match.js` + `assets/pinyin-dict.json.gz` on `.picker input.tool-search` focus or input, narrows candidates by class/slot/tier rules, and supports dynamic controls (`[data-add="移动"]`, `[data-count="碎片"] [data-step]`, `[data-add="起源特性"]`, `[data-add-rig]` / `[data-drop-rig]` up to `LEG_MAX = 6`, `.ex-perks` / `.spirits`, 6-stat picker).
- `forge-facets` toggles scene (`适用环境`, with `突袭`/`地牢` co-selection and review-only `功能性[data-review]`), tier (`强度`), and scene-scoped tags (`标签` only shown for `突袭`/`地牢` or `PVP`).
- `forge-set-tabs` manages 2–12 builds on `/builds/new/set/index.html` via `#set-tabs` (`[data-set-add]`, `[data-set-copy]`, `[data-drop]`, pointer drag / `Alt+ArrowUp/ArrowDown` reorder), updating `#set-n`, `#f-set-core`, and `[data-mirror="合集铭牌"]`.
- `forge-import` opens `<dialog id="imp-dlg">` via `#open-import`, accepts Starside markdown, `dim.gg/<id>` short links, or DIM export URLs (`?loadout=…`) in `#in`, imports on `#do-import`, closes `#imp-dlg`, and reports `导入完成` / `已从 DIM 导入` in `#copy-tip` and `.imp-toast-msg` (errors in `#imp-tip`).
- `forge-submit-guard` blocks submission (`#send`) via `formatLack(starsideSource.lacking(md))` using relabeled field names (`配装名称`/`合集名称`, `推荐人`, `职业`, `元素`, `适用环境`, `强度`, `核心`, plus per-member checks in set mode), focuses the first missing control, and sends `POST {a:"sub",md}` when complete; also provides `#preview` (`#sheet.preview`), `#copy`, `#shot`, and `#tipsw`.

## How to get to it (user POV)

- Click `配装工具` or `合集工具` on the home page, click `投稿配装` / `投稿合集` in the Builds Directory header, or navigate directly to `http://127.0.0.1:$PORT/builds/new/index.html` (or `/builds/new/set/index.html`).

## Driving it with playwright-cli

Preconditions:

- Starside is healthy at `http://127.0.0.1:$PORT/builds/new/index.html`.
- CloudBase API and `**/rotation/stats.json` routes are stubbed (`{"ok":1}`), and any `dialog.ss-notice` modal is dismissed. (If testing `dim.gg/<id>` short links, also stub `https://api.destinyitemmanager.com/loadout_share*`.)

- **Open Build Forge (`forge-boot`).** Navigate to `/builds/new/index.html` and await `window.starsideFormReady`. Verify `Boolean(window.starsideBoot && window.starsideForm && window.starsideVocab && document.getElementById('imp-dlg'))` is `true`.
- **Check submission guard on empty form (`forge-submit-guard`).** Click `#send` (`投稿`) on a blank form and assert `document.getElementById('copy-tip').textContent` reads `尚未填写：配装名称、推荐人、职业、元素、适用环境、强度、核心，补齐后再投稿` and `document.activeElement.dataset.key === '配装名'`.
- **Pick class, element, lazy pinyin & dynamic weapon rig (`forge-pick`, `forge-facets`).** Click `[data-slot='职业']`, pick `.picker .picker-grid button.item >> nth=0` (`猎人`); click `[data-slot='元素']`, pick `.picker .picker-grid button.item:has-text('棱镜')`; assert `#sheet.b-prismatic` and `.cls-id` contains `猎人 · 棱镜`. Open `[data-slot='手雷']`, fill `.picker input.tool-search` with `cy`, await `window.starsidePyReady`, and confirm `Boolean(window.starsidePy)` and `2` matching grenade items. Click `.facets button:has-text('突袭')` (`!document.querySelector("button[data-for*='突袭']").hidden`) and click `[data-add-rig]` (legendary `.rig:not(.ex-rig)` count increases to `3`).
- **Unified import modal — DIM reverse import & Starside markdown -> submit (`forge-import`, `forge-submit-guard`).** Click `#open-import`, verify `document.getElementById('imp-dlg').open === true`, fill `#in` with a DIM export URL (`https://app.destinyitemmanager.com/loadouts?loadout=%7B%22name%22%3A%22DIM%E6%B5%8B%E8%AF%95%22%2C%22classType%22%3A1%2C%22equipped%22%3A%5B%7B%22hash%22%3A4282591831%7D%5D%7D`), and click `#do-import`; confirm `#imp-dlg` closes, `#copy-tip` starts with `已从 DIM 导入`, and `#out` reflects `# DIM测试` / `分支：棱镜`. Repeat `#open-import` with a complete Starside markdown payload **that includes the matching slot item for `核心`** (e.g., `核心：丝线打击` paired with `## 职业\n\n职业：猎人\n超能：丝线打击`), click `#do-import` (`导入完成`), then click `#send` and assert `#copy-tip` reads `投稿成功，等待审核` (which also resets the dirty guard).
- **Set Forge smoke check (`forge-set-tabs`).** Navigate to `/builds/new/set/index.html`, await `window.starsideFormReady`, click `[data-set-add]` (`#set-n` reads `2 套`), click `#send`, and confirm `#copy-tip` starts with `尚未填写：两套填齐的配装（现在 0 套）、合集名称、推荐人、适用环境、强度、`. (When leaving this dirty page in the same session, accept `beforeunload` via `dialog-accept`.)
- **Proof.** Expand `#src` (`document.getElementById('src').open = true`) or toggle `#preview` and capture `evidence/build-forge.yaml` and `evidence/build-forge.png`.

## Gotchas

- `importMd()` skips `核心：<name>` unless `<name>` is also populated in an icon-bearing build slot (such as `超能`, `异域武器`, `传说武器`, or `异域护甲`); header-only markdown without the matching slot triggers a `核心` missing-field error on `#send`.
- Leaving a dirty form (`out.value !== blank`) triggers **two** guard paths: browser URL navigation (`goto`/`reload`) fires native `beforeunload` (handle with `playwright-cli -s="$RUN_ID" dialog-accept`), while clicking an in-page `<a href>` opens custom `dialog.ss-dlg` (`确认离开` / `留在当前页`). Submitting successfully resets `blank`.
- Candidate buttons inside `.picker .picker-grid` use `button.item` (no `.pick-item` class); `#out` is a `<textarea>`, so read `.value` (not `.textContent`).
- `#f-verdict` (`审核意见`) and the `功能性` scene button (`button[data-review]`) stay hidden for public users unless `starsideForm.review(true)` is called (or `## 审核意见` is imported).
