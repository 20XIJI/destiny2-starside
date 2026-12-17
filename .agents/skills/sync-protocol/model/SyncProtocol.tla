---------------------------- MODULE SyncProtocol ----------------------------
(*
 * Formal model of the Starside three-way sync and build lifecycle protocol
 * across tools/sync.py, functions/api/index.js, functions/api/routes/builds.js,
 * and functions/api/routes/edits.js.
 *
 * Scope:
 *   - 1 build document (builds/s29/x) with disjoint edit versions:
 *       V1  = initial synced content
 *       VL  = local author edit on disk
 *       VR1 = first online editor save (bsave or smark(ok=1, updates=1))
 *       VR2 = second online editor save (bsave or smark(ok=1, updates=1))
 *   - Local disk (references/builds/s29/x.json) and .git/starside-sync.json baseline
 *   - CloudBase docs[id] (md, prevMd, landed), approved create sub (subs ok=1 drop=0),
 *     and deletion request sub (subs drop=1, ok in none/pending/approved)
 *   - Real network/transaction boundaries and crash points:
 *       * tools/sync.py::sync()       — pull(heads=1)+list -> sweep() -> land() ->
 *                                       [pull(heads=0)] -> push/pull/drop -> landed
 *       * tools/sync.py::take_docs()  — --mine resolution: mark drop ok=-1 ->
 *                                       CAS push (disk # NONE) or CAS drop (disk = NONE)
 *       * routes/builds.js::bsave/bdiscard/bdrop/smark(drop) — online editor actions
 *         interleaving at any syncPc. Note: smark(ok=1) with cur.updates on an existing
 *         doc shares the exact same docs[id] update + prevMd save transition as bsave.
 *       * routes/builds.js::drop      — validate approved snapshot, compare per-build
 *                                       approval clock and doc hash, commit all removals together
 *       * tools/sync.py::sync()       — retain ambiguous old interrupted deletion until
 *                                       --mine clears remaining approvals or --theirs restores
 *       * routes/edits.js::push/landed — clears prevMd; push enforces runTx CAS baseHash
 *
 * Every action name maps directly to a concrete step in tools/sync.py or functions/api/.
 *)

EXTENDS Naturals

CONSTANTS NONE, V1, VL, VR1, VR2

Versions == {NONE, V1, VL, VR1, VR2}

VARIABLES
  disk,              \* local file content in references/builds/<season>/<slug>.json
  base,              \* .git/starside-sync.json recorded hash
  doc,               \* CloudBase docs[id].md
  prevMd,            \* CloudBase docs[id].prevMd (saved on first edit from landed)
  landed,            \* CloudBase docs[id].landed
  subOk,             \* latest approved ordinary submission; NONE when all have been deleted
  dropSub,           \* CloudBase subs deletion request: "none" | "pending" | "approved"
  syncPc,            \* sync.py stage
  snapDoc,           \* db[doc_id] hash snapshot from tools/sync.py::sync (or ::take_docs)
  snapLanded,        \* landed[doc_id] snapshot from tools/sync.py::sync (or ::take_docs)
  snapSubOk,         \* approved create sub snapshot from tools/sync.py::sync
  snapDrop,          \* whether an approved drop sub existed in tools/sync.py::sync (or ::take_docs)
  approvalChanged,   \* approval clock diverged since drop preflight, even if doc hash returned
  goneInRun,         \* doc_id in gone returned by tools/sync.py::sweep()
  conflictInRun,     \* doc_id in conflicts returned by tools/sync.py::sweep()
  sweptClean,        \* ghost: local and remote deleted; only explicit --theirs may restore
  silentOverwrite,   \* ghost: TRUE if any sync/take write mutates an unseen remote doc
  unilateralLocalDel \* ghost: TRUE if local unchanged file is deleted merely because remote is NONE

requestVars == <<snapDoc, snapLanded, snapSubOk, snapDrop, goneInRun, conflictInRun>>
snapVars  == <<requestVars, approvalChanged>>
ghostVars == <<sweptClean, silentOverwrite, unilateralLocalDel>>
vars      == <<disk, base, doc, prevMd, landed, subOk, dropSub, syncPc, snapVars, ghostVars>>

\* Exact translation of tools/sync.py::plan(d, r, b)
Plan(d, r, b) ==
  IF d = r THEN "same"
  ELSE IF b = NONE THEN
    IF r = NONE THEN "push" ELSE "stuck"
  ELSE IF d # b /\ r # b THEN "stuck"
  ELSE IF d # b THEN
    IF d = NONE THEN "drop" ELSE "push"
  ELSE
    IF r = NONE THEN "stuck" ELSE "pull"

\* CloudBase CAS gate (routes/edits.js::push, routes/builds.js::drop).
\* When baseHash is passed (casHash # "UNCHECKED"), runTx allows mutation iff doc = casHash.
\* Passing "UNCHECKED" models an unguarded write with no baseHash.
CasAllows(casHash) ==
  casHash = "UNCHECKED" \/ doc = casHash

\* Non-vacuous overwrite detectors evaluated whenever a CloudBase write executes:
\*   - Regular sync() push/drop/sweep must never mutate a doc that diverged from snapshot or base.
\*   - Operator --mine push/drop intentionally overrides snapDoc, but never an unseen doc # snapDoc.
SyncWriteOverwritesUnseen(expected) ==
  doc # expected \/ (doc # NONE /\ (base = NONE \/ doc # base))

TakeMineOverwritesUnseen ==
  doc # snapDoc

SweepDirty(d, r, b) ==
  \/ (d # NONE /\ (b = NONE \/ d # b))
  \/ (r # NONE /\ (b = NONE \/ r # b))

ResetSync ==
  /\ syncPc' = "idle"
  /\ snapDoc' = NONE
  /\ snapLanded' = NONE
  /\ snapSubOk' = NONE
  /\ snapDrop' = FALSE
  /\ approvalChanged' = FALSE
  /\ goneInRun' = FALSE
  /\ conflictInRun' = FALSE

CaptureSnapshot(pc) ==
  /\ syncPc' = pc
  /\ snapDoc' = doc
  /\ snapLanded' = landed
  /\ snapSubOk' = subOk
  /\ snapDrop' = (dropSub = "approved")
  /\ approvalChanged' = FALSE
  /\ goneInRun' = FALSE
  /\ conflictInRun' = FALSE
  /\ UNCHANGED <<disk, base, doc, prevMd, landed, subOk, dropSub, ghostVars>>

AbortKeepDisk(d) ==
  /\ disk' = d
  /\ ResetSync
  /\ UNCHANGED <<base, doc, prevMd, landed, subOk, dropSub, ghostVars>>

AbortSync ==
  AbortKeepDisk(disk)

AbortTakeMine ==
  /\ dropSub' = IF snapDrop THEN "none" ELSE dropSub
  /\ ResetSync
  /\ UNCHANGED <<disk, base, doc, prevMd, landed, subOk, ghostVars>>

\* Also start from the old crash window: local delete, remote doc removed, approvals left.
Init ==
  /\ disk \in {V1, NONE}
  /\ base = V1
  /\ doc = disk
  /\ prevMd = NONE
  /\ landed = disk
  /\ subOk = V1
  /\ dropSub = "none"
  /\ syncPc = "idle"
  /\ snapDoc = NONE
  /\ snapLanded = NONE
  /\ snapSubOk = NONE
  /\ snapDrop = FALSE
  /\ approvalChanged = FALSE
  /\ goneInRun = FALSE
  /\ conflictInRun = FALSE
  /\ sweptClean = (disk = NONE)
  /\ silentOverwrite = FALSE
  /\ unilateralLocalDel = FALSE

\* ── Online editor actions (functions/api/routes/builds.js) — interleave at any syncPc ──

Dropping == syncPc \in {"drop_sweep", "drop_local", "drop_mine"}

\* A monotonic per-build clock reduces to equality vs. the value read before listing.
ApprovalMutation ==
  /\ approvalChanged' = (approvalChanged \/ Dropping)
  /\ UNCHANGED requestVars

EditExistingDoc ==
  /\ \/ (doc = V1 /\ doc' = VR1)
     \/ (doc = VR1 /\ doc' = VR2)
  /\ prevMd' = IF landed # NONE /\ doc = landed /\ doc' # doc THEN doc ELSE prevMd
  /\ UNCHANGED <<disk, base, landed, dropSub, syncPc, ghostVars>>

EditorBsave ==
  /\ EditExistingDoc
  /\ UNCHANGED <<subOk, snapVars>>

\* smark(updates=1) also changes the approval set. bdiscard restores only docs[id].
EditorApproveUpdate ==
  /\ EditExistingDoc
  /\ subOk' = doc'
  /\ ApprovalMutation

\* routes/builds.js::bdiscard:
\* transactionally restores docs[id].md to prevMd (verified == landed) and clears prevMd.
EditorBdiscard ==
  /\ doc # NONE
  /\ landed # NONE
  /\ doc # landed
  /\ prevMd # NONE
  /\ prevMd = landed
  /\ doc' = prevMd
  /\ prevMd' = NONE
  /\ UNCHANGED <<disk, base, landed, subOk, dropSub, syncPc, snapVars, ghostVars>>

\* routes/builds.js::bdrop: submits a pending deletion request for an existing build doc.
EditorBdrop ==
  /\ doc # NONE
  /\ dropSub = "none"
  /\ dropSub' = "pending"
  /\ UNCHANGED <<disk, base, doc, prevMd, landed, subOk, syncPc, snapVars, ghostVars>>

\* routes/builds.js::smark(ok=1) on a pending deletion request.
EditorApproveDrop ==
  /\ dropSub = "pending"
  /\ dropSub' = "approved"
  /\ ApprovalMutation
  /\ UNCHANGED <<disk, base, doc, prevMd, landed, subOk, syncPc, ghostVars>>

EditorWithdrawDrop ==
  /\ dropSub = "approved"
  /\ dropSub' = "none"
  /\ ApprovalMutation
  /\ UNCHANGED <<disk, base, doc, prevMd, landed, subOk, syncPc, ghostVars>>

\* ── Local author actions (when sync.py is not running) ──

LocalEdit ==
  /\ syncPc = "idle"
  /\ disk = V1
  /\ disk' = VL
  /\ UNCHANGED <<base, doc, prevMd, landed, subOk, dropSub, syncPc, snapVars, ghostVars>>

LocalDelete ==
  /\ syncPc = "idle"
  /\ disk # NONE
  /\ disk' = NONE
  /\ UNCHANGED <<base, doc, prevMd, landed, subOk, dropSub, syncPc, snapVars, ghostVars>>

\* ── tools/sync.py::sync() stages ──

\* tools/sync.py::sync(): pull(heads=1) (strips md and prevMd in routes/edits.js::pull) + list subs.
SyncSnapshot ==
  /\ syncPc = "idle"
  /\ CaptureSnapshot("snap")

\* tools/sync.py::sweep(): refuses approved deletion if local or remote is dirty.
SweepConflict ==
  /\ syncPc = "snap"
  /\ snapDrop = TRUE
  /\ SweepDirty(disk, snapDoc, base)
  /\ conflictInRun' = TRUE
  /\ syncPc' = "after_sweep"
  /\ UNCHANGED <<disk, base, doc, prevMd, landed, subOk, dropSub,
                 snapDoc, snapLanded, snapSubOk, snapDrop, approvalChanged, goneInRun, ghostVars>>

\* A newly approved deletion between list and drop changes subsHash. --mine first
\* rejects the approved deletion requests in its own snapshot.
StartDrop(pc) ==
  IF snapDrop = (dropSub = "approved") /\ snapSubOk = subOk THEN
    /\ syncPc' = pc
    /\ dropSub' = IF pc = "drop_mine" /\ snapDrop THEN "none" ELSE dropSub
    /\ UNCHANGED <<disk, base, doc, prevMd, landed, subOk, snapVars, ghostVars>>
  ELSE AbortSync

SweepStartDrop ==
  /\ syncPc = "snap"
  /\ snapDrop
  /\ ~SweepDirty(disk, snapDoc, base)
  /\ StartDrop("drop_sweep")

DropAllowed == CasAllows(snapDoc) /\ ~approvalChanged

DropConflict ==
  /\ Dropping
  /\ ~DropAllowed
  /\ AbortSync

\* Timeout or interruption rolls back every approval, the clock and the document.
DropInterrupted ==
  /\ Dropping
  /\ DropAllowed
  /\ AbortSync

DropCommit ==
  /\ Dropping
  /\ DropAllowed
  /\ silentOverwrite' = (silentOverwrite \/
       (IF syncPc = "drop_mine" THEN TakeMineOverwritesUnseen ELSE SyncWriteOverwritesUnseen(snapDoc)))
  /\ doc' = NONE
  /\ prevMd' = NONE
  /\ landed' = NONE
  /\ subOk' = NONE
  /\ dropSub' = IF syncPc = "drop_sweep" THEN "none" ELSE dropSub
  /\ sweptClean' = (disk = NONE)
  /\ syncPc' = IF syncPc = "drop_sweep" THEN "drop_subs_done" ELSE "drop_committed"
  /\ UNCHANGED <<disk, base, snapVars, unilateralLocalDel>>

DropAck ==
  /\ syncPc = "drop_committed"
  /\ base' = NONE
  /\ ResetSync
  /\ UNCHANGED <<disk, doc, prevMd, landed, subOk, dropSub, ghostVars>>

DropLostAck ==
  /\ syncPc = "drop_committed"
  /\ AbortSync

\* tools/sync.py::sweep(): deletes local file and pops baseline entry.
SweepRemoveLocal ==
  /\ syncPc = "drop_subs_done"
  /\ unilateralLocalDel' = (unilateralLocalDel \/ (disk # NONE /\ (base = NONE \/ disk # base)))
  /\ disk' = NONE
  /\ base' = NONE
  /\ goneInRun' = TRUE
  /\ sweptClean' = TRUE
  /\ syncPc' = "after_sweep"
  /\ UNCHANGED <<doc, prevMd, landed, subOk, dropSub,
                 snapDoc, snapLanded, snapSubOk, snapDrop, approvalChanged, conflictInRun, silentOverwrite>>

\* Crash window between routes/builds.js::drop returning and tools/sync.py::sweep() os.remove.
SweepCrashBeforeLocal ==
  /\ syncPc = "drop_subs_done"
  /\ AbortSync

\* tools/sync.py::sweep(): no approved deletion request for this doc.
SweepSkip ==
  /\ syncPc = "snap"
  /\ snapDrop = FALSE
  /\ syncPc' = "after_sweep"
  /\ UNCHANGED <<disk, base, doc, prevMd, landed, subOk, dropSub, snapVars, ghostVars>>

\* tools/sync.py::sync() / ::land(): writes approved create subs, then if pull/stuck/conflict
\* needs remote bodies (r # NONE), sync() performs a second pull(heads=0) round-trip
\* and filters out goneInRun before re-planning.
SyncFetchBodies ==
  /\ syncPc = "after_sweep"
  /\ LET landedDisk ==
           IF snapSubOk # NONE /\ ~goneInRun /\ ~conflictInRun /\ disk = NONE /\ base = NONE
           THEN snapSubOk ELSE disk
         r == IF goneInRun THEN NONE ELSE snapDoc
         needBodies == r # NONE /\ (conflictInRun \/ Plan(landedDisk, r, base) \in {"pull", "stuck"})
     IN  /\ needBodies
         /\ disk' = landedDisk
         /\ snapDoc' = IF goneInRun THEN NONE ELSE doc
         /\ snapLanded' = IF goneInRun THEN NONE ELSE landed
         /\ syncPc' = "bodies_fetched"
         /\ UNCHANGED <<base, doc, prevMd, landed, subOk, dropSub,
                        snapSubOk, snapDrop, approvalChanged, goneInRun, conflictInRun, ghostVars>>

\* tools/sync.py::sync(): reconcile same / push / drop / stuck / conflict-skip without pulling.
LandAndFinishNoPull ==
  /\ syncPc \in {"after_sweep", "bodies_fetched"}
  /\ LET landedDisk ==
           IF syncPc = "after_sweep" /\ snapSubOk # NONE /\ ~goneInRun /\ ~conflictInRun /\ disk = NONE /\ base = NONE
           THEN snapSubOk ELSE disk
         r == IF goneInRun THEN NONE ELSE snapDoc
         act == IF conflictInRun THEN "skip" ELSE Plan(landedDisk, r, base)
         needBodies == syncPc = "after_sweep" /\ r # NONE /\ (conflictInRun \/ act \in {"pull", "stuck"})
     IN  /\ ~needBodies
         /\ act # "pull"
         /\ CASE act = "skip" \/ act = "stuck" ->
                AbortKeepDisk(landedDisk)
            [] act = "same" ->
                \* Both missing with an old baseline and approvals is a conflict, not a prune.
                IF landedDisk = NONE /\ base # NONE /\ snapSubOk # NONE THEN
                  AbortKeepDisk(landedDisk)
                ELSE IF landedDisk # NONE /\ snapLanded # landedDisk THEN
                  \* tools/sync.py::sync() -> routes/edits.js::landed() updates landed & clears prevMd
                  IF doc # NONE THEN
                    /\ disk' = landedDisk
                    /\ prevMd' = NONE
                    /\ landed' = landedDisk
                    /\ base' = landedDisk
                    /\ ResetSync
                    /\ UNCHANGED <<doc, subOk, dropSub, ghostVars>>
                  ELSE
                    AbortKeepDisk(landedDisk)
                ELSE
                  /\ disk' = landedDisk
                  /\ base' = landedDisk
                  /\ ResetSync
                  /\ UNCHANGED <<doc, prevMd, landed, subOk, dropSub, ghostVars>>
            [] act = "push" ->
                \* tools/sync.py::sync() -> routes/edits.js::push() CAS with baseHash=r, clears prevMd
                IF CasAllows(r) THEN
                  /\ silentOverwrite' = (silentOverwrite \/ SyncWriteOverwritesUnseen(r))
                  /\ disk' = landedDisk
                  /\ doc' = landedDisk
                  /\ prevMd' = NONE
                  /\ landed' = landedDisk
                  /\ base' = landedDisk
                  /\ ResetSync
                  /\ UNCHANGED <<subOk, dropSub, sweptClean, unilateralLocalDel>>
                ELSE
                  AbortKeepDisk(landedDisk)
            [] act = "drop" -> StartDrop("drop_local")

\* tools/sync.py::sync(): pull writes remote body to disk.
LandAndPullWriteDisk ==
  /\ syncPc = "bodies_fetched"
  /\ ~conflictInRun
  /\ LET r == IF goneInRun THEN NONE ELSE snapDoc
     IN  /\ Plan(disk, r, base) = "pull"
         /\ disk' = r
         /\ syncPc' = "pulled_disk"
         /\ UNCHANGED <<base, doc, prevMd, landed, subOk, dropSub, snapVars, ghostVars>>

\* tools/sync.py::sync(): if landed differed, call routes/edits.js::landed() (clears prevMd), then save base.
PullCommitLanded ==
  /\ syncPc = "pulled_disk"
  /\ IF snapLanded # disk THEN
       IF doc # NONE THEN
         /\ prevMd' = NONE
         /\ landed' = disk
         /\ base' = disk
         /\ ResetSync
         /\ UNCHANGED <<disk, doc, subOk, dropSub, ghostVars>>
       ELSE
         AbortSync
     ELSE
       /\ base' = disk
       /\ ResetSync
       /\ UNCHANGED <<disk, doc, prevMd, landed, subOk, dropSub, ghostVars>>

\* ── Conflict resolution: tools/sync.py::take_docs(ids, mine=True) ──
\* Loads heads snapshot (md and prevMd stripped), marks approved drop ok=-1,
\* drops remote with baseHash when disk=NONE, or pushes with baseHash otherwise.

OrphanApproval == disk = NONE /\ doc = NONE /\ base # NONE /\ subOk # NONE

\* --theirs first creates the missing doc with empty CAS, then writes disk and base.
TakeTheirsApproval ==
  /\ syncPc = "idle"
  /\ OrphanApproval
  /\ dropSub # "approved"
  /\ CasAllows(NONE)
  /\ doc' = subOk
  /\ landed' = subOk
  /\ prevMd' = NONE
  /\ snapSubOk' = subOk
  /\ syncPc' = "restore_doc"
  /\ sweptClean' = FALSE
  /\ UNCHANGED <<disk, base, subOk, dropSub, snapDoc, snapLanded, snapDrop, approvalChanged,
                 goneInRun, conflictInRun, silentOverwrite, unilateralLocalDel>>

TakeTheirsFinish ==
  /\ syncPc = "restore_doc"
  /\ disk' = snapSubOk
  /\ base' = snapSubOk
  /\ ResetSync
  /\ UNCHANGED <<doc, prevMd, landed, subOk, dropSub, ghostVars>>

TakeTheirsInterrupted ==
  /\ syncPc = "restore_doc"
  /\ AbortSync

TakeMineLoad ==
  /\ syncPc = "idle"
  /\ \/ OrphanApproval
     \/ Plan(disk, doc, base) = "stuck"
     \/ (dropSub = "approved" /\ SweepDirty(disk, doc, base))
  /\ CaptureSnapshot("take_mine_loaded")

\* tools/sync.py::take_docs() -> routes/edits.js::push() CAS with baseHash=snapDoc.
TakeMineSend ==
  /\ syncPc = "take_mine_loaded"
  /\ disk # NONE
  /\ IF CasAllows(snapDoc) THEN
       /\ dropSub' = IF snapDrop THEN "none" ELSE dropSub
       /\ silentOverwrite' = (silentOverwrite \/ TakeMineOverwritesUnseen)
       /\ doc' = disk
       /\ prevMd' = NONE
       /\ landed' = disk
       /\ base' = disk
       /\ ResetSync
       /\ UNCHANGED <<disk, subOk, sweptClean, unilateralLocalDel>>
     ELSE
       AbortTakeMine

\* tools/sync.py::take_docs() -> routes/builds.js::drop() CAS with baseHash=snapDoc.
TakeMineDrop ==
  /\ syncPc = "take_mine_loaded"
  /\ disk = NONE
  /\ StartDrop("drop_mine")

Next ==
  \/ EditorBsave
  \/ EditorApproveUpdate
  \/ EditorBdiscard
  \/ EditorBdrop
  \/ EditorApproveDrop
  \/ EditorWithdrawDrop
  \/ LocalEdit
  \/ LocalDelete
  \/ SyncSnapshot
  \/ SweepConflict
  \/ SweepStartDrop
  \/ DropConflict
  \/ DropInterrupted
  \/ DropCommit
  \/ DropAck
  \/ DropLostAck
  \/ SweepRemoveLocal
  \/ SweepCrashBeforeLocal
  \/ SweepSkip
  \/ SyncFetchBodies
  \/ LandAndFinishNoPull
  \/ LandAndPullWriteDisk
  \/ PullCommitLanded
  \/ TakeTheirsApproval
  \/ TakeTheirsFinish
  \/ TakeTheirsInterrupted
  \/ TakeMineLoad
  \/ TakeMineSend
  \/ TakeMineDrop

Spec == Init /\ [][Next]_vars

\* ── Safety Invariants ──

TypeOK ==
  /\ disk \in Versions
  /\ base \in Versions
  /\ doc \in Versions
  /\ prevMd \in Versions
  /\ landed \in Versions
  /\ subOk \in Versions
  /\ approvalChanged \in BOOLEAN
  /\ dropSub \in {"none", "pending", "approved"}
  /\ syncPc \in {"idle", "snap", "drop_sweep", "drop_local", "drop_mine",
                 "drop_subs_done", "drop_committed", "after_sweep",
                 "bodies_fetched", "pulled_disk", "take_mine_loaded", "restore_doc"}

NoDeleteResurrection ==
  sweptClean => (disk = NONE /\ doc = NONE /\ (subOk = NONE \/ base # NONE))

DropCommitConsistent ==
  syncPc \in {"drop_subs_done", "drop_committed"} =>
    (doc = NONE /\ subOk = NONE /\ ~approvalChanged)

NoSilentOverwrite ==
  ~silentOverwrite

NoUnilateralLocalDelete ==
  ~unilateralLocalDel

LandedConsistentAtSteadyState ==
  (syncPc = "idle" /\ disk # NONE /\ disk = doc /\ doc = base) => landed = doc

PrevMdMatchesLanded ==
  (prevMd # NONE) => (doc # NONE /\ landed = prevMd)

=============================================================================
