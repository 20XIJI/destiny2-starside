# Builds directory & single-shell viewer

The Builds Directory (`/builds/index.html` and `/builds/sets/index.html`) loads `catalog.json.gz` via `assets/boot.js` (`starsideBoot.loadGz`) + `builds/card.js`, exposes an open 5-axis exclusive facet console (`职业`, `属性`, `场景`, `标签`, `强度`) with a default-on `隐藏 Aegis` toggle and full-equipment Chinese/pinyin search (`data-q`), and opens every solo build or multi-build set inside the unified single-shell viewer (`/builds/view/index.html?id=s29/<slug>` via `builds/shards/s29.json.gz` + `builds/view.bundle.js`, the generated 5-script bundle of `assets/boot.js`, `builds/tip.js`, `builds/set.js`, `builds/likes.js`, and `builds/render.js`) with `.dpanel` hover tooltips, `攻防计算` (`a.op.calc-go`) deep links, `shot.js` PNG share cards, and `.to-wpn` armory links.

## Sub-features

- `builds-console` renders 5 open single-select facet bars (`职业`, `属性`, `场景`, `标签`, `强度`, no `全部` buttons — click active button again to clear), default-on `button[data-hide-by="Aegis"][aria-pressed="true"]`, `button[data-facet-reset]` (`重置`, preserves `隐藏 Aegis`), and full-equipment Chinese/pinyin search (`li[data-q]`, lazy-loading `assets/pinyin-match.js` + `assets/pinyin-dict.json.gz` on search interaction).
- `builds-regroup` moves overlapping `突袭\t地牢` cards into the selected scene block while preserving `ord` order, and shows `.scene-share` prompts when relevant.
- `builds-empty-reset` displays `.tool-empty` with `button.op` (`清空筛选`) when combined filters + search yield 0 matches, clearing all filters AND turning `隐藏 Aegis` off (`aria-pressed="false"`).
- `builds-view-detail` renders solo builds and multi-build sets in `/builds/view/index.html?id=s29/<slug>` via `builds/view.bundle.js`, synchronously attaching `main[data-src]` / `data-kind="build"`, displaying `.dpanel` hover tooltips (`desc-live.json.gz`), `.to-wpn` links (`../../weapons/index.html?w=…`), `.head-acts` (`点赞`, `复制配装`, `导入 DIM`, `攻防计算` `a.op.calc-go` -> `../../calc/index.html?from=s29/<slug>` and `&mi=<i>` on set members, `截图` -> `dialog.shot-dlg` with `仅配置`/`复制图片`/`保存 PNG`/`关闭`, and `详情开关`), and `[data-setview]` single-vs-all toggling on sets.

## How to get to it (user POV)

- Click `配装推荐` or `配装合集` on the home page, or navigate directly to `http://127.0.0.1:$PORT/builds/index.html` or `/builds/sets/index.html`.
- From `/builds/index.html`, click a visible card (`ul.entries li:not([hidden]) a.entry`) to open `/builds/view/index.html?id=s29/<slug>`, or use `.head-portals` to jump to `配装合集` / `投稿配装`.

## Driving it with playwright-cli

Preconditions:

- Starside is healthy at `http://127.0.0.1:$PORT/builds/index.html`.
- CloudBase API and static counter routes are stubbed per [`SKILL.md`](../SKILL.md#drive) (keeping `likes.json` / `?a=likes` as a flat `{"<season>_<slug>": count}` map), and `dialog.ss-notice` is dismissed.

- **Open Builds Directory & verify 5-axis console (`builds-console`).** Navigate to `/builds/index.html`, wait for `ul.entries li:not([hidden]) a.entry`, and run `playwright-cli -s="$RUN_ID" --raw eval "() => ({bars: document.querySelectorAll('.facet-dims .facet-bar').length, hideAegis: document.querySelector('[data-hide-by=\"Aegis\"]')?.getAttribute('aria-pressed'), cards: document.querySelectorAll('ul.entries a.entry').length})"`. Expect `bars: 5`, `hideAegis: "true"`, and `cards > 0`.
- **Scene regrouping & 5-axis filter (`builds-regroup`).** Click `[data-facet='场景'] button[data-v='地牢']` and `[data-facet='属性'] button[data-v='虚空']`; confirm `section.block:not([hidden])` collapses to `1` block and `.toolbar .tool-count` updates. Click `[data-facet='场景'] button[data-v='地牢']` again to deselect (no `全部` button) and verify cards return to original sections in `ord` order.
- **Zero-match & `清空筛选` reset (`builds-empty-reset`).** Fill `.toolbar .tool-search` with `不存在的配装xyz`, verify `!document.querySelector('.tool-empty').hidden` and `.tool-empty button.op` reads `清空筛选`, then click `.tool-empty button.op` and verify filters reset and `隐藏 Aegis` becomes `aria-pressed="false"`.
- **Single-shell detail, `.dpanel` tooltip, `.to-wpn`, `攻防计算`, & `shot.js` modal (`builds-view-detail`).** Click the first visible card (`ul.entries li:not([hidden]) a.entry >> nth=0`) and wait for `a.item[data-d]`. Hover `a.item[data-d] >> nth=0` and verify `location.pathname === '/builds/view/index.html'`, `main[data-src]` starts with `builds/s29-`, `.dpanel .dp-body` resolves to non-empty text without the loading placeholder (`说明载入中…`), `.rig a.to-wpn` links to `../../weapons/index.html?w=…`, and `a.op.calc-go` links to `../../calc/index.html?from=s29/<slug>`. Click `button.op.shot[data-shot]` and wait for `dialog.shot-dlg[open] .shot-body img[src^="blob:"]`; verify action buttons (`复制图片`, `保存 PNG`, `关闭`, plus `仅配置` when the build has verdict/notes).
- **Build set view (`builds-view-detail`).** Navigate to `/builds/sets/index.html`, click `ul.entries li:not([hidden]) a.entry >> nth=0`, wait for `[data-setview]`, and verify `.set-one` sections render inside `/builds/view/index.html?id=s29/<slug>` with per-member `a.op.calc-go` links ending in `&mi=<i>`.
- **Proof.** Capture the single-shell detail or screenshot modal: `playwright-cli -s="$RUN_ID" snapshot --filename="evidence/builds-detail.yaml"` and `playwright-cli -s="$RUN_ID" screenshot --filename="evidence/builds-detail.png"`.

## Gotchas

- `button[data-hide-by="Aegis"]` defaults to `aria-pressed="true"`, so DOM-first cards (such as Aegis builds) can be `[hidden]`. Always target visible cards with `ul.entries li:not([hidden]) a.entry` before clicking.
- Build cards and facet buttons are rendered dynamically from `builds/catalog.json.gz` via `assets/boot.js` + `builds/card.js` (and detail pages from `builds/shards/s29.json.gz` + `builds/view.bundle.js`); always wait for `ul.entries a.entry` or `a.item[data-d]` after navigation.
- Hover descriptions render inside `<aside class="dpanel">` (not `.item-tip`) loaded from `builds/desc-live.json.gz` (unless `localStorage.tipoff` is set).
- Legacy `/builds/s29/<slug>/index.html` URLs were removed in favor of `/builds/view/index.html?id=s29/<slug>` (redirected via `site/404.html` in production).
