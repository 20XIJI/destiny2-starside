# Site notices & Raid/Dungeon guides

Homepage visitors see the inline `#recent-updates` 3-card shelf (`近期上新`) directly below the `军械库` flagship card (`#sec-armory`), with collapsible persistence keyed by `data-nid` in `localStorage.sn` and automatic `新` badges on featured directory cards. `/notices/index.html` presents the two-column issue directory and visual showcase feed (`重要公告` / `功能上新`), linking to `/changelog/index.html` for granular changes. `/raid-guides/index.html` lists all Raid and Dungeon guide pages.

## Sub-features

- `notice-modal` (shelf probe) verifies legacy `assets/notice.js` / `notice-data.js` are absent, `#recent-updates` renders below `#sec-armory` with zero overlap and zero `通知` copy, and `.shelf-fold` persists folded state across reloads via `localStorage.sn`.
- `notices-page` renders `/notices/index.html` with sticky `.nt-rail` issue index, visual feature previews, and `本期详细改动 →` links into `/changelog/index.html`.
- `raid-guides-index` renders `/raid-guides/index.html` with `突袭` and `地牢` guide cards linking to each raid/dungeon subpage.

## How to get to it (user POV)

- Visit `/index.html` to see the `#recent-updates` shelf below `军械库`, click `收起`/`展开` to toggle it.
- Open `/notices/index.html` from `全部公告 →` or `站内公告`, `/changelog/index.html` from `更新日志`, and `/raid-guides/index.html` from the `Raid & 地牢` home card.

## Driving it with verify_site.cjs & playwright-cli

Preconditions:

- `node tools/verify_site.cjs --doctor` passes; for manual shelf checks, clear `localStorage` and `sessionStorage`.

- **Automated baseline (`notice-modal`, `raid-guides-index`).** Run `node tools/verify_site.cjs --route /index.html --route /notices/index.html --route /changelog/index.html --route /raid-guides/index.html`. Expect `routes 4/4` and `probes 1/1`.
- **Proof.** Run `playwright-cli -s="$RUN_ID" snapshot --filename="evidence/notices-and-raids.yaml"` and `playwright-cli -s="$RUN_ID" screenshot --filename="evidence/notices-and-raids.png"`.

## Gotchas

- `notices.md` rejects the word `通知` at build time (`editorial.check_notices()`).
- `#recent-updates` previews and `/notices/` thumbnails are both filled by `tools/build-home.py` after `convert-doc.py`, `build-tier.py`, and `build-emblems.py`.
- `/raid-guides/index.html` has no `.toolbar` search bar by design.
