------------------------- MODULE FirstPublication -------------------------
(***************************************************************************
 * land() and --theirs have listed an approved submission, but have not yet
 * sent push(baseHash='', approval={id, hash}, gz=canonical). Keep the raw
 * hash distinct from the normalized body. Model one target and the row read
 * at approval.id. Missing and wrong-kind rows also exercise invalid requests.
 ***************************************************************************)
VARIABLES sub, withdrawal, doc, phase, disk, baselineUpdated, rival
vars == <<sub, withdrawal, doc, phase, disk, baselineUpdated, rival>>

Original == [ok |-> TRUE, drop |-> FALSE, target |-> "x", hash |-> "raw"]
Init ==
  /\ sub \in {Original, [Original EXCEPT !.drop = TRUE]}
  /\ withdrawal = FALSE
  /\ doc = ""
  /\ phase = "listed"
  /\ disk = ""
  /\ baselineUpdated = FALSE
  /\ rival = FALSE

\* A successful preflight does not lock either the approval or the target.
BeginWithdrawal ==
  /\ ~withdrawal /\ doc = "" /\ sub = Original
  /\ withdrawal' = TRUE
  /\ UNCHANGED <<sub, doc, phase, disk, baselineUpdated, rival>>

\* smark(ok=0/-1) re-reads the target inside the verdict transaction.
Withdraw ==
  /\ withdrawal /\ sub = Original
  /\ doc = ""
  /\ sub' = [sub EXCEPT !.ok = FALSE]
  /\ withdrawal' = FALSE
  /\ UNCHANGED <<doc, phase, disk, baselineUpdated, rival>>

ChangeApproval ==
  /\ phase = "listed" /\ doc = "" /\ sub = Original
  /\ sub' \in {[sub EXCEPT !.hash = "edited"], [sub EXCEPT !.target = "y"]}
  /\ UNCHANGED <<withdrawal, doc, phase, disk, baselineUpdated, rival>>

DeleteWithdrawn ==
  /\ ~sub.ok /\ sub.target # ""
  /\ sub' = [ok |-> FALSE, drop |-> FALSE, target |-> "", hash |-> ""]
  /\ UNCHANGED <<withdrawal, doc, phase, disk, baselineUpdated, rival>>

CompetingCreate ==
  /\ phase = "listed" /\ doc = ""
  /\ doc' = "other"
  /\ rival' = TRUE
  /\ UNCHANGED <<sub, withdrawal, phase, disk, baselineUpdated>>

\* The transaction reads both rows. A rejected request has no local side effects.
Push ==
  /\ phase = "listed"
  /\ IF doc = "" /\ sub.ok /\ ~sub.drop /\ sub.target = "x" /\ sub.hash = "raw"
       THEN /\ doc' = "canonical" /\ phase' = "created"
       ELSE /\ UNCHANGED doc /\ phase' = "conflict"
  /\ UNCHANGED <<sub, withdrawal, disk, baselineUpdated, rival>>

WriteLocal ==
  /\ phase = "created"
  /\ disk' = "canonical"
  /\ phase' = "written"
  /\ UNCHANGED <<sub, withdrawal, doc, baselineUpdated, rival>>

UpdateBaseline ==
  /\ phase = "written"
  /\ baselineUpdated' = TRUE
  /\ UNCHANGED <<sub, withdrawal, doc, phase, disk, rival>>

Done == phase \in {"written", "conflict"} /\ UNCHANGED vars
Next == BeginWithdrawal \/ Withdraw \/ ChangeApproval \/ DeleteWithdrawn
        \/ CompetingCreate \/ Push \/ WriteLocal \/ UpdateBaseline \/ Done
Spec == Init /\ [][Next]_vars

OnlyApprovedPublication == doc = "canonical" => sub = Original
AcceptCurrentApproval == phase = "conflict" => (rival \/ sub # Original)
NoCompetingOverwrite == rival => doc = "other"
LocalAfterCommit ==
  IF phase = "written" THEN disk = "canonical" /\ doc = disk
  ELSE disk = "" /\ ~baselineUpdated
=============================================================================
