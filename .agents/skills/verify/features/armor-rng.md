# Armor 3.0 vendor stat calculator

The Armor 3.0 Calculator (`/armor-rng/index.html`, also embedded inside `/eververse/index.html#xur`) lets a user select an equipped ghost mod and observed vendor armor roll (primary stat, archetype, tertiary stat) to lock the underlying roll column, inspect the 23-column weight ruler, and check priority-stat hit verdicts.

## Sub-features

- `armor-rng-lock` locks roll state (`locked`, `same`, or `ambig`) from ghost mod and observed roll selections and persists the ghost mod across reloads.
- `armor-rng-ruler` toggles the 23-column weight ruler highlighting candidate columns.
- `armor-rng-verdict` evaluates up to 3 selected priority stats (`[data-prio-stat]`) and shows a hit or miss verdict.

## How to get to it (user POV)

- Click `护甲属性推算` on `/index.html`, click `查看 23 列权重矩阵与完整原理` inside `/eververse/index.html#xur`, or navigate directly to `/armor-rng/index.html`.

## Driving it with verify_site.cjs & playwright-cli

Preconditions:

- `node tools/verify_site.cjs --doctor` passes; for manual visual checks, isolated server and `playwright-cli -s="$RUN_ID"` are running at `1440×900` with `dialog.ss-notice` dismissed.

- **Automated baseline.** Run `node tools/verify_site.cjs --route /armor-rng/index.html`. Expect `routes 1/1`.
- **Lock roll, expand ruler & check verdict (`armor-rng-lock`, `armor-rng-ruler`, `armor-rng-verdict`).** Run:
  ```bash
  playwright-cli -s="$RUN_ID" goto "http://127.0.0.1:$PORT/armor-rng/index.html"
  playwright-cli -s="$RUN_ID" run-code "async page => {
    await page.locator('[data-pick-mod=\"1\"]').click();
    await page.locator('[data-pick-pri=\"6\"]').click();
    await page.locator('[data-pick-arch=\"4\"]').click();
    await page.locator('[data-pick-tert=\"3\"]').click();
    await page.locator('[data-ruler-toggle=\"1\"]').click();
    await page.locator('[data-prio-stat=\"1\"]').click();
    await page.locator('[data-prio-stat=\"3\"]').click();
  }"
  playwright-cli -s="$RUN_ID" --raw eval "() => ({state: document.querySelector('[data-ac=\"status\"]')?.dataset.state, rulerOpen: document.querySelector('[data-ac=\"ruler-wrap\"]')?.classList.contains('is-open'), verdictOpen: document.querySelector('[data-ac=\"verdict-wrap\"]')?.classList.contains('is-open'), hit: document.querySelector('[data-ac=\"verdict\"]')?.dataset.hit})"
  ```
  Expect `state: "locked"`, `rulerOpen: true`, `verdictOpen: true`, and `hit: "yes"`.
- **Proof.** Run `playwright-cli -s="$RUN_ID" snapshot --filename="evidence/armor-rng.yaml"` and `playwright-cli -s="$RUN_ID" screenshot --filename="evidence/armor-rng.png"`.

## Gotchas

- Closing `[data-ac="verify"]` or `[data-ac="verdict-wrap"]` removes `.is-open` without wiping old inner DOM or `data-hit`; always assert `.classList.contains('is-open')` alongside `data-hit`.
- Clearing `localStorage` restores a pre-populated locked default example rather than a blank form.
