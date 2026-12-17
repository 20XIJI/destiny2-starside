# Weapon damage & DR calculator

The Calculator (`/calc/index.html`) lets a user switch between Weapon Damage (`?m=wd`) and Damage Resistance (`?m=dr`) modes, combine buffs, debuffs, armor mods, and mutually exclusive seasonal artifact perks, inspect source detail dialogs, import builds via `?from=s29/<slug>`, share configurations via `?m=&s=`, and export 2× PNG summary cards.

## Sub-features

- `calc-modes` switches between Weapon Damage (`?m=wd`) and Damage Resistance (`?m=dr`) via `.calc-mode button.toggle[data-mode]`.
- `calc-wd-controls` computes per-target damage across target tiers (`[data-promote]`), shield match, stat sliders/presets, multiplicative bucket filters, `Enter`-focused pinyin search (`#calc-search`), and `#calc-dialog` detail modals.
- `calc-dr-controls` computes total DR and EHP under power delta (`[data-pressure]`), elemental threat (`[data-threat]`), and Twisted (`[data-dr-opt="twisted"]`) modifiers.
- `calc-artifact-mutex` locks competing seasonal artifacts when any perk from one artifact is active.
- `calc-build-import` imports solo or set-member builds (`?from=s29/<slug>[&mi=<i>]`) with a single-weapon toggle (`[data-imp-gun]`).
- `calc-share-export` round-trips selections via `?m=&s=` (flagging corrupt tokens in `#calc-error`) and exports a PNG preview via `dialog.ss-studio`.

## How to get to it (user POV)

- Click `武器增伤计算器` or `伤害抗性计算器` on `/index.html`, click `攻防计算` (`a.op.calc-go`) on any build detail page, or navigate directly to `/calc/index.html`.

## Driving it with verify_site.cjs & playwright-cli

Preconditions:

- `node tools/verify_site.cjs --doctor` passes; for manual visual checks, isolated server and `playwright-cli -s="$RUN_ID"` are running at `1440×900` with `dialog.ss-notice` dismissed.

- **Automated baseline & flow probe (`calc-build-import`, `calc-share-export`).** Run `node tools/verify_site.cjs --route /calc/index.html --probe calc-flow`. Expect `routes 1/1` and `probes 1/1` (boot, pinyin search, `#calc-dialog` drag-out guard, build import banner, share URL round-trip, PNG export preview).
- **Single-artifact mutual exclusion (`calc-artifact-mutex`).** Run `playwright-cli -s="$RUN_ID" goto "http://127.0.0.1:$PORT/calc/index.html?m=wd"`, click `[data-cat="artifact"]`, activate `.calc-card[data-id="singularity-blade"]`, and confirm a competing artifact card gains `.is-locked`.
- **DR environment modifiers & invalid share guard (`calc-dr-controls`, `calc-share-export`).** Click `.calc-mode button[data-mode="dr"]`, activate `.calc-card[data-id="woven-mail"]`, toggle `[data-pressure="gm"]` and `[data-threat="t50"]`, confirm `.calc-eff-strip` appears; then navigate to `/calc/index.html?m=wd&s=invalid!!!` and confirm `#calc-error` becomes visible.
- **Proof.** Run `playwright-cli -s="$RUN_ID" snapshot --filename="evidence/calc.yaml"` and `playwright-cli -s="$RUN_ID" screenshot --filename="evidence/calc.png"`.

## Gotchas

- Search focus shortcut is `Enter` (outside inputs), not `/`.
- Top-level mode tabs use `.calc-mode button.toggle[data-mode="wd"|"dr"]`, while `[data-mode-btn]` targets per-source sub-modes inside cards.
- Export (`[data-side-act="shot"]`) opens `dialog.ss-studio[open]` with a `blob:` PNG preview rather than triggering an immediate file download.
