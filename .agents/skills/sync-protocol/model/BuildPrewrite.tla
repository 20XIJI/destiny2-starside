-------------------------- MODULE BuildPrewrite --------------------------
EXTENDS Naturals

\* Missing file, old baseline A. Start after approval creation or with an
\* existing unnormalized document. "raw" is A without its final newline.
VARIABLES phase, doc, landed, prevMd, landingPending, version, observed, confirmed, staleWrite
vars == <<phase, doc, landed, prevMd, landingPending, version, observed, confirmed, staleWrite>>

Init ==
  /\ \/ (phase = "created" /\ doc = "A" /\ landed = "" /\ landingPending = TRUE)
     \/ (phase = "existing" /\ doc = "raw" /\ landed \in {"A", "B", "raw"} /\ landingPending = FALSE)
  /\ prevMd = IF doc = landed THEN "" ELSE landed
  /\ confirmed = landed  \* observer: last completed disk version
  /\ version = 1
  /\ observed = version
  /\ staleWrite = FALSE

Revision(body) ==
  /\ doc' = body
  /\ prevMd' = IF body = landed THEN "" ELSE IF doc = landed THEN doc ELSE prevMd

Edit ==
  /\ phase \notin {"dropped", "done"}
  /\ \E body \in {"raw", "B"} : Revision(body)
  /\ UNCHANGED <<phase, landed, landingPending, version, observed, confirmed, staleWrite>>

Discard ==
  /\ phase \notin {"dropped", "done"} /\ prevMd # ""
  /\ doc' = prevMd /\ prevMd' = ""
  /\ UNCHANGED <<phase, landed, landingPending, version, observed, confirmed, staleWrite>>

\* --theirs pulls the raw body and token together. One competing receipt may
\* change only the revert point between pull and the normalization request.
ReadRaw ==
  /\ phase \in {"existing", "interrupted"} /\ doc = "raw" /\ version < 4
  /\ phase' = "read" /\ observed' = version
  /\ UNCHANGED <<doc, landed, prevMd, landingPending, version, confirmed, staleWrite>>

CompetingReceipt ==
  /\ phase = "read" /\ version = observed
  /\ version' = version + 1 /\ landingPending' = FALSE
  /\ landed' = doc /\ confirmed' = doc /\ prevMd' = ""
  /\ UNCHANGED <<phase, doc, observed, staleWrite>>

Normalize ==
  /\ phase = "read"
  /\ doc = "raw" /\ version = observed
  /\ Revision("A")
  /\ phase' = "prepared" /\ landingPending' = TRUE
  /\ version' = version + 1 /\ observed' = version'
  /\ staleWrite' = (doc # "raw" \/ version # observed \/ version' = version \/ observed' # version')
  /\ UNCHANGED <<landed, confirmed>>

\* Lost response or failed put(): no local file, old baseline still A.
Interrupt ==
  /\ phase \in {"created", "prepared"}
  /\ phase' = "interrupted"
  /\ UNCHANGED <<doc, landed, prevMd, landingPending, version, observed, confirmed, staleWrite>>

AutoDrop ==
  /\ phase = "interrupted" /\ doc = "A" /\ ~landingPending
  /\ phase' = "dropped"
  /\ UNCHANGED <<doc, landed, prevMd, landingPending, version, observed, confirmed, staleWrite>>

WriteDisk ==
  /\ phase \in {"created", "prepared"}
  /\ phase' = "written"
  /\ UNCHANGED <<doc, landed, prevMd, landingPending, version, observed, confirmed, staleWrite>>

Confirm ==
  /\ phase = "written" /\ version = observed
  /\ phase' = "done" /\ landingPending' = FALSE /\ version' = version + 1
  /\ landed' = "A" /\ confirmed' = "A" /\ prevMd' = IF doc = "A" THEN "" ELSE "A"
  /\ UNCHANGED <<doc, observed, staleWrite>>

Stop == phase \in {"done", "dropped"} /\ UNCHANGED vars
Next == Edit \/ Discard \/ ReadRaw \/ CompetingReceipt \/ Normalize \/ Interrupt
        \/ AutoDrop \/ WriteDisk \/ Confirm \/ Stop
Spec == Init /\ [][Next]_vars

PrewriteMatchesSnapshot == ~staleWrite
NoPrematureLanding == landed = confirmed /\ prevMd = (IF doc = confirmed THEN "" ELSE confirmed)
NoDropAfterInterruption == phase # "dropped"
ConfirmationClearsPending == phase = "done" => ~landingPending
=============================================================================
