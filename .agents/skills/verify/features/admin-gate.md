# Admin console & in-page WYSIWYG Edit Studio

The Admin Console (`/admin/index.html`) authenticates editors against CloudBase Auth v2 (`POST /auth/v1/signin`), blocks non-whitelisted users with their copyable UID (`#stranger`), unlocks the review list (`#views`) and split inbox (`#ib`: `#queue` + `#detail` with `#stage` / `#pane`) with `bdiscard`, `nextCursor` pagination, structural diffs (`insert_after`/`delete`/`reorder`), and role-gated controls (`#sync-shop`, `[data-view="eds"]`); for signed-in editors (`lv >= 1`), `shell.EDIT` also loads the in-page **WYSIWYG Edit Studio** (`admin/edit.js` lazy-loading `admin/edit-studio.js` + `admin/edit.css` + `admin/dialect.js` + `admin/shared.js`) on any `main[data-src]` page.

## Sub-features

- `admin-login-ui` renders the starry dual-bezel login gate (`#gate` / `#login`), username/password fields (`#gate-user`, `#gate-pw`), and password visibility toggle (`#pw-toggle`).
- `admin-stranger` shows `#stranger` with `#my-uid` and `#copy-uid` when authentication succeeds (`lv: 0`) but the user is not in the `editors` whitelist.
- `admin-boot-queue` transitions from `#gate` to `#top` + `#views` (switching to `#ib` when an item is opened via `?b=` / `?p=` or row click) when `boot` returns `lv >= 1`, showing pending badge `#n-wait`, role-gated controls (`#sync-shop` hidden unless `lv >= 2`, `[data-view="eds"]` hidden unless `lv >= 4`), and clearing tokens back to `#gate` on `#out`.
- `admin-inbox-workflows` renders build & page detail inside `#ib` (`#queue`, `#detail`, `#stage-head`, `#stage` iframe for builds, `#pane` diffs for docs/history, `#stage-foot`), supports `bdiscard` (`放弃未上线修改` on dirty `live` builds), `nextCursor` pagination (`boot` `{cursor}` on non-`wait` tabs and `edits` `{closed:1, cursor}` on `记录` `加载更多`), and structural diff views for `insert_after` (`.x-op.add`, `.x-row-add`), `delete` (`.x-op.del`, `.x-row-del`), and `reorder` (`.x-op.ro`, `.x-rank` with `.rk-tag` `↑`/`↓`/`新增入榜`/`移出清单`).
- `admin-studio-entry` runs `admin/edit.js` on `main[data-src]` pages when `localStorage.sa_at` is set, calls `POST {a:"me"}`, injects `admin/edit.css`, `button.se-chip` (`编辑`), and `a.se-desk` (`编辑台` -> `admin/index.html`) into `.site-nav`, and on `.se-chip` click lazy-loads `admin/dialect.js`, `builds/source.js`, `admin/shared.js`, and `admin/edit-studio.js` (mounting `.se-studio-bar`, `<aside class="se-drawer">`, and `.se-cell` highlights).
- `admin-studio-rich-icons` edits cells/prose via `.se-wysiwyg[contenteditable="true"]` (or `.se-src-ta`), token palette (`.se-pal-tab[data-pg]`, `.se-tok-chip[data-tok-btn]`), `[data-cmd]` toolbar (`bold`/`strike`/`link`/`icon`/`uncolor`/`autofix`), gear icon picker (`.se-ico-pop` from `weapons/index.json.gz` via `[data-cmd="icon"]` or clicking `.se-img-chip.se-img-gear[data-ico-hash]`), while locking page-private icons as `.se-img-chip.se-img-locked[data-img-lock="1"]`.
- `admin-studio-struct-submit` supports table row insert/duplicate/delete (`.se-add-slot` `+ 在表尾新增一行`, `[data-sact="ins-row"|"dup-row"|"del-row"]`, prose `ins-blk`/`del-blk`), key/card reorder (`.se-sect-btn` -> `#se-ro-list` / `.se-ro-item[draggable="true"]`), persistent local draft basket (`localStorage['sa_studio_drafts_v1']`, `[data-dtab="basket"]`), batched submission via `POST {a:"chg_batch", items:[...]}` (processed per item through backend `chg`), and proposal withdrawal via `POST {a:"edrop", id}` (`[data-withdraw-id]` / `#se-srv-withdraw` / `#se-ro-withdraw`).

## How to get to it (user POV)

- Navigate directly to `http://127.0.0.1:$PORT/admin/index.html`.
- For signed-in whitelisted editors (`lv >= 1`), visit any `main[data-src]` reference or build page and click `编辑` (`button.se-chip`) to enter the in-page Edit Studio or click `编辑台` (`a.se-desk`) inside `.site-nav` to open `/admin/index.html`.

## Driving it with playwright-cli

Preconditions:

- Starside is healthy at `http://127.0.0.1:$PORT/`.
- `localStorage` is clean on `http://127.0.0.1:$PORT` (`localstorage-clear` after navigating to the origin if reusing a session) so `localStorage.sa_at` does not pre-hide `#gate`.
- Intercept both CloudBase Auth (`https://*.api.tcloudbasegateway.com/auth/v1/*`) and CloudBase API (`https://*.service.tcloudbase.com/api*`) before navigating. Never hit live production auth or mutations during verification.

### Admin Console (`/admin/index.html`)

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
- **Verify authorized review queue, `#ib` inbox, `bdiscard`, `nextCursor`, structural diffs & sign-out (`admin-boot-queue`, `admin-inbox-workflows`).** Run `playwright-cli -s="$RUN_ID" unroute "https://*.service.tcloudbase.com/api*"` before registering an `lv: 4` API stub so route handlers do not stack. Include:
  - `docs` with a dirty live build (`hash !== landed`) so opening it enters `#ib` (`document.getElementById('views').hidden === true && !document.getElementById('ib').hidden`) and exposes `放弃未上线修改` (triggers `POST {a:"bdiscard", id}` after confirming dialog);
  - `more: 1, nextCursor: "cur-1"` on `boot` (and on `edits` `{closed: 1}` for `[data-view="hist"]`) so `加载更多` appears and requests the next page with `cursor`;
  - pending `edits` covering `op: "insert_after"`, `op: "delete"`, and `op: "reorder"` on a doc so opening that page in `#ib` renders `.x-op.add` / `.x-row-add`, `.x-op.del` / `.x-row-del`, and `.x-op.ro` / `.x-rank` inside `#pane`.
  Click `#reload` and verify `!document.getElementById('top').hidden`, `#me-name` reads `测试超管`, `!document.getElementById('sync-shop').hidden`, and `!document.querySelector('[data-view="eds"]').hidden`. Click `#out` and verify `!document.getElementById('gate').hidden`, `!document.documentElement.classList.contains('signed')`, `!document.getElementById('login').hidden`, and `!localStorage.getItem('sa_at')`.

### In-page WYSIWYG Edit Studio (`main[data-src]`)

- **Mount studio chrome (`admin-studio-entry`).** Set `localStorage.sa_at = 'test-at'` on `http://127.0.0.1:$PORT`, route `https://*.service.tcloudbase.com/api*` to respond to `me` (`{"uid":"u1","name":"测试编辑","lv":2}`) and `pend` (`{"md":"...","hash":"...","pend":[],"done":[],"recs":{}}`), and open a `main[data-src]` table page (e.g. `/dps/index.html` or `/weapon-frames/index.html`, or a key-list page such as `/legendary-primary/index.html` for reorder). Verify `.site-nav a.se-desk` (`编辑台`) and `button.se-chip` (`编辑`) mount and `admin/edit.css` loads. Click `button.se-chip` and verify `Boolean(window.starsideEditStudio && window.starsideDialect && window.starsideShared)`, `.se-studio-bar` (`#se-pill-draft`, `#se-btn-xray`, `#se-btn-submit`), `<aside class="se-drawer">`, and `.se-cell` markers appear.
- **Rich-text token editing, gear icon picker & locked private icons (`admin-studio-rich-icons`).** Click a `.se-cell` node to open `.se-drawer` (`[data-dtab="edit"]`), verify `.se-wysiwyg[contenteditable="true"]` renders colored `.se-tok[data-tok]` spans, and apply a token from `.se-pal-tab[data-pg]` / `.se-tok-chip[data-tok-btn]` (or `[data-cmd="autofix"]`). Click `[data-cmd="icon"]` (or an existing `.se-img-chip.se-img-gear[data-ico-hash]` chip) to open `.se-ico-pop`, confirm it lazy-loads `weapons/index.json.gz` and populates `.se-ico-item` rows filtered by `.se-ico-q` and `[data-ico-filter="weapon"|"armor"]`. On a cell containing a non-gear page-private icon (`.se-img-chip.se-img-locked[data-img-lock="1"]`), click or press `Backspace` against it and verify the chip is preserved and `.se-toast` reports it is locked.
- **Table row insert/delete, key/card reorder, draft persistence & submit/withdraw (`admin-studio-struct-submit`).** On a `docs/*` table page (excluding `docs/palette`), click `.se-add-slot` (`+ 在表尾新增一行`) or `[data-sact="ins-row"]` / `[data-sact="del-row"]` inside `.se-struct-bar` and verify `.se-row-added` / `.se-row-deleted` preview overlays appear and `JSON.parse(localStorage.getItem('sa_studio_drafts_v1'))` persists the draft across reload. On a `keys/*` page (excluding `artifact-mods`, `armor-sets`) or `/pve-farming/index.html`, click `.se-sect-btn` (`调整排序 / 管理条目`) and confirm `#se-ro-list .se-ro-item[draggable="true"]` renders and stages an `op: "reorder"` draft. Open `[data-dtab="basket"]`, click `#se-btn-submit` (or `#se-basket-submit`), and verify the stub receives `POST {a:"chg_batch", items:[...]}` (with `{"results":[{"ok":1}]}` clearing `sa_studio_drafts_v1`); when viewing an own pending proposal (`ok: 0`), click `[data-withdraw-id]` / `#se-srv-withdraw` / `#se-ro-withdraw` and verify `POST {a:"edrop", id}` fires.
- **Proof.** Capture the unlocked admin workspace / `#ib` diff or in-page Edit Studio drawer: `playwright-cli -s="$RUN_ID" snapshot --filename="evidence/admin-gate.yaml"` and `playwright-cli -s="$RUN_ID" screenshot --filename="evidence/admin-gate.png"`.

## Gotchas

- `site/admin/index.html` adds `document.documentElement.classList.add('signed')` synchronously in `<head>` whenever `localStorage.sa_at` is truthy, hiding `#gate` before `admin.js` runs.
- Running `localstorage-clear` before the first `goto` only clears `about:blank`; on a reused session, clear storage on the target origin and reload.
- Clicking `button.se-chip` on a `data-kind="build"` page (`/builds/view/index.html`) opens the `.se-build` embedded Build Forge iframe (`bsave` for `lv >= 2`, `sub` for `lv === 1`) instead of loading `edit-studio.js`.
- `admin/edit-studio.js` submits drafts via `chg_batch` (chunks of `MAX_BATCH = 30`, dispatched server-side through `chg`), not standalone `chg` requests; ensure stubs handle `a === "chg_batch"` returning `{results: items.map(() => ({ok: 1}))}`.
- On `docs/*` tables with merged `rowspan` groups, `[data-sact="del-row"]` is intentionally `disabled` on the group-first header row (`isGroupFirstRow`) to protect table structure.
