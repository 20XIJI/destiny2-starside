# Site notices & Raid/Dungeon guides

First-time visitors see a site-wide notice modal (`dialog.ss-notice`) after page load that persists dismissal across reloads, links to the notice archive (`/notices/index.html`) and changelog (`/changelog/index.html`), while `/raid-guides/index.html` lists all Raid and Dungeon guide pages.

## Sub-features

- `notice-modal` opens `dialog.ss-notice` automatically in a fresh session on every page except `/notices/`, `/admin/`, and `404.html`, resists accidental drag-out closes, and persists dismissal when closed via `.ss-notice-ok`, `.ss-notice-x`, `Esc`, modal links, or an outside backdrop click.
- `notice-persist` keeps the modal closed on reload after acknowledgment and auto-acknowledges when visiting `/notices/index.html` directly.
- `raid-guides-index` renders `/raid-guides/index.html` with `突袭` and `地牢` guide cards linking to each raid/dungeon subpage.

## How to get to it (user POV)

- Visit `/index.html` in a fresh browser session to trigger the site notice modal.
- Open `/notices/index.html` from `站内公告` or the modal footer, and `/raid-guides/index.html` from the `Raid & 地牢` home card.

## Driving it with verify_site.cjs & playwright-cli

Preconditions:

- `node tools/verify_site.cjs --doctor` passes; for manual notice checks, clear `localStorage` and `sessionStorage`.

- **Automated baseline (`notice-modal`, `raid-guides-index`).** Run `node tools/verify_site.cjs --route /index.html --route /notices/index.html --route /raid-guides/index.html`. Expect `routes 3/3` and `probes 1/1` (`notice-modal` open, drag-out guard, backdrop dismiss, `localStorage.sn` persistence).
- **Archive auto-ack & reload persistence (`notice-persist`).** In a clean `playwright-cli -s="$RUN_ID"` session, run `playwright-cli -s="$RUN_ID" goto "http://127.0.0.1:$PORT/notices/index.html"`, verify `dialog.ss-notice` stays closed while `localStorage.getItem('sn')` populates, then navigate to `/index.html` and confirm the modal does not open.
- **Proof.** Run `playwright-cli -s="$RUN_ID" snapshot --filename="evidence/notices-and-raids.yaml"` and `playwright-cli -s="$RUN_ID" screenshot --filename="evidence/notices-and-raids.png"`.

## Gotchas

- The notice modal mounts asynchronously after `window` `load`; wait for `dialog.ss-notice[open]` rather than evaluating synchronously on `goto`.
- The notice loader only runs in the top-level window (never inside embedded iframes), and `/admin/index.html` and `/404.html` omit it.
- `/raid-guides/index.html` has no `.toolbar` search bar by design.
