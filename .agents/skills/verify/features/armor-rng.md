# Armor 3.0 vendor stat calculator

The Armor 3.0 Calculator (`/armor-rng/index.html`, also embedded inside `/eververse/index.html#xur`) lets a user select an equipped ghost mod and observed vendor armor roll (primary stat, archetype, tertiary stat) to lock the underlying roll column, inspect the 23-column weight ruler, and evaluate priority-stat hit verdicts.

## Sub-features

- `armor-rng-lock` selects ghost mod (`[data-pick-mod]`), observed primary (`[data-pick-pri]`), archetype (`[data-pick-arch]`), and tertiary (`[data-pick-tert]`) stats to lock the roll state (`[data-ac="status"][data-state="locked"|"same"|"ambig"]`) and persist the ghost mod to `localStorage['starside:armor-rng:mod1']`.
- `armor-rng-ruler` toggles the 23-column weight ruler (`[data-ruler-toggle="1"]` -> `[data-ac="ruler-wrap"].is-open`) showing candidate columns (`[data-ruler-x].is-cand`).
- `armor-rng-verdict` selects up to 3 desired priority stats (`[data-prio-stat]`) and renders the hit verdict (`[data-ac="verdict-wrap"].is-open` + `[data-ac="verdict"][data-hit="yes"|"no"]`).

## How to get to it (user POV)

- Click the `护甲属性推算` card on the home page or navigate directly to `http://127.0.0.1:$PORT/armor-rng/index.html`.
- Click `查看 23 列权重矩阵与完整原理` (`.xur-rng-doc-link`) inside `/eververse/index.html#xur`.

## Driving it with playwright-cli

Preconditions:

- Starside is healthy at `http://127.0.0.1:$PORT/armor-rng/index.html`.
- CloudBase API and `**/rotation/stats.json` routes are stubbed and any `dialog.ss-notice` modal is dismissed.

- **Open calculator & lock roll (`armor-rng-lock`).** Navigate to `/armor-rng/index.html` and click a valid ghost mod + observation sequence:
  ```bash
  playwright-cli -s="$RUN_ID" goto "http://127.0.0.1:$PORT/armor-rng/index.html"
  playwright-cli -s="$RUN_ID" run-code "async page => {
    await page.locator('[data-pick-mod=\"1\"]').click();
    await page.locator('[data-pick-pri=\"6\"]').click();
    await page.locator('[data-pick-arch=\"4\"]').click();
    await page.locator('[data-pick-tert=\"3\"]').click();
  }"
  ```
  Run `playwright-cli -s="$RUN_ID" --raw eval "() => ({state: document.querySelector('[data-ac=\"status\"]')?.dataset.state, modSaved: localStorage.getItem('starside:armor-rng:mod1')})"`. Result is `{state: "locked", modSaved: "1"}`.
- **Open 23-column ruler & evaluate priority stats (`armor-rng-ruler`, `armor-rng-verdict`).** Toggle the ruler and select two priority stats (`1` 武器, `3` 手雷):
  ```bash
  playwright-cli -s="$RUN_ID" run-code "async page => {
    await page.locator('[data-ruler-toggle=\"1\"]').click();
    await page.locator('[data-prio-stat=\"1\"]').click();
    await page.locator('[data-prio-stat=\"3\"]').click();
  }"
  ```
  Run `playwright-cli -s="$RUN_ID" --raw eval "() => ({rulerOpen: document.querySelector('[data-ac=\"ruler-wrap\"]')?.classList.contains('is-open'), candXs: [...document.querySelectorAll('[data-ruler-x].is-cand')].map(e => Number(e.dataset.rulerX)), verdictOpen: document.querySelector('[data-ac=\"verdict-wrap\"]')?.classList.contains('is-open'), hit: document.querySelector('[data-ac=\"verdict\"]')?.dataset.hit})"`. Result is `{rulerOpen: true, candXs: [15], verdictOpen: true, hit: "yes"}`.
- **Proof.** Capture the locked calculator and expanded ruler state: `playwright-cli -s="$RUN_ID" snapshot --filename="evidence/armor-rng.yaml"` and `playwright-cli -s="$RUN_ID" screenshot --filename="evidence/armor-rng.png"`.

## Gotchas

- Ambiguous (`data-state="ambig"`) or matching-mod (`data-state="same"`) observations open the secondary verification row (`[data-ac="verify"].is-open` with `[data-pick-arch2]`), whereas unambiguous observations lock directly (`verifyOpen === false`). Closing `[data-ac="verify"]` or `[data-ac="verdict-wrap"]` removes `.is-open` and sets `inert = true` without wiping old inner DOM or `data-hit` — always assert `.classList.contains('is-open')` alongside `data-hit` or `[data-pick-arch2]`.
- Ghost mod selection persists in `localStorage['starside:armor-rng:mod1']`; clearing `localStorage` restores the pre-populated default example (`mod1=11` 高能者, `pri1=1`, `arch1=5` 枪手, `tert1=4` 超能, immediately `state="locked"`), not a blank form.
