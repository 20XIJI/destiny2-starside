---
name: sync-protocol
description: "Formally verify the Destiny 2 Starside three-way sync and build lifecycle protocol across tools/sync.py, functions/api/index.js, functions/api/routes/builds.js, and functions/api/routes/edits.js using TLA+ (TLC via /statechart) and Z3 + live-code quotient checks. Reach for this skill whenever changing tools/sync.py (plan, sweep, land, sync, sync_recs, _recs_commit, take_docs) or CloudBase sync/build actions in functions/api/ (push, drop, landed, rpush, rdrop, bsave, bdiscard, bdrop, smark, pull)."
---

# Formal Verification: Three-Way Sync & Build Lifecycle (`sync-protocol`)

This skill checks the safety promises of Starside's bidirectional sync between the local Git repository (`tools/sync.py`, baseline `.git/starside-sync.json`) and the CloudBase online editor (`functions/api/index.js`, `functions/api/routes/builds.js`, `functions/api/routes/edits.js`). A bug here silently destroys community edits, deletes local source files without intent, leaves stale revert snapshots (`prevMd`), or resurrects deleted builds in an infinite loop.

## Properties Checked (Plain Words)

| Property | Promise | Harm if Broken | Tool |
|---|---|---|---|
| `plan(d, r, b)` safety (`P1`–`P8`) | Three-way comparison pushes only when remote matches baseline, pulls only when local matches baseline, drops only on intentional local delete, and reports `stuck` on every divergence or missing remote. | Local or remote edits are silently overwritten or local files are deleted when the database loses a record. | Z3 SMT + 64-class complete live-code quotient (`scripts/verify_sync.py`) |
| `NoDeleteResurrection` | After deletion, no stale approval can restore the build automatically or become eligible for automatic restoration. | Deleted builds reappear on subsequent syncs. | TLA+ (`model/SyncProtocol.tla` via `/statechart`) |
| `DropCommitConsistent` | Delete the document and all approvals in one transaction. | An interrupted deletion loses its intent or leaves stale approvals behind. | TLA+ and `tools/quality/api.cjs` |
| `NoSilentOverwrite` | No sync write (`sweep`, `push`, `drop`) or conflict-override write (`take_docs --mine` push/drop) mutates CloudBase `docs[id]` when the live doc diverged from the verified snapshot (or from baseline on regular `sync`). | A contributor's concurrent online edit vanishes silently with no conflict notice. | TLA+ (`CasAllows` + overwrite detectors) + live replay (`scripts/verify_sync.py`) |
| `NoUnilateralLocalDelete` | A local file matching baseline is never deleted automatically just because the remote doc disappeared. | Transient DB loss wipes committed repository files. | TLA+ + Z3 `P5` |
| `LandedConsistentAtSteadyState` | Whenever sync is idle and local disk, CloudBase doc, and baseline match, `docs[id].landed` equals the content hash. | The admin console permanently shows a false "unlanded edit" indicator (or hides a real unlanded edit). | TLA+ |
| `PrevMdMatchesLanded` | Whenever `docs[id].prevMd` is non-empty, `docs[id]` exists and `docs[id].landed` equals `prevMd`. | `bdiscard` reverts a build to a stale snapshot or fails spuriously after `push`/`landed`. | TLA+ |
| `DirtyBuildCanDiscard` | A build with a confirmed disk version and newer online edits always has a snapshot of that disk version. | A second edit during sync disables `bdiscard` or restores an older version. | TLA+ and `node tools/check_quality.cjs api.cjs` |
| `OnlyApprovedPublication`, `AcceptCurrentApproval`, `NoCompetingOverwrite` | Create a missing build only if the submission still matches the approval and the target is free. Withdrawal must also check the document inside its transaction. | A withdrawn or changed submission goes live, or a publisher overwrites a competing create. | `FirstPublication.tla`, `verify_sync.py`, `tools/quality/api.cjs` |
| `LocalAfterCommit`, `RemoteBeforeDisk`, `NoAutomaticRedrop` | Create the document before writing the file and baseline. Do not confirm it before the write or treat an interrupted restore as a local delete. | A rejected submission leaves local files, or the next sync deletes a restored build. | `FirstPublication.tla`, `SyncProtocol.tla`, Python `Deletion` checks |
| `PrewriteMatchesSnapshot`, `NoPrematureLanding`, `NoDropAfterInterruption`, `ConfirmationClearsPending` | Normalize only the body and version read together. Keep the old revert point and mark the write pending until confirmation. | A failed local write makes the next sync delete the restored build. | `BuildPrewrite.tla` |
| `NoStaleConfirmation`, `AcceptCurrentConfirmation`, `RevertPointMatchesDisk` | A confirmation can commit only against the version it read. An online edit alone does not invalidate it. | An old receipt changes the revert point, even after the same content returns. | `BuildReceipts.tla`, `verify_sync.py`, `tools/quality/api.cjs` |
| `NoDiscardOfUnseenEdit`, `DiscardToReviewedTarget`, `DiscardRestoresCompletedWrite` | `bdiscard` checks both reviewed hashes and restores the last completed disk write. | The reviewer discards a newer edit or restores a superseded body. | `BuildReceipts.tla`, `tools/quality/api.cjs` |
| `sync_recs` `heads=True` `baseHash` | Record fast-path `rpush`/`rdrop` sends the stored SHA-1 hash from `rpull(heads=1)` as `baseHash`, not `sha1(hash)`. | Every local update or deletion of an existing record fails with spurious `conflict` in CloudBase. | Live-code contract check (`scripts/verify_sync.py`) |
| `sync_recs` empty local domain rec pull | When a local entity exists in `data/catalog/` or `data/authored/entities.json` with empty `authored.domain_flat()` and no baseline entry, `sync_recs()` pulls a remote `<domain>/<EntityRef>` record cleanly and `authored.apply_rec()` round-trips without leaving empty keys or touching `data/catalog/`. | Online additions to previously unannotated items get stuck as conflicts or corrupt manifest fields. | Live-code contract check (`scripts/verify_sync.py`) |

## Coverage Record & Sync Commit

- **Last verified sync commit:** `043a91f2`. The approval and version checks below describe working-tree changes, not a new verified commit.
- **Covered files and functions:**
  - `tools/sync.py`: `docs_in_db()`, `send()`, `fetch()`, `_confirm_landed()`, `plan()`, `recs_in_db()`, `_has_empty_local_rec()` / `_rec_plan()`, `sync_recs()`, `_recs_commit()`, `land()` (`land_from_db`), `deletions()`, `_approved_for()`, `_drop_doc()` (`subsHash`), `sweep()`, `sync()`, `take_docs()`
  - `functions/api/index.js`: `checked()`, `runTx()`, `LEVEL` / `route()`
  - `functions/api/routes/builds.js`: `buildRevision()`, `bsave()`, `bdiscard()`, `bdrop()`, `approvalClock()`, `advanceClock()`, `writeVerdict()`, `smark()`, `mark()`, `drop()` (validates `subsHash`, per-build approval clock, and doc hash before removing approvals, document, and likes atomically)
  - `functions/api/routes/edits.js`: `pull()`, `push()`, `landed()`, `rpull()`, `rpush()` (`REC_ID` + `isValidPath`), `rdrop()` (`REC_DROP_ID` + `runTx` CAS), `rlanded()`.

Before trusting a pass, check whether any covered file changed after the sync commit:

```bash
git diff --stat 043a91f2 -- tools/sync.py functions/api/index.js functions/api/routes/builds.js functions/api/routes/edits.js
```

Advance the commit only after checking all models and `scripts/verify_sync.py` against committed code.

## Build transaction contracts

- `land()` and `take_docs(--theirs)` call `fetch(..., approved=True)` for a missing document. The request uses `push(baseHash: '', approval: {id: sub._id, hash: sha1(sub.md)}, gz: canonical)` with compressed normalized Markdown. The hash covers the original submission. The transaction reads `subs[approval.id]` and `docs[id]`. It requires `ok=1`, a non-deletion, the same season and slug, the same original hash, and no document. `smark` rechecks the absence of the document when withdrawing approval.
- Approval creation leaves `landed` empty. Normalizing an existing build uses `push` with the pulled `baseHash` and `baseLandedVersion`. It preserves `landed` and updates `prevMd` like an online edit. Both writes set `landingPending` and return a fresh `landedVersion`. The client writes the file and baseline before confirming with that token.
- With no baseline, a retry reads the live document through `land_from_db`. With an old baseline, `sync()` turns a planned `drop` into `stuck` when `landingPending` is true. `--theirs` restores the live body. `--mine` accepts deletion. A successful `landed` or an ordinary local `push` clears the flag.
- `pull` must report `landedSnapshot: 2`. A heads request omits `md` and `prevMd` but includes the build's `landedVersion`. Legacy documents start at `''`. Build `landed` requires a string `baseLandedVersion` from the same snapshot as the body or from the prewrite response. The transaction compares the live token and saves the verified body as `prevMd` if the document changed. Otherwise it clears `prevMd`.
- Each build `push` and `landed` assigns a fresh token, even if the hash repeats. `smark(updates=1)` assigns a new token when it recreates a missing document. Edits to an existing document preserve the token. `bdiscard` compares `baseHash` to `hash` and `baseLanded` to `landed` before restoring the verified `prevMd`.
- `fetch()` confirms every build it writes for `sync`, `land_from_db`, and `--theirs`, even if the body matches `landed`. The `same` branch confirms a build if the baseline or revert point differs or `landingPending` is true.
- Check this order: sync writes B and delays its receipt. A reviewer discards B, restoring A. A second sync writes A again. Its confirmation must invalidate B's receipt. After a later edit C, discarding C must restore A, not B.
- Check interrupted normalization separately. Lose the approval creation response, edit A online to remove its final newline, and run `--theirs` again. If the normalization response or local write fails, the old baseline still matches A. The pending flag must prevent automatic deletion.

## How to Run

### 1. Z3 SMT Proof + Live-Code Checks (`tools/sync.py`)

Run from the repository root (takes < 1 s; requires `python3` with `z3` installed):

```bash
python3 .agents/skills/sync-protocol/scripts/verify_sync.py
```

The script executes these checks:
1. Z3 SMT proof of `plan(d, r, b)` (`P1`–`P8`) over unbounded integer hashes.
2. Complete 64-class equality quotient check of live `tools/sync.py::plan`.
3. `sync_recs()` `heads=True` fast-path `baseHash` contract check for `rpush` (validated against `rec-schema.json`) and `rdrop` (including legacy key cleanup under `REC_DROP_ID`).
4. `take_docs([doc_id], mine=True)` local-edit replay mirroring `routes/edits.js::pull(heads=1)` stripping `md`/`prevMd` and `routes/edits.js::push` CAS.
5. `take_docs([doc_id], mine=True)` local-delete replay mirroring `routes/edits.js::pull(heads=1)` and `routes/builds.js::drop` `baseHash` + `subsHash` CAS on doc edit conflict, concurrent approval change, and matching commit.
6. `sync_recs()` pull of remote `<domain>/<EntityRef>` records (including concurrent `reviews/aegis/<ref>` & `reviews/lgpig/<ref>`) onto an empty local entity, plus `authored.apply_rec()` sparse round-trip and empty-record cleanup.
7. `replay_approval_landing()` runs `sync()` for first publication, approval withdrawal, and a newer publication of identical content before confirmation.

Exit code `0` means every Z3 property, quotient case, and live-code check passed. Exit code `1` prints each violated property or live finding.

### 2. TLA+ Model Check (Concurrency & Crash Interleavings)

Use `/statechart` for all models. Set `STATECHART` to the skill's `scripts/statechart` executable. Run from the repository root:

```bash
models=.agents/skills/sync-protocol/model
out=$(mktemp -d)
for name in SyncProtocol FirstPublication BuildReceipts BuildPrewrite; do
	"$STATECHART" "$models/$name.tla" --config "$models/$name.cfg" \
		--view "$models/$name.view.mjs" --out "$out/$name" || exit $?
done
```

Always read every TLA+ result through `/statechart`:
- When an invariant breaks, `/statechart` reports the shortest counterexample path in plain words and draws the bug path as a Mermaid statechart.
- When all invariants hold and the state graph is within budget, `/statechart` draws the full protocol statechart; above 500 states it still checks every rule and reports the exact state count.

## Scope, Bounds, and Assumptions

- **What is verified:**
  - `plan(d, r, b)` is proved over **unbounded** hashes (`Int >= 0`) in Z3, and `tools/sync.py::plan` is tested on the complete 64-tuple equality quotient (`{None, 'h1', 'h2', 'h3'}^3`), which covers every possible string hash tuple.
  - `SyncProtocol.tla` checks one build document across initial version `v1`, local edit `vl`, two sequential online edits `vr1 -> vr2`, `bdiscard`, local delete, direct `bdrop` (`drop: 1, ok: 1` + `approvalClock`), `smark(ok=0)` drop withdrawal, the sync snapshot and reconciliation stages, and `take_docs(--mine)` CAS `push` and `drop`. Deletion covers withdrawal, a new approval followed by a document revert, transaction interruption, lost acknowledgement and a crash before local deletion. A separate initial state covers an absent document and local file with a surviving baseline and approved submission; check both explicit cleanup and restoration.
  - `routes/builds.js::smark(ok=1)` with `cur.updates` on an existing `docs[id]` shares the `EditorBsave` transition: both save the first edit's original body and clear it when the author restores the landed version.
  - `SyncProtocol.tla` also starts with an approved submission and no baseline. It checks first publication, interruption after remote creation, and recovery from the live document. With one sync writer, `ConfirmLanded` always holds a current token. Only a new approval creates an unconfirmed document in this model.
  - `FirstPublication.tla` isolates one listed submission and one target. It distinguishes the original hash from the normalized body and interleaves edits, retargeting, withdrawal, removal, and another publisher. A wrong-kind request exercises a deletion submission. The model treats the CloudBase transaction as atomic.
  - `BuildReceipts.tla` explores three bodies, two distinct outstanding confirmations with replay, one pending discard, and up to three token changes. It starts from either a legacy document or an unconfirmed create. It includes reordered confirmations, repeated content, and deletion followed by recreation. It assumes distinct tokens and valid snapshot bodies. The model counts completions independently of the token and checks the restored body against `lastCompleted`, not just the server's `landed` field.
  - `BuildPrewrite.tla` starts with an old baseline and no local file. It covers a lost approval response, an online edit that normalizes to the old baseline, competing edits and confirmations, and interruption after prewriting the normalized body. It checks up to three normalization attempts. It treats normalization as a mapping from one raw body to one canonical body.
  - `node tools/check_quality.cjs api.cjs` replays Python requests through the offline HTTP entry point. Check wire fields, missing or malformed snapshots, and rollback there. Run `python3 tools/check_quality.py --classes Deletion,SyncErrors --json-summary` for local recovery and capability negotiation.
- **What is left out:**
  - Multi-document cross-file interactions, CloudBase pagination/cursor logic (`edits`, `boot`, `closedPage`), and network timeouts (including a transient crash between `sync.py::sync()` writing `baseline(base)` after `pull` and calling `api('landed')`, which temporarily leaves `landed` stale until the next `sync()` repairs it via the `same` branch).
  - Online edit-proposal endpoints outside the sync/build-doc state machine: `chg`, `chg_batch`, `edrop`, `pend`, `emark` (`editVersion`), `ssave`, `sdrop`.
  - Exact submission counts, multiple targets competing for a slug, the CloudBase transaction deadline, UUID collisions, Markdown normalization, and malformed wire inputs in TLC. The models check individual races, not the full cross-product of all concurrent sync processes and local files.
  - `take_recs()`, `take_docs(--theirs)` outside interrupted deletion and publication recovery, and `likes` side effects inside `drop`. `BuildReceipts` checks the token on recreation, not whether a particular update should recreate a deleted build.
  - `verify_sync.py` stubs `sync.api`. Its replays check the Python client against selected API contracts, not production CloudBase.

## Telling a Real Bug from a Modeling Error

1. **Replay every TLA+ counterexample against real code.** Map each step in the `/statechart` trace back to the cited symbols in `tools/sync.py` and `functions/api/` and run a minimal Python/Node repro. If the real code refuses a transition that the model allowed, tighten the model to match the real guard and re-run.
2. **Never weaken an invariant to make TLC pass.** If the replay reproduces the failure in real code, keep the invariant intact and report the bug (or fix the product code if asked, then re-verify).
3. **Updating after an intentional protocol change:** update each affected model, view, and live replay. Rerun the checks. In scratch copies, remove the withdrawal transaction's `doc = ""` check, skip a token refresh, or omit either reviewed hash comparison. Expect `OnlyApprovedPublication`, `NoStaleConfirmation`, or the corresponding discard invariant to break. Never move the verified commit to an uncommitted working tree.
