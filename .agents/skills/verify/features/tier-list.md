# Tier list generator

The Tier List Generator (`/tier/index.html`) lets a user browse Destiny 2 icon categories with pinyin search, switch tier presets (`S–F`, `T0–T3`, `从夯到拉`), customize board rows and style, place or pointer-drag tiles between the bench and tier rows, export a 2× PNG via `dialog.ss-studio`, and reset via `dialog.ss-dlg`.

## Sub-features

- `tier-pool-presets` switches tier presets, customizes row labels/order/colors, and toggles board appearance attributes.
- `tier-drag-filter` filters library tiles by category, pinyin search, and season-artifact dropdown, adds tiles to `[data-r="bench"]` on click, moves tiles into `.tier-row .tier-drop` via pointer drag, and supports custom image uploads.
- `tier-export-reset` exports a 2× PNG preview in `dialog.ss-studio`, guards dirty navigation, and prompts `dialog.ss-dlg` (`完全重置`) on reset.

## How to get to it (user POV)

- Click `从夯到拉 生成器` in `#sec-workshop` on `/index.html`, or navigate directly to `/tier/index.html`.

## Driving it with verify_site.cjs & playwright-cli

Preconditions:

- `node tools/verify_site.cjs --doctor` passes; for manual visual checks, isolated server and `playwright-cli -s="$RUN_ID"` are running at `1440×900` with `dialog.ss-notice` dismissed.

- **Automated baseline (`tier-pool-presets`, `tier-drag-filter`).** Run `node tools/verify_site.cjs --route /tier/index.html`. Expect `routes 1/1` (boot, pinyin search, category pill filtering, zero errors/overflow/broken images).
- **Preset switch, pointer drag, PNG export & clean reset (`tier-pool-presets`, `tier-drag-filter`, `tier-export-reset`).** Run `playwright-cli -s="$RUN_ID" goto "http://127.0.0.1:$PORT/tier/index.html"`, click `.tier-bar .t-seg button:has-text("从夯到拉")`, click `[data-r="grid"] .tile >> nth=0`, drag the bench tile into `.tier-row:first-of-type .tier-drop` with stepped mouse moves in `run-code`, click `导出图片` (confirm `dialog.ss-studio[open] .ss-studio-stage img[src^="blob:"]` has `naturalWidth > 0`), close the studio, then reset via `重置` -> `完全重置`.
- **Proof.** Run `playwright-cli -s="$RUN_ID" snapshot --filename="evidence/tier.yaml"` and `playwright-cli -s="$RUN_ID" screenshot --filename="evidence/tier.png"`.

## Gotchas

- Drag-and-drop uses pointer events (requiring >= 4 px movement), not HTML5 `draggable`; drive drags with real stepped mouse coordinates in `run-code`.
- Any edit activates the dirty-leave guard; reset via `重置` -> `完全重置` before navigating away in the same session.
- Destructive confirmations open `<dialog class="ss-dlg">`, not `window.confirm`.
