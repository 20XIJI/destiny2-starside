# Global search & home preview

Global search lets a user search all reference pages, items, raid/dungeon aliases, and builds from the pre-rendered `.hero-search` shell on the home page across three scope modes (`名称` default, `详情`, `全部`) using Chinese text, pinyin (full or initials), English item names, or raid abbreviations, jump to the Weapons Armory for weapon queries, navigate the 39 home cards via the sticky 8-chip `.home-nav` bar, and land directly on the filtered row and section of a reference page.

## Sub-features

- `search-cn` matches page titles, synthetic `EXTRA_ENTRIES` keywords (e.g., `老九` -> `仄（Xûr）`), and item names by default (`data-mode="name"`) or expands to body text via `.hero-scope-btn[data-mode="body"|"all"]` (persisting mode in `history.state.heroMode`), ranking Compendium (`c:1`) pages first within each tier and inserting a Weapons Armory jump link (`r.jump`) for weapon hits.
- `search-pinyin-en` lazy-loads `assets/pinyin-dict.json.gz` + `assets/pinyin-match.js` (`window.starsidePy`) alongside `assets/search.json.gz` on first interaction, matching catalog item names by pinyin/English and expanding raid/dungeon abbreviations (`SEARCH_ALIASES`, e.g., `dsc` -> `深岩墓室`), while rewriting non-jump landing `?q=` links to the matched Chinese name/alias.
- `search-highlight-spec` enforces single-source active highlighting via `.hits .hit[aria-selected="true"]` (keyboard `ArrowDown`/`ArrowUp` and pointermove/scroll sync without competing CSS `:hover`), and excludes `.hits a` from `<script type="speculationrules">` prerender/prefetch.
- `search-land` navigates from a search hit (`<page>?q=<term>#<section>`) into the target reference page, pre-filling `.tool-search-wrap .tool-search` and filtering rows (waiting for `window.starsideEngine.ready` on `RecPack` pages).
- `search-empty` marks `.hero-search[data-miss]` and reports `按名称没有命中` in default `name` mode (`按详情没有命中` in `body`, `没有命中` in `all`) when a query has no matches.
- `search-clear` supports both the custom clear button (`button.tool-search-clear.hero-clear`, visible when `.hero-input-wrap.has-val`) and two-step `Escape` (1st press collapses `.hero-panel` and sets `aria-expanded="false"` while preserving input value; 2nd press clears input and empties `#hero-hits`), plus outside `pointerdown` collapse. Native search clear-X buttons are hidden globally.
- `home-nav-deck` renders the 39 `.entry` home cards (including flagship `#sec-armory` `.armory-card`), live `.hero-rota` bar, and sticky `<nav class="home-nav">` with 8 category jump chips, `.is-stuck`, scroll-spy `aria-current="true"`, and `.chip-glide.is-on`.

## How to get to it (user POV)

- Open the home page (`http://127.0.0.1:$PORT/index.html`) and focus the pre-rendered `搜索全站资料` combobox in `.hero-band`.
- Switch match scope via `.hero-scope-btn[data-mode="name"|"body"|"all"]`, then press `ArrowDown` / `Enter` or click a result in `#hero-hits`.
- Scroll or click `.home-nav a.chip` to jump across the 8 home card categories.

## Driving it with playwright-cli

Preconditions:

- Starside is healthy at `http://127.0.0.1:$PORT/index.html`.
- CloudBase API and `**/rotation/stats.json` routes are stubbed per [`SKILL.md`](../SKILL.md#drive), and any first-visit `dialog.ss-notice` modal is dismissed (`.ss-notice-ok`).

- **Verify home baseline, `speculationrules`, & sticky `.home-nav` (`home-nav-deck`, `search-highlight-spec`).** Navigate to `http://127.0.0.1:$PORT/index.html` and verify `document.querySelectorAll('main.index a.entry').length === 39`, `document.querySelectorAll('.home-nav a.chip').length === 8`, `.hero-scope-btn[data-mode="name"][aria-pressed="true"]`, `.hero-clear` is `hidden`, and `JSON.parse(document.querySelector('script[type=speculationrules]').textContent)` excludes `.hits a` in both `prerender` and `prefetch`. Scroll instantly to `#sec-mech` (`behavior: 'instant'`) and confirm `.home-nav.is-stuck`, an active `.home-nav a.chip[aria-current="true"]`, and `.home-nav .chip-glide.is-on`; scroll back to `top: 0`.
- **Chinese weapon search, single-source highlight, scope toggle, & `.hero-clear` (`search-cn`, `search-highlight-spec`, `search-clear`).** Fill `getByRole('combobox', { name: '搜索全站资料' })` with `枯萎囤积`, wait until `.hero-search .tool-count` matches `/^\d+ 条命中$/`, and assert `name` mode reports hits (e.g., `12 条命中`), `.hero-clear` becomes visible, and `a.hit[href^="exotic-weapon/index.html?q="]` precedes `a.hit[href^="weapons/index.html?q="]`. Press `ArrowDown` twice and assert `aria-activedescendant === "hero-hit-1"` with a single `a.hit[aria-selected="true"]`. Click `.hero-scope-btn[data-mode="all"]` and verify `aria-pressed="true"`, expanded count (e.g., `22 条命中`), and `history.state.heroMode === "all"`. Click `.hero-clear` and confirm input value is `""` and `.hero-panel.hidden === true`.
- **Pinyin, English, & raid alias match (`search-pinyin-en`).** Switch back to `.hero-scope-btn[data-mode="name"]`, wait for `Boolean(window.starsidePy)`, fill `dsc` and verify `#hero-hit-0 b` includes `深岩墓室`; fill `kwtj` and `Witherhoard` and verify `#hero-hit-0 b` reads `枯萎囤积` (with landing `href` rewritten to Chinese `?q=`).
- **Empty state & two-step `Escape` clear (`search-empty`, `search-clear`).** Fill `不存在的词xyz` in `name` mode and verify `.hero-search` has `data-miss` and `.hero-search .tool-count` reads `按名称没有命中`. Press `Escape` once: assert `.hero-panel.hidden === true`, `aria-expanded === "false"`, and value preserved. Press `Escape` a second time: assert input value is `""` and `#hero-hits.childElementCount === 0`.
- **Landing filter (`search-land`).** Fill `枯萎囤积` in `name` mode and click `a.hit[href^="exotic-weapon/index.html"]`. On `/exotic-weapon/index.html`, await `window.starsideEngine.ready`, then verify `location.pathname === '/exotic-weapon/index.html'`, `document.querySelector('.tool-search-wrap .tool-search').value === '枯萎囤积'`, and `document.querySelector('.tool-search-wrap .tool-count').textContent` reports the filtered ratio (e.g., `4 / 141`).
- **Proof.** Capture the filtered landing state: `playwright-cli -s="$RUN_ID" snapshot --filename="evidence/global-search-landed.yaml"` and `playwright-cli -s="$RUN_ID" screenshot --filename="evidence/global-search-landed.png"`.

## Gotchas

- `assets/search.json.gz` and `assets/pinyin-dict.json.gz` + `assets/pinyin-match.js` load only on first search interaction (`pointerdown` / `focus` / `input`), and input redraws debounce by 60 ms (`Enter` / `ArrowDown` flushes immediately). Wait for `.tool-count` to leave `索引载入中…` and for `window.starsidePy` before asserting pinyin/English/alias hits.
- On all 37 reference pages whose `.toolbar` lives inside `.site-head` (including `/exotic-weapon/index.html`), `assets/app.js` mounts `.tool-search` and `.tool-count` inside `.site-nav > .tool-search-wrap`, NOT inside `.toolbar` (`.toolbar .tool-search` returns `null`). Use `.tool-search-wrap .tool-search` and `.tool-search-wrap .tool-count`.
- Page-title matches (`top`, including build titles) rank ahead of item matches (`named`), so click by `href` selector (`a.hit[href^="exotic-weapon/index.html"]`) rather than `#hero-hit-0`.
- Initial `#hero-hits` display is capped at `40` rows behind `button.hits-more`; the `装备库` jump row (`r.jump`) is excluded from `N 条命中`.
