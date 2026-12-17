export const title = "Build confirmations and discard";

export const state = (v) => {
  if (v.fault === "restored superseded body") return `Restored ${v.doc} instead of ${v.lastCompleted}`;
  if (v.fault === "late receipt") return `Late receipt, online ${v.doc}, revert point ${v.landed}, disk ${v.lastCompleted}`;
  if (v.fault) return v.fault;
  const pending = v.receipts.length ? `, ${v.receipts.length} waiting` : "";
  const review = v.review.baseHash ? `, reviewed ${v.review.baseHash} to ${v.review.baseLanded}` : "";
  const disk = v.landed ? `confirmed ${v.landed}` : "unconfirmed";
  return `Online ${v.doc}, ${disk} (${v.version || "legacy"})${pending}${review}`;
};

export const step = (action, from, to) => {
  switch (action) {
    case "Edit": return `editor saves ${to.doc}`;
    case "Pull": return `write ${from.doc} to disk and baseline`;
    case "Push": return `publish ${to.doc} from disk`;
    case "Recreate": return `delete and recreate as ${to.doc}`;
    case "Confirm":
      if (to.commits === from.commits) return "reject confirmation";
      return to.version === from.version ? `finish ${to.landed} without refreshing the token` : `confirm ${to.landed}`;
    case "Review": return "review the online edit and revert point";
    case "Discard": return to.doc === from.doc ? "reject discard" : `restore ${to.doc}`;
  }
};
