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
| `sync_recs` `heads=True` `baseHash` | Record fast-path `rpush`/`rdrop` sends the stored SHA-1 hash from `rpull(heads=1)` as `baseHash`, not `sha1(hash)`. | Every local update or deletion of an existing record fails with spurious `conflict` in CloudBase. | Live-code contract check (`scripts/verify_sync.py`) |
| `sync_recs` empty local domain rec pull | When a local entity exists in `data/catalog/` or `data/authored/entities.json` with empty `authored.domain_flat()` and no baseline entry, `sync_recs()` pulls a remote `<domain>/<EntityRef>` record cleanly and `authored.apply_rec()` round-trips without leaving empty keys or touching `data/catalog/`. | Online additions to previously unannotated items get stuck as conflicts or corrupt manifest fields. | Live-code contract check (`scripts/verify_sync.py`) |

## Coverage Record & Sync Commit

- **Last verified sync commit:** `043a91f2`
- **Covered files and functions:**
  - `tools/sync.py`: `docs_in_db()`, `send()`, `fetch(..., create=...)`, `plan()`, `recs_in_db()`, `_has_empty_local_rec()` / `_rec_plan()`, `sync_recs()`, `_recs_commit()`, `land()` (`land_from_db`), `deletions()`, `_approved_for()`, `_drop_doc()` (`subsHash`), `sweep()`, `sync()`, `take_docs()`
  - `functions/api/index.js`: `checked()`, `runTx()`, `LEVEL` / `route()`
  - `functions/api/routes/builds.js`: `bsave()`, `bdiscard()`, `bdrop()`, `approvalClock()`, `advanceApprovals()`, `writeVerdict()`, `smark()`, `mark()`, `drop()` (validates `subsHash`, per-build approval clock, and doc hash before removing approvals, document, and likes atomically)
  - `functions/api/routes/edits.js`: `pull()` (`heads=1` strips `md` and `prevMd`), `push()` (clears `prevMd`, `runTx` CAS `baseHash`), `rpull()`, `rpush()` (`REC_ID` + `isValidPath`), `rdrop()` (`REC_DROP_ID` + `runTx` CAS), `rlanded()`, `landed()` (clears `prevMd`)

Before trusting a pass, check whether any covered file changed after the sync commit:

```bash
git diff --stat 043a91f2..HEAD -- tools/sync.py functions/api/index.js functions/api/routes/builds.js functions/api/routes/edits.js
```

Only move the sync commit above forward after you confirm that `model/SyncProtocol.tla` and `scripts/verify_sync.py` still accurately describe every covered function at the new commit.

## How to Run

### 1. Z3 SMT Proof + Live-Code Checks (`tools/sync.py`)

Run from the repository root (takes < 1 s; requires `python3` with `z3` installed):

```bash
python3 .agents/skills/sync-protocol/scripts/verify_sync.py
```

The script executes 6 checks:
1. Z3 SMT proof of `plan(d, r, b)` (`P1`–`P8`) over unbounded integer hashes.
2. Complete 64-class equality quotient check of live `tools/sync.py::plan`.
3. `sync_recs()` `heads=True` fast-path `baseHash` contract check for `rpush` (validated against `rec-schema.json`) and `rdrop` (including legacy key cleanup under `REC_DROP_ID`).
4. `take_docs([doc_id], mine=True)` local-edit replay mirroring `routes/edits.js::pull(heads=1)` stripping `md`/`prevMd` and `routes/edits.js::push` CAS.
5. `take_docs([doc_id], mine=True)` local-delete replay mirroring `routes/edits.js::pull(heads=1)` and `routes/builds.js::drop` `baseHash` + `subsHash` CAS on doc edit conflict, concurrent approval change, and matching commit.
6. `sync_recs()` pull of remote `<domain>/<EntityRef>` records (including concurrent `reviews/aegis/<ref>` & `reviews/lgpig/<ref>`) onto an empty local entity, plus `authored.apply_rec()` sparse round-trip and empty-record cleanup.

Exit code `0` means every Z3 property, quotient case, and live-code check passed. Exit code `1` prints each violated property or live finding.

### 2. TLA+ Model Check (Concurrency & Crash Interleavings)

Check `model/SyncProtocol.tla` (with config `model/SyncProtocol.cfg` and view `model/SyncProtocol.view.mjs`) using the **`/statechart`** skill, writing output to a fresh scratch directory outside the repo (e.g., `/tmp/starside-sync-chart-<timestamp>`):

```bash
TLA2TOOLS="$HOME/.cache/statechart/tla2tools.jar" JAVA="$(command -v java)" \
  ~/.gemini/config/skills/statechart/scripts/statechart \
  .agents/skills/sync-protocol/model/SyncProtocol.tla \
  --config .agents/skills/sync-protocol/model/SyncProtocol.cfg \
  --view .agents/skills/sync-protocol/model/SyncProtocol.view.mjs \
  --out /tmp/starside-sync-chart-check
```

Always read every TLA+ result through `/statechart`:
- When an invariant breaks, `/statechart` reports the shortest counterexample path in plain words and draws the bug path as a Mermaid statechart.
- When all invariants hold and the state graph is within budget, `/statechart` draws the full protocol statechart; above 500 states it still checks every rule and reports the exact state count.

## Scope, Bounds, and Assumptions

- **What is verified:**
  - `plan(d, r, b)` is proved over **unbounded** hashes (`Int >= 0`) in Z3, and `tools/sync.py::plan` is tested on the complete 64-tuple equality quotient (`{None, 'h1', 'h2', 'h3'}^3`), which covers every possible string hash tuple.
  - `SyncProtocol.tla` checks one build document across initial version `v1`, local edit `vl`, two sequential online edits `vr1 -> vr2`, `bdiscard`, local delete, `bdrop`/`smark(ok=1)` approval, the sync snapshot and reconciliation stages, and `take_docs(--mine)` CAS `push` and `drop`. Deletion covers approval withdrawal, a new approval followed by a document revert, transaction interruption, lost acknowledgement and a crash before local deletion. A separate initial state covers an absent document and local file with a surviving baseline and approved submission; check both explicit cleanup and restoration.
  - `routes/builds.js::smark(ok=1)` with `cur.updates` on an existing `docs[id]` shares the exact same `docs[id]` state transition as `EditorBsave` (updating `md`/`hash`, preserving `landed`, saving `prevMd` iff `hash === landed`).
- **What is left out:**
  - Multi-document cross-file interactions, CloudBase pagination/cursor logic (`edits`, `boot`, `closedPage`), and network timeouts (including a transient crash between `sync.py::sync()` writing `baseline(base)` after `pull` and calling `api('landed')`, which temporarily leaves `landed` stale until the next `sync()` repairs it via the `same` branch).
  - Online edit-proposal endpoints outside the sync/build-doc state machine: `chg`, `chg_batch`, `edrop`, `pend`, `emark` (`editVersion`), `ssave`, `sdrop`.
  - Exact submission counts, individual proposal payloads and the CloudBase transaction deadline. Run `node tools/check_quality.cjs api.cjs` for the offline transaction adapter and `python3 tools/check_quality.py --classes Deletion --json-summary` for local recovery.
  - Brand-new approved builds already edited online (`land_from_db` initial state where `disk = NONE, base = NONE, doc # NONE, subOk # NONE`), `routes/builds.js::smark(ok=1)` with `cur.updates` recreating a missing `docs[id]`, `routes/builds.js::smark` non-transactional slug duplicate check, `routes/edits.js::rpush` `baseHash === ''` non-transactional insert TOCTOU, `take_recs()`, `take_docs(--theirs)` outside interrupted deletion recovery, and `likes` side-effects inside `drop`.
  - `verify_sync.py` stubs the CloudBase HTTP boundary (`sync.api`) with exact `routes/{builds,edits}.js` CAS, `subsHash`, and schema validation semantics rather than calling production CloudBase.

## Telling a Real Bug from a Modeling Error

1. **Replay every TLA+ counterexample against real code.** Map each step in the `/statechart` trace back to the cited symbols in `tools/sync.py` and `functions/api/` and run a minimal Python/Node repro. If the real code refuses a transition that the model allowed, tighten the model to match the real guard and re-run.
2. **Never weaken an invariant to make TLC pass.** If the replay reproduces the failure in real code, keep the invariant intact and report the bug (or fix the product code if asked, then re-verify).
3. **Updating after an intentional protocol change:** update the affected action in `model/SyncProtocol.tla` (and its label in `model/SyncProtocol.view.mjs`) or the spec in `scripts/verify_sync.py`, re-run both checks, confirm each invariant still catches a deliberate broken variant (e.g., passing `"UNCHECKED"` to `CasAllows` breaks `NoSilentOverwrite`), and then update **Last verified sync commit** above.
