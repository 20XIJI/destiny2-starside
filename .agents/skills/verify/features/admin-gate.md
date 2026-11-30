# Admin console login & review gate

The Admin Console (`/admin/index.html`) authenticates editors against CloudBase Auth v2 (`POST /auth/v1/signin`), blocks non-whitelisted users with their copyable UID (`#stranger`), and unlocks the review queue (`审核`, `记录`, `编辑者`) and role-gated shop sync (`#sync-shop`) via `boot` once authorized.

## Sub-features

- `admin-login-ui` renders the starry dual-bezel login gate (`#gate` / `#login`), username/password fields (`#gate-user`, `#gate-pw`), and password visibility toggle (`#pw-toggle`).
- `admin-stranger` shows `#stranger` with `#my-uid` and `#copy-uid` when authentication succeeds (`lv: 0`) but the user is not in the `editors` whitelist.
- `admin-boot-queue` transitions from `#gate` to `#top` + `#views` when `boot` returns `lv >= 1`, showing pending badge `#n-wait` and role-gated controls (`#sync-shop` hidden unless `lv >= 2`, `[data-view="eds"]` hidden unless `lv >= 4`), and clears tokens back to `#gate` on `#out`.

## How to get to it (user POV)

- Navigate directly to `http://127.0.0.1:$PORT/admin/index.html` (for signed-in whitelisted editors `lv >= 1`, `admin/edit.js` also appends an `编辑台` `.se-desk` link inside `.site-nav` on `main[data-src]` pages).

## Driving it with playwright-cli

Preconditions:

- Starside is healthy at `http://127.0.0.1:$PORT/admin/index.html`.
- `localStorage` is clean on `http://127.0.0.1:$PORT` (`localstorage-clear` after navigating to the origin if reusing a session) so `localStorage.sa_at` does not pre-hide `#gate`.
- Intercept both CloudBase Auth (`https://*.api.tcloudbasegateway.com/auth/v1/*`) and CloudBase API (`https://*.service.tcloudbase.com/api*`) before navigating. Never hit live production auth or mutations during verification.

- **Open login gate & toggle password visibility (`admin-login-ui`).** Navigate to `/admin/index.html` and verify `!document.getElementById('login').hidden` and `document.getElementById('gate-pw').type === 'password'`. Click `#pw-toggle` and verify `type === 'text'` and `aria-pressed === 'true'`.
- **Stub login & verify unauthorized stranger screen (`admin-stranger`).** Stub `signin` with a dummy token and `api` (`boot`) with `lv: 0`:
  ```bash
  playwright-cli -s="$RUN_ID" route "https://*.api.tcloudbasegateway.com/auth/v1/signin*" --body='{"access_token":"test-at","refresh_token":"test-rt","expires_in":3600}'
  playwright-cli -s="$RUN_ID" route "https://*.service.tcloudbase.com/api*" --body='{"me":{"uid":"uid-stranger-1","name":"","lv":0}}'
  playwright-cli -s="$RUN_ID" fill "#gate-user" "stranger"
  playwright-cli -s="$RUN_ID" fill "#gate-pw" "secret"
  playwright-cli -s="$RUN_ID" click "#f-pw button[type='submit']"
  ```
  Verify `!document.getElementById('stranger').hidden` and `#my-uid` reads `uid-stranger-1`.
- **Verify authorized review queue & sign-out (`admin-boot-queue`).** Run `playwright-cli -s="$RUN_ID" unroute "https://*.service.tcloudbase.com/api*"` before registering the `lv: 4` API stub (`{"me":{"uid":"uid-admin-1","name":"测试超管","lv":4},"docs":[],"subs":[],"edits":[],"more":0}`) so route handlers do not stack, then click `#reload`. Verify `!document.getElementById('top').hidden`, `#me-name` reads `测试超管`, `!document.getElementById('sync-shop').hidden`, and `!document.querySelector('[data-view="eds"]').hidden`. Click `#out` and verify `!document.getElementById('gate').hidden`, `!document.documentElement.classList.contains('signed')`, `!document.getElementById('login').hidden`, and `!localStorage.getItem('sa_at')`.
- **Proof.** Capture the login gate or unlocked admin workspace: `playwright-cli -s="$RUN_ID" snapshot --filename="evidence/admin-gate.yaml"` and `playwright-cli -s="$RUN_ID" screenshot --filename="evidence/admin-gate.png"`.

## Gotchas

- `site/admin/index.html` adds `document.documentElement.classList.add('signed')` synchronously in `<head>` whenever `localStorage.sa_at` is truthy, hiding `#gate` before `admin.js` runs.
- Running `localstorage-clear` before the first `goto` only clears `about:blank`; on a reused session, clear storage on the target origin and reload.
