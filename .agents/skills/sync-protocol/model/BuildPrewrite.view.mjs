export const title = "Restore and normalize a build";

export const state = (v) => {
  if (v.staleWrite) return "Overwrote a changed snapshot";
  if (v.phase === "dropped") return "Deleted the restored build";
  if (v.phase === "done") return "Confirmed on disk";
  if (v.phase === "written") return "Written, awaiting confirmation";
  if (v.phase === "read") return v.doc === "raw" && v.version === v.observed ? "Raw snapshot read" : "Snapshot changed";
  if (v.phase === "created") return "Created from approval";
  if (v.phase === "prepared") return "Normalized remotely";
  if (v.phase === "existing") return "Existing online build";
  return v.doc === "raw" ? "Interrupted, raw edit online" : "Interrupted restore";
};

const steps = {
  Edit: "editor saves a revision",
  Discard: "reviewer restores the previous body",
  ReadRaw: "read the edited body and version",
  CompetingReceipt: "another confirmation arrives",
  Normalize: "prewrite normalized A",
  Interrupt: "lose response or fail to write file",
  AutoDrop: "interpret missing file as deletion",
  WriteDisk: "save A and its baseline",
  Confirm: "confirm A using the new token",
  Stop: "finish",
};
export const step = (action) => steps[action];
