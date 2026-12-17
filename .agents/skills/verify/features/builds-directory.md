# Builds directory & single-shell viewer

The Builds Directory (`/builds/index.html` and `/builds/sets/index.html`) lets a user filter solo builds and build sets across 5 exclusive facets (`职业`, `属性`, `场景`, `标签`, `强度`), toggle `隐藏 Aegis`, search equipment by Chinese or pinyin, and inspect any build in the unified viewer (`/builds/view/index.html?id=s29/<slug>`) with hover tooltips, armory/calculator links, and PNG share cards.

## Sub-features

- `builds-console` renders 5 single-select facet bars, default-on `隐藏 Aegis` (`[data-hide-by="Aegis"]`), reset button (`[data-facet-reset]`), and full-equipment search (`.toolbar .tool-search`).
- `builds-regroup` regroups dual-scene (`突袭`/`地牢`) builds under the chosen scene block.
- `builds-empty-reset` displays `.tool-empty` with `清空筛选`; clearing turns `隐藏 Aegis` off only when hidden Aegis builds matched the query or no non-Aegis builds remain.
- `builds-view-detail` renders solo builds and multi-build sets in `/builds/view/index.html?id=s29/<slug>` with `.dpanel` tooltips, `.to-wpn` links, `攻防计算` (`a.op.calc-go`), `导出图片` (`dialog.ss-studio`), and set view switching (`[data-setview]`).

## How to get to it (user POV)

- Click `配装推荐` or `配装合集` on `/index.html`, or navigate directly to `/builds/index.html` or `/builds/sets/index.html` and open any visible card.

## Driving it with verify_site.cjs & playwright-cli

Preconditions:

- `node tools/verify_site.cjs --doctor` passes; for manual visual checks, stub `likes.json` as a flat map per [`SKILL.md`](../SKILL.md#drive) and dismiss `dialog.ss-notice`.

- **Automated baseline (`builds-console`, `builds-view-detail`).** Run `node tools/verify_site.cjs --route /builds/index.html --route /builds/sets/index.html --route /builds/view/index.html`. Expect `routes 3/3` (boot, pinyin search, zero errors/overflow/broken images).
- **Facet regrouping & `清空筛选` semantics (`builds-regroup`, `builds-empty-reset`).** Run `playwright-cli -s="$RUN_ID" goto "http://127.0.0.1:$PORT/builds/index.html"`, click `[data-facet="场景"] button[data-v="地牢"]`, confirm single visible scene block, click `[data-facet-reset]`; then search `不存在的配装xyz` + `Enter` -> click `.tool-empty button.op` (`隐藏 Aegis` stays `aria-pressed="true"`), vs search `Aegis` + `Enter` -> click `.tool-empty button.op` (`隐藏 Aegis` toggles to `aria-pressed="false"`).
- **Single-shell viewer, tooltips & PNG modal (`builds-view-detail`).** Click `ul.entries li:not([hidden]) a.entry >> nth=0`, hover `a.item[data-d] >> nth=0` (confirm `.dpanel .dp-body` resolves), verify `.to-wpn` and `a.op.calc-go`, click `button.op.shot[data-shot]` (confirm `dialog.ss-studio[open]` PNG preview), and close.
- **Proof.** Run `playwright-cli -s="$RUN_ID" snapshot --filename="evidence/builds-detail.yaml"` and `playwright-cli -s="$RUN_ID" screenshot --filename="evidence/builds-detail.png"`.

## Gotchas

- `隐藏 Aegis` defaults to on, so DOM-first cards may be `[hidden]`; always target `ul.entries li:not([hidden]) a.entry`.
- `/builds/` mounts `.toolbar .tool-search` inside the facet box (not `.site-head`), with a 90 ms debounce (`Enter` flushes immediately).
- Expanded multi-build sets inside `/builds/view/index.html` use `content-visibility: auto` on `.set-one`; never take `--full-page` screenshots.
