# Admin console & in-page WYSIWYG Edit Studio

The Admin Console (`/admin/index.html`) authenticates whitelisted editors, displays a copyable UID screen for non-whitelisted users, and provides the review queue and split inbox (`#ib`) for builds and page edits; for signed-in editors, any generated page also mounts the in-page WYSIWYG Edit Studio (`编辑` / `编辑台`) for rich-text edits, icon picking, table row edits, pointer-driven reordering, local draft baskets, and batch submission.

## Sub-features

- `admin-login-ui` renders the login gate (`#gate`), credential fields (`#gate-user`, `#gate-pw`), and password visibility toggle (`#pw-toggle`).
- `admin-stranger` shows `#stranger` with `#my-uid` and `#copy-uid` when sign-in succeeds for a non-whitelisted user (`lv: 0`).
- `admin-boot-queue` transitions to `#top` + `#views` (and `#ib` split inbox) for `lv >= 1`, gating `#sync-shop` (`lv >= 2`) and `[data-view="eds"]` (`lv >= 4`), and signs out cleanly on `#out`.
- `admin-inbox-workflows` displays build previews and structural diffs (`insert_after`, `delete`, `reorder`), supports discarding unlanded live build edits (`bdiscard`), `version`-guarded edit review (`emark`), and cursor pagination.
- `admin-studio-entry` mounts `button.se-chip` (`编辑`) and `a.se-desk` (`编辑台`) inside `.site-nav` for signed-in editors and opens `.se-studio-bar` + `aside.se-drawer` on click.
- `admin-studio-rich-icons` edits rich text via `.se-wysiwyg`, token palette, toolbar commands, and gear icon picker while locking page-private icons.
- `admin-studio-struct-submit` inserts/duplicates/deletes table rows or prose blocks, reorders keys/cards via pointer drag (`#se-ro-list`), saves drafts locally, submits batches (`chg_batch`), and withdraws proposals (`edrop`).

## How to get to it (user POV)

- Navigate directly to `/admin/index.html`.
- When signed in as a whitelisted editor, visit any editable reference or build page and click `编辑` (`button.se-chip`) or `编辑台` (`a.se-desk`) in `.site-nav`.

## Driving it with verify_site.cjs & playwright-cli

Preconditions:

- `node tools/verify_site.cjs --doctor` passes; for manual authenticated flows, clear `localStorage` and register an action-aware `page.route` dispatcher in `run-code` branching on `postDataJSON().a` (`me`, `boot`, `body`, `bdiscard`, `pend`, `emark`, `edits`, `chg_batch`, `edrop`) plus `/auth/v1/signin*`. Never hit live production auth or mutations.

- **Automated baseline (`admin-login-ui`).** Run `node tools/verify_site.cjs --route /admin/index.html`. Expect `routes 1/1` (login gate renders with zero runtime errors or overflow).
- **Login gate, stranger UID & review inbox (`admin-login-ui`, `admin-stranger`, `admin-boot-queue`, `admin-inbox-workflows`).** In `playwright-cli -s="$RUN_ID"`, stub `boot` returning `lv: 0` and submit `#f-pw` (confirm `#stranger` and `#my-uid`); then stub `lv: 4` with pending doc edits carrying 64-hex `version` fields, verify `#top`, `#sync-shop`, `[data-view="eds"]`, and `#ib` structural diffs (`.x-op.add`, `.x-op.del`, `.x-rank .rk-tag`), then click `#out` and verify `#gate` returns.
- **In-page Edit Studio (`admin-studio-entry`, `admin-studio-rich-icons`, `admin-studio-struct-submit`).** Set `localStorage.sa_at`, visit `/dps/index.html`, click `button.se-chip`, verify `.se-studio-bar`, `aside.se-drawer`, `[data-cmd="icon"]` picker, `.se-add-slot` draft saving, and `#se-btn-submit`; clear `localStorage.sa_at` afterward.
- **Proof.** Run `playwright-cli -s="$RUN_ID" snapshot --filename="evidence/admin-ib-diffs.yaml"` and `playwright-cli -s="$RUN_ID" screenshot --filename="evidence/admin-ib-diffs.png"`.

## Gotchas

- All CloudBase API actions POST to the same `/api` URL and switch on `body.a`; a single static `--body` stub breaks multi-action workflows.
- `emark` refuses pending edits without a 64-hex `version` field; include one in stubbed `boot`/`pend` payloads.
- Reorder items use pointer events (never HTML5 `draggable`), and reorder triggers appear only when stubbed `pend` headings match live `.sect-label` text.
- On `docs/*` tables with merged `rowspan` groups, row deletion is intentionally disabled on group-first header rows, and `/palette/` is locked from editing.
