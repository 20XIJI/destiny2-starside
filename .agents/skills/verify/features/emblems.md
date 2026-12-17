# Emblems catalog

The Emblems Catalog (`/emblems/index.html`) lets a user browse bilingual Destiny 2 emblems across official categories, free redeem codes, and special offers, filter by hue swatch and pinyin search with URL sync, copy names or redeem codes with one click, and inspect emblems in `#em-dlg` with an in-game nameplate preview toggle.

## Sub-features

- `emblems-boot-batch` loads the catalog and renders `#em-grid .em-card` incrementally on scroll.
- `emblems-filter-url` filters by category (`.em-cat-btn[data-cat]`, surfacing `#em-cp-all-codes` on `免费兑换码`), hue swatch (`.em-hue[data-hue]`), and search (`#em-search`, `Enter` focus, pinyin), syncing `?q=`, `?cat=`, `?hue=` into the URL and resetting via `#em-bar-reset`.
- `emblems-copy-modal` copies `.em-zh`, `.em-en`, or `.em-code` without opening the modal, and opens `<dialog id="em-dlg">` on `.em-banner` click with `#em-dlg-sim` nameplate preview and arrow-key navigation.

## How to get to it (user POV)

- Click `名片图鉴` in `#sec-workshop` on `/index.html`, or navigate directly to `/emblems/index.html`.

## Driving it with verify_site.cjs & playwright-cli

Preconditions:

- `node tools/verify_site.cjs --doctor` passes; for manual visual checks, isolated server and `playwright-cli -s="$RUN_ID"` are running at `1440×900` with `dialog.ss-notice` dismissed.

- **Automated baseline (`emblems-boot-batch`, `emblems-filter-url`, `emblems-copy-modal`).** Run `node tools/verify_site.cjs --route /emblems/index.html`. Expect `routes 1/1` (boot, pinyin search, category filter clicks, `#em-dlg` drag-out guard, zero errors/overflow/broken images).
- **Free codes, URL sync & nameplate preview (`emblems-filter-url`, `emblems-copy-modal`).** Run `playwright-cli -s="$RUN_ID" goto "http://127.0.0.1:$PORT/emblems/index.html"`, click `.em-cat-btn[data-cat="-2"]` (confirm `#em-cp-all-codes` visible and `?cat=free` in URL), click `#em-bar-reset`, click `.em-card .em-banner >> nth=0` (confirm `dialog#em-dlg[open]`), click `#em-dlg-sim` (confirm `#em-dlg-stage.is-sim`), and close via `#em-dlg-close`.
- **Proof.** Run `playwright-cli -s="$RUN_ID" snapshot --filename="evidence/emblems.yaml"` and `playwright-cli -s="$RUN_ID" screenshot --filename="evidence/emblems.png"`.

## Gotchas

- `.em-card` uses `content-visibility: auto`; never take `--full-page` screenshots.
- Only the first batch of cards mounts before scrolling; read catalog totals from `#em-count` or `.em-cat-btn[data-cat="-1"]`, not `#em-grid .em-card` count.
- Clicking `.em-zh`, `.em-en`, or `.em-code` copies text instead of opening `#em-dlg`; click `.em-banner` to open the modal.
