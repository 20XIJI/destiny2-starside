# Site notices & Raid/Dungeon guides

First-time visitors on `/index.html` see a non-blocking bottom-right notice popup (`aside.ss-notice`) after page load that persists dismissal across reloads and links to the notice archive (`/notices/index.html`) and changelog (`/changelog/index.html`), while subpages omit the notice loader. `/raid-guides/index.html` lists all Raid and Dungeon guide pages.

## Sub-features

- `notice-modal` opens `aside.ss-notice` docked at the bottom-right corner in a fresh session on `/index.html` only (never on subpages), does not block homepage interaction, and persists dismissal when closed via `.ss-notice-ok`, `.ss-notice-x`, or links inside the notice.
- `notice-persist` keeps the corner popup closed on reload after acknowledgment.
- `raid-guides-index` renders `/raid-guides/index.html` with `突袭` and `地牢` guide cards linking to each raid/dungeon subpage.

## How to get to it (user POV)

- Visit `/index.html` in a fresh browser session to see the bottom-right site notice popup.
- Open `/notices/index.html` from `站内公告` or the popup footer, and `/raid-guides/index.html` from the `Raid & 地牢` home card.

## Driving it with verify_site.cjs & playwright-cli

Preconditions:

- `node tools/verify_site.cjs --doctor` passes; for manual notice checks, clear `localStorage` and `sessionStorage`.

- **Automated baseline (`notice-modal`, `raid-guides-index`).** Run `node tools/verify_site.cjs --route /index.html --route /notices/index.html --route /raid-guides/index.html`. Expect `routes 3/3` and `probes 1/1` (`notice-modal` subpage omission, bottom-right geometry, non-blocking homepage focus, `.ss-notice-ok` dismiss, `localStorage.sn` reload persistence).
- **Proof.** Run `playwright-cli -s="$RUN_ID" snapshot --filename="evidence/notices-and-raids.yaml"` and `playwright-cli -s="$RUN_ID" screenshot --filename="evidence/notices-and-raids.png"`.

## Gotchas

- The notice popup mounts asynchronously after `window` `load`; wait for `aside.ss-notice` rather than evaluating synchronously on `goto`.
- The notice loader only runs on `/index.html` in the top-level window (never on subpages or embedded iframes).
- `/raid-guides/index.html` has no `.toolbar` search bar by design.
