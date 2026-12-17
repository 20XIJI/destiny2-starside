# Poster generator

The Poster / Notice Image Generator (`/poster/index.html`) lets a user edit Markdown into a styled card across 3 layout variants (`卡片`, `简报`, `海报`), 8 accents, 3 widths (`640`/`760`/`920`), and 3 templates with auto-coloring, persists drafts automatically across reloads, prompts before template overwrite, and exports a 2× PNG via `dialog.ss-studio`.

## Sub-features

- `poster-boot-draft` restores the saved draft from IndexedDB before unlocking `#poster-workspace`, autosaves edits after a short debounce, and guards unsaved navigation during the debounce window.
- `poster-layout-editor` switches layout variant, accent, width, templates (with `dialog.ss-dlg` overwrite confirmation when edited), and auto-coloring while updating `article.ps-card` and `#ps-dim` live.
- `poster-export` opens `dialog.ss-studio` via `#ps-export` with background toggles and renders a 2× PNG `blob:` preview matching `#ps-dim`.

## How to get to it (user POV)

- Click `公告图生成器` in `#sec-workshop` on `/index.html`, or navigate directly to `/poster/index.html`.

## Driving it with verify_site.cjs & playwright-cli

Preconditions:

- `node tools/verify_site.cjs --doctor` passes; always serve `/poster/index.html` over HTTP so stylesheet/font inlining for PNG export works.

- **Automated baseline & draft-persistence probe (`poster-boot-draft`, `poster-layout-editor`, `poster-export`).** Run `node tools/verify_site.cjs --route /poster/index.html --probe poster-draft`. Expect `routes 1/1` and `probes 1/1` (workspace unlock, variant/width switch, draft persistence across reload, 2× PNG `naturalWidth === 1952`).
- **Visual card & template overwrite check (`poster-layout-editor`).** Run `playwright-cli -s="$RUN_ID" goto "http://127.0.0.1:$PORT/poster/index.html"`, wait for `#poster-workspace` `inert === false`, click `#ps-tpl button[data-tpl="clan"]` after editing `#ps-md`, and verify `dialog.ss-dlg[open]` asks before overwriting.
- **Proof.** Run `playwright-cli -s="$RUN_ID" snapshot --filename="evidence/poster.yaml"` and `playwright-cli -s="$RUN_ID" screenshot --filename="evidence/poster.png"`.

## Gotchas

- `#poster-workspace` starts `inert` while restoring the IndexedDB draft; always wait for `inert === false` before interacting.
- Draft autosave debounces by 500 ms; wait > 600 ms after editing before reloading so the latest revision flushes.
- Drafts persist in IndexedDB rather than `localStorage`; clear IndexedDB to restore the default template.
