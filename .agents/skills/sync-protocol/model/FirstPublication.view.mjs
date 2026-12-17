export const title = "First build publication";

export const state = (v) => {
  if (v.rival && v.doc !== "other") return "Overwrote another publisher";
  if (v.doc === "canonical" && (!v.sub.ok || v.sub.drop || v.sub.target !== "x" || v.sub.hash !== "raw")) {
    return "Published without approval";
  }
  if (v.baselineUpdated) return "Baseline updated";
  if (v.phase === "written") return "Written to disk";
  if (v.disk) return "Wrote before confirmation";
  if (v.phase === "created") return "Published online";
  if (v.phase === "conflict") return "Rejected, disk untouched";
  if (v.rival) return "Target already exists";
  if (v.sub.drop) return "Wrong submission type";
  if (!v.sub.ok) return "Approval withdrawn";
  if (v.sub.target !== "x" || v.sub.hash !== "raw") return "Approval changed";
  return v.withdrawal ? "Withdrawal in progress" : "Approved";
};

const steps = {
  BeginWithdrawal: "reviewer sees an unpublished build",
  Withdraw: "reviewer withdraws approval",
  ChangeApproval: "reviewer changes the text or target",
  DeleteWithdrawn: "remove the withdrawn submission",
  CompetingCreate: "another publisher creates the document",
  WriteLocal: "save the approved file",
  UpdateBaseline: "record the local hash",
  Done: "finish",
};
export const step = (action, from, to) => action === "Push"
  ? (to.phase === "created" ? "create the document" : "refuse the publication")
  : steps[action];
