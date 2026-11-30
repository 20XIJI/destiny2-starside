# Global search & home preview

Global search lets a user search all reference pages, items, and builds from the pre-rendered `.hero-search` shell on the home page across three scope modes (`名称` default, `详情`, `全部`) using Chinese text, pinyin (full or initials), or English item names, jump to the Weapons Armory for weapon queries, and land directly on the filtered row and section of a reference page.

## Sub-features

- `search-cn` matches page titles and item names by default (`data-mode="name"`) or expands to body text via `.hero-scope-btn[data-mode="body"|"all"]`, ranking Compendium (`c:1`) pages first within each tier and inserting a Weapons Armory jump link (`r.jump`) for weapon hits.
- `search-pinyin-en` lazy-loads `assets/pinyin-dict.json.gz` + `assets/pinyin-match.js` (`window.starsidePy`, falling back to `assets/pinyin.js` under `file://`) alongside `assets/search.json.gz` (`assets/search.js` fallback) on first interaction and matches catalog item names by pinyin initials/full spelling or English name without exposing English text in the page body.
- `search-land` navigates from a search hit (`<page>?q=<term>#<section>`) into the target reference page, pre-filling its toolbar search box and filtering rows (waiting for `window.starsideEngine.ready` on `RecPack` pages).
- `search-empty` marks `.hero-search[data-miss]` and reports `按名称没有命中` in default `name` mode (`按详情没有命中` in `body`, `没有命中` in `all`) when a query has no matches.
- `search-clear` uses two-step `Escape` (1st press collapses `.hero-panel` and sets `aria-expanded="false"` while preserving input value; 2nd press clears input and empties `#hero-hits`). Native search clear-X buttons are hidden globally.

## How to get to it (user POV)

- Open the home page (`http://127.0.0.1:$PORT/index.html`) and focus the pre-rendered `搜索全站资料` combobox in `.hero-band`.
- Switch match scope via `.hero-scope-btn[data-mode="name"|"body"|"all"]`, then press `ArrowDown` / `Enter` or click a result in `#hero-hits`.

## Driving it with playwright-cli

Preconditions:

- Starside is healthy at `http://127.0.0.1:$PORT/index.html`.
- CloudBase API requests are stubbed with `playwright-cli -s="$RUN_ID" route "https://*.service.tcloudbase.com/api*" --body='{"today":12,"total":3456}'`.
- Any first-visit `dialog.ss-notice` modal is dismissed (`.ss-notice-ok`).

- **Open home page.** Navigate to `http://127.0.0.1:$PORT/index.html`. The page title is `Starside · Destiny 2 中文资料台`, `.hero-search .tool-search` (`搜索全站资料`) is rendered on first paint, and `.hero-scope-btn[data-mode="name"]` has `aria-pressed="true"`.
- **Chinese weapon search & scope toggle (`search-cn`).** Fill `getByRole('combobox', { name: '搜索全站资料' })` with `枯萎囤积`, wait until `.hero-search .tool-count` matches `/^\d+ 条命中$/`, and assert `name` mode reports hits (e.g., `12 条命中`) with `a.hit[href^="exotic-weapon/index.html?q="]` (`异域武器详解 · 动能武器`) preceding the `装备库` jump link (`a.hit[href^="weapons/index.html?q="]`). Click `.hero-scope-btn[data-mode="all"]` and verify `aria-pressed="true"` and the hit count expands (e.g., `22 条命中`).
- **Pinyin and English match (`search-pinyin-en`).** Switch back to `.hero-scope-btn[data-mode="name"]`, fill `kwtj`, wait for `Boolean(window.starsidePy)`, and assert `#hero-hit-0 b` reads `枯萎囤积`. Replace with `Witherhoard` and assert `#hero-hit-0 b` reads `枯萎囤积`.
- **Empty state (`search-empty`).** Fill `不存在的词xyz` in default `name` mode and run `playwright-cli -s="$RUN_ID" --raw eval "() => document.querySelector('.hero-search').hasAttribute('data-miss') + ':' + document.querySelector('.hero-search .tool-count').textContent"`. Result is `true:按名称没有命中`.
- **Two-step Escape clear (`search-clear`).** Press `Escape` once: assert `document.querySelector('.hero-panel').hidden === true`, `aria-expanded === "false"`, and input value is still `不存在的词xyz`. Press `Escape` a second time: assert input value is `""` and `document.getElementById('hero-hits').childElementCount === 0`.
- **Landing filter (`search-land`).** Fill `枯萎囤积` in `name` mode and click `a.hit[href^="exotic-weapon/index.html"]` (do not assume `#hero-hit-0`, because matching build pages rank ahead of item hits). On `/exotic-weapon/index.html`, wait for `window.starsideEngine.ready`, then verify `location.pathname === '/exotic-weapon/index.html'`, `.toolbar .tool-search.value === '枯萎囤积'`, and `.toolbar .tool-count` reports the filtered ratio (e.g., `4 / 141`).
- **Proof.** Capture the filtered landing state: `playwright-cli -s="$RUN_ID" snapshot --filename="evidence/global-search-landed.yaml"` and `playwright-cli -s="$RUN_ID" screenshot --filename="evidence/global-search-landed.png"`.

## Gotchas

- `assets/search.json.gz` and `assets/pinyin-dict.json.gz` + `assets/pinyin-match.js` (with `search.js` / `pinyin.js` fallback under `file://`) load only on first search interaction (`pointerdown` / `focus` / `input`) — there is no `requestIdleCallback` preload. Wait for `.tool-count` to leave `索引载入中…` and for `window.starsidePy` before asserting pinyin/English hits.
- Page-title matches (`top`, including build titles like `枯萎囤积` DPS builds) rank ahead of item matches (`named`), so click by `href` selector (`a.hit[href^="exotic-weapon/index.html"]`) rather than `#hero-hit-0`.
- Initial `#hero-hits` display is capped at `40` rows behind `button.hits-more`; the `装备库` jump row (`r.jump`) is excluded from `N 条命中`.
