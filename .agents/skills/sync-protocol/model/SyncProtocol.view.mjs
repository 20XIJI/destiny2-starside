export const title = "Starside Sync and Build Lifecycle Protocol";

const deletionFailure = (v) => {
  if (v.sweptClean && v.disk !== "NONE") return "Deleted build resurrected on disk";
  if (v.sweptClean && v.doc !== "NONE") return "Deleted build republished";
  if (v.sweptClean && v.subOk !== "NONE" && v.base === "NONE") return "Stale approval unblocked";
  if (["drop_subs_done", "drop_committed"].includes(v.syncPc)) {
    if (v.approvalChanged) return "Deletion committed despite a changed approval";
    if (v.doc !== "NONE" || v.subOk !== "NONE") return "Partial deletion committed";
  }
  return null;
};

const brokenRevert = (v) =>
  (v.prevMd !== "NONE" && (v.doc === "NONE" || v.landed !== v.prevMd)) ||
  (v.doc !== "NONE" && v.landed !== "NONE" && v.doc !== v.landed && v.prevMd !== v.landed);

export const state = (v) => {
  if (v.silentOverwrite) return "Unseen remote edit overwritten";
  const failure = deletionFailure(v);
  if (failure) return failure;
  if (brokenRevert(v)) return "Missing or stale revert snapshot";
  if (v.syncPc === "idle") {
    if (v.disk === "NONE" && v.doc !== "NONE" && v.landed === "NONE") {
      return v.base === "NONE" ? "Awaiting first local copy" : "Interrupted restore: choose a side";
    }
    if (v.disk === "NONE" && v.doc === "NONE") {
      if (v.subOk !== "NONE") return v.base === "NONE" ? "Approved, awaiting publication" : "Old interruption: choose cleanup or restore";
      return v.base === "NONE" ? "Deleted cleanly" : "Deleted, baseline still pending";
    }
    if (v.disk === v.doc && v.doc === v.base) {
      return v.landed === v.doc ? "Synced steady state" : "Synced but landed flag stale";
    }
    if (v.dropSub === "approved") return "Deletion approved (pending sweep)";
    if (v.disk !== v.base && v.doc !== v.base) return "Diverged (conflict)";
    if (v.disk !== v.base) return "Local change pending sync";
    if (v.doc !== v.base) return "Remote edit pending sync";
    return "Partial state (idle)";
  }
  if (v.syncPc === "snap") return v.snapDrop ? "Sync: sweeping approved delete" : "Sync: snapshot taken";
  if (["drop_sweep", "drop_local", "drop_mine"].includes(v.syncPc)) {
    return v.approvalChanged ? "Delete: approvals changed" : "Delete: snapshot ready";
  }
  if (v.syncPc === "created") return "Created remotely, disk and baseline pending";
  if (v.syncPc === "drop_committed") return "Deleted remotely, awaiting acknowledgement";
  if (v.syncPc === "drop_subs_done") return "Sync: remote doc and subs deleted (local file left)";
  if (v.syncPc === "after_sweep") return "Sync: ready to land and reconcile";
  if (v.syncPc === "bodies_fetched") return "Sync: remote bodies fetched";
  if (v.syncPc === "pulled_disk") return "Sync: pulled remote to disk (landed pending)";
  if (v.syncPc === "take_mine_loaded") return "Operator: --mine snapshot loaded";
  return v.syncPc;
};

export const step = (action) => {
  switch (action) {
    case "EditorBsave": return "editor saves remote build";
    case "EditorBdiscard": return "editor discards unlanded remote edits";
    case "EditorBdrop": return "editor requests build deletion";
    case "EditorApproveDrop": return "reviewer approves deletion";
    case "EditorApproveUpdate": return "reviewer approves a revision";
    case "EditorWithdrawDrop": return "reviewer withdraws deletion";
    case "LocalEdit": return "author edits local file";
    case "LocalDelete": return "author deletes local file";
    case "SyncSnapshot": return "sync pulls remote snapshot";
    case "SweepConflict": return "sweep flags dirty conflict";
    case "SweepStartDrop": return "sweep starts cleanup";
    case "DropConflict": return "reject changed approvals or document";
    case "DropInterrupted": return "roll back interrupted cleanup";
    case "DropCommit": return "delete document and all approvals together";
    case "DropAck": return "clear baseline on acknowledgement";
    case "DropLostAck": return "lose acknowledgement before clearing baseline";
    case "SweepRemoveLocal": return "sweep removes local file";
    case "SweepCrashBeforeLocal": return "crash before local delete";
    case "SweepSkip": return "sweep has no deletion";
    case "SyncFetchBodies": return "sync fetches full remote bodies";
    case "LandAndFinishNoPull": return "reconcile (same/push/drop/stuck)";
    case "LandAndPullWriteDisk": return "pull writes remote to disk";
    case "PullCommitLanded": return "confirm disk version and preserve its body if the remote changed";
    case "TakeTheirsApproval": return "operator accepts latest approval";
    case "TakeTheirsRetry": return "operator restores the current remote file";
    case "LandApproval": return "publish approved submission";
    case "FinishPublication": return "write approved file and baseline";
    case "InterruptPublication": return "interrupt after creating the document";
    case "TakeMineLoad": return "operator starts --mine";
    case "TakeMineSend": return "operator pushes --mine (CAS)";
    case "TakeMineDrop": return "operator drops --mine (CAS)";
    default: return action;
  }
};

export const group = (v) => {
  if (
    v.silentOverwrite ||
    deletionFailure(v) ||
    brokenRevert(v)
  ) {
    return "broken";
  }
  if (v.syncPc !== "idle") return "inflight";
  if (v.disk === "NONE" && v.doc === "NONE") return v.subOk === "NONE" ? "deleted" : "dirty";
  if (v.disk === v.doc && v.doc === v.base) return "steady";
  return "dirty";
};

export const colors = {
  steady: "teal",
  dirty: "blue",
  inflight: "yellow",
  deleted: "tan",
  broken: "pink",
};
