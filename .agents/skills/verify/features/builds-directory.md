# Builds directory & single-shell viewer

The Builds Directory (`/builds/index.html` and `/builds/sets/index.html`) loads `catalog.json.gz` via `assets/boot.js` (`starsideBoot.loadGz`) + `builds/card.js`, exposes an open 5-axis exclusive facet console (`职业`, `属性`, `场景`, `标签`, `强度`) with a default-on `隐藏 Aegis` toggle and full-equipment Chinese/pinyin search (`data-q`), and opens every solo build or multi-build set inside the unified single-shell viewer (`/builds/view/index.html?id=s29/<slug>` via `builds/shards/s29.json.gz` + `builds/view.bundle.js`) with `.dpanel` hover tooltips, `攻防计算` (`a.op.calc-go`) deep links, `dialog.ss-studio` PNG share cards (`builds/shot.js` + `assets/img-studio.js`), and `.to-wpn` armory links.

## Sub-features

- `builds-console` renders 5 open single-select facet bars (`职业`, `属性`, `场景`, `标签`, `强度`, no `全部` buttons — click active button again to clear), default-on `button[data-hide-by="Aegis"][aria-pressed="true"]`, `button[data-facet-reset]` (`重置`, disabled when clean, preserves `隐藏 Aegis`), and full-equipment Chinese/pinyin search in `.toolbar .tool-search` (`li[data-q]`, 90 ms debounce / `Enter` flush, `button.tool-search-clear`, lazy pinyin).
- `builds-regroup` moves overlapping `突袭\t地牢` cards into the selected scene block while preserving `ord` order, and shows `.scene-share` prompts on shared scenes (e.g., solo `地牢`).
- `builds-empty-reset` displays `.tool-empty` with `button.op` (`清空筛选`) when combined filters + search yield 0 matches; clicking `清空筛选` clears filters and **only** turns `隐藏 Aegis` off (`aria-pressed="false"`) when `lastHiddenHits > 0` (the query/filters matched hidden Aegis builds) or when clearing filters still yields 0 visible items.
- `builds-view-detail` renders solo builds and multi-build sets in `/builds/view/index.html?id=s29/<slug>` via `builds/view.bundle.js`, synchronously attaching `main#build-view[data-src][data-kind="build"]`, displaying `.dpanel` hover/`:focus-visible` tooltips (`desc-live.json.gz`, toggleable via `[data-tip-sw]` / `localStorage.tipoff`), `.to-wpn` armory links (weapons `?w=…&perks=…`, exotic armor `?s=armor&w=…`, sets `?s=sets&w=set%3A…`), split action rows (top `.id-row`: `button.op.like` + `详情开关`; bottom `.build-foot` on solo or `.one-head .head-acts` on sets: `复制配装`, `导入 DIM`, `攻防计算` `a.op.calc-go` -> `../../calc/index.html?from=s29/<slug>[&mi=<i>]`, `导出图片` `button.op.shot[data-shot]` -> `dialog.ss-studio` with `适应`/`复制图片`/`保存 PNG`/`关闭` + optional `仅配置`), and `[data-setview]` (`展开全部` <-> `逐套查看`) on sets.

## How to get to it (user POV)

- Click `配装推荐` or `配装合集` on the home page, or navigate directly to `http://127.0.0.1:$PORT/builds/index.html` or `/builds/sets/index.html`.
- From `/builds/index.html`, click a visible card (`ul.entries li:not([hidden]) a.entry`) to open `/builds/view/index.html?id=s29/<slug>`, or use `.head-portals` to jump to `配装合集` / `投稿配装`.

## Driving it with playwright-cli

Preconditions:

- Starside is healthy at `http://127.0.0.1:$PORT/builds/index.html`.
- CloudBase API and static counter routes are stubbed per [`SKILL.md`](../SKILL.md#drive) (keeping `likes.json` / `?a=likes` as a flat `{"<season>_<slug>": count}` map), and `dialog.ss-notice` is dismissed.

- **Open Builds Directory & verify 5-axis console (`builds-console`).** Navigate to `/builds/index.html`, wait for `ul.entries li:not([hidden]) a.entry`, and verify `document.querySelectorAll('.facet-dims .facet-bar').length === 5`, `[data-hide-by="Aegis"][aria-pressed="true"]`, total cards (`157`) > visible non-Aegis cards (`128`), and `.scene-share` is present under `地牢`.
- **Scene regrouping & 5-axis filter (`builds-regroup`).** Click `[data-facet='场景'] button[data-v='地牢']` and `[data-facet='属性'] button[data-v='虚空']`; confirm `section.block:not([hidden])` collapses to `1` block, `.toolbar .tool-count` updates, and `[data-facet-reset]` becomes enabled. Click `[data-facet-reset]` to restore default grouping.
- **Zero-match & `清空筛选` reset (`builds-empty-reset`).** Fill `.toolbar .tool-search` with `不存在的配装xyz`, press `Enter` (flushes 90 ms debounce), click `.tool-empty button.op` (`清空筛选`), and confirm `[data-hide-by="Aegis"]` stays `aria-pressed="true"` (0 hidden Aegis hits). Now fill `.toolbar .tool-search` with `Aegis`, press `Enter`, verify `.tool-empty p` mentions `因「隐藏 Aegis」被隐藏`, click `.tool-empty button.op`, and confirm `[data-hide-by="Aegis"]` becomes `aria-pressed="false"` with all `157` cards visible.
- **Single-shell detail, `.dpanel` tooltip, `.to-wpn`, `攻防计算`, & `dialog.ss-studio` modal (`builds-view-detail`).** Click `ul.entries li:not([hidden]) a.entry >> nth=0` and wait for `a.item[data-d]`. Hover `a.item[data-d] >> nth=0` and verify `location.pathname === '/builds/view/index.html'`, `main#build-view[data-src]` starts with `builds/s29-`, `.dpanel .dp-body` resolves to non-empty text without `说明载入中…`, `.rig a.to-wpn` links to `../../weapons/index.html?w=…`, `a.op.calc-go` links to `../../calc/index.html?from=s29/<slug>`, and `button.op.shot[data-shot]` reads `导出图片`. Click `button.op.shot[data-shot]`, wait for `dialog.ss-studio[open] .ss-studio-stage img[src^="blob:"]`, verify action buttons (`适应`, `复制图片`, `保存 PNG`, `关闭`, plus `仅配置` when verdict/notes exist), then close via `dialog.ss-studio button[data-act="close"]`.
- **Build set view (`builds-view-detail`).** Navigate to `/builds/sets/index.html`, click `ul.entries li:not([hidden]) a.entry >> nth=0`, wait for `[data-setview]`, verify only `1` `.set-one` is initially visible (`:not([hidden])`) with per-member `a.op.calc-go` links ending in `&mi=<i>`, then click `[data-setview]` and confirm all `.set-one` sections become visible and button text changes to `逐套查看`.
- **Proof.** Capture the single-shell detail or studio modal: `playwright-cli -s="$RUN_ID" snapshot --filename="evidence/builds-detail.yaml"` and `playwright-cli -s="$RUN_ID" screenshot --filename="evidence/builds-detail.png"`.

## Gotchas

- `button[data-hide-by="Aegis"]` defaults to `aria-pressed="true"`, so DOM-first cards (Aegis builds) can be `[hidden]`. Always target visible cards with `ul.entries li:not([hidden]) a.entry`.
- Because `/builds/` and `/builds/sets/` place `.toolbar` inside `.facet-search-box` (not `.site-head`), `.toolbar .tool-search` works here (unlike the 37 reference pages) and there is no global `Enter`-to-focus shortcut; typing still debounces 90 ms (press `Enter` in the input to flush immediately).
- Build cards and detail views render dynamically from `builds/catalog.json.gz` and `builds/shards/s29.json.gz`; wait for `ul.entries a.entry` or `a.item[data-d]` after navigation.
- Hover descriptions render inside `<aside class="dpanel">` loaded from `builds/desc-live.json.gz` (unless `localStorage.tipoff` is set).
- `content-visibility: auto` applies to `.set-one` inside `/builds/view/index.html` (not `/builds/sets/index.html`); avoid `--full-page` on expanded multi-build sets.
