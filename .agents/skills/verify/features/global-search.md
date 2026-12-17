# Global search & home preview

Global search lets a user search all reference pages, items, raid/dungeon aliases, and builds from the home page across three scope modes (`名称`, `详情`, `全部`) using Chinese, pinyin, English item names, or raid abbreviations, jump directly to the Weapons Armory or a filtered reference page, and navigate home categories via the sticky `.home-nav` bar.

## Sub-features

- `search-cn` matches page titles, item names, and (in `详情`/`全部` modes) body prose, inserting a Weapons Armory jump row for weapon queries.
- `search-pinyin-en` matches catalog items by pinyin or English and expands raid/dungeon abbreviations (such as `dsc` to `深岩墓室`).
- `search-highlight-spec` keeps a single active highlight across keyboard and pointer movement and prevents search result links from triggering speculative prerendering.
- `search-land` opens a search hit on its target reference page with the page search box pre-filled and filtered.
- `search-empty` shows a scope-specific empty message when a query has no matches.
- `search-clear` clears via `.hero-clear` or two-step `Escape` (first press closes the panel; second press clears the input).
- `home-nav-deck` renders the home card grid, rotation strip, and sticky category jump bar with scroll-spy highlight.

## How to get to it (user POV)

- Open `/index.html`, focus the `搜索全站资料` combobox, switch scope via `.hero-scope-btn[data-mode="name"|"body"|"all"]`, and choose a hit in `#hero-hits`.
- Click or scroll past `.home-nav a.chip` to jump between home categories.

## Driving it with verify_site.cjs & playwright-cli

Preconditions:

- `node tools/verify_site.cjs --doctor` passes; for manual visual checks, isolated server and `playwright-cli -s="$RUN_ID"` are running at `1440×900` with `dialog.ss-notice` dismissed.

- **Automated baseline (`search-pinyin-en`, `search-highlight-spec`).** Run `node tools/verify_site.cjs --route /index.html`. Expect `routes 1/1` and `probes 1/1` (`notice-modal`, pinyin search `kwtj`, single-source `aria-selected`, zero overflow/errors).
- **Scope modes, empty state & two-step `Escape` (`search-cn`, `search-empty`, `search-clear`).** Run `playwright-cli -s="$RUN_ID" goto "http://127.0.0.1:$PORT/index.html"`, fill `搜索全站资料` with `枯萎囤积`, click `.hero-scope-btn[data-mode="all"]` (hit count expands), click `.hero-clear` (panel hides), then fill `不存在的词xyz` (`.hero-search[data-miss]` and `按名称没有命中`) and press `Escape` twice (first collapses panel, second clears input).
- **Landing filter (`search-land`).** Fill `枯萎囤积` in `名称` mode and click `a.hit[href^="exotic-weapon/index.html"]`; confirm `/exotic-weapon/index.html` pre-fills `.tool-search-wrap .tool-search` and narrows `.tool-search-wrap .tool-count`.
- **Proof.** Run `playwright-cli -s="$RUN_ID" snapshot --filename="evidence/global-search-landed.yaml"` and `playwright-cli -s="$RUN_ID" screenshot --filename="evidence/global-search-landed.png"`.

## Gotchas

- Search index and pinyin data load lazily on first interaction; wait for `.tool-count` to finish loading before asserting pinyin or alias hits.
- On reference pages whose toolbar lives in `.site-head`, target `.tool-search-wrap .tool-search` rather than `.toolbar .tool-search`.
- Page-title matches rank ahead of item matches, so select landing hits by `href` prefix rather than assuming index `0`.
