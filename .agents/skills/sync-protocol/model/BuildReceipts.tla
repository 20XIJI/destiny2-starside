-------------------------- MODULE BuildReceipts --------------------------
EXTENDS Naturals, FiniteSets, Sequences

\* One build. Two distinct snapshots can arrive in either order. Three successful
\* version writes suffice for A -> B -> A followed by a delayed receipt.
\* The client observes opaque versions, not the ghost completion count.
\* lastCompleted tracks the last successful disk write independently of
\* docs.landed. An older in-flight write cannot become that body again.
Bodies == {"a", "b", "c"}
Tokens == <<"first", "second", "third">>
VARIABLES doc, landed, prevMd, version, commits, lastCompleted, receipts, review, fault
vars == <<doc, landed, prevMd, version, commits, lastCompleted, receipts, review, fault>>
NoReview == [baseHash |-> "", baseLanded |-> ""]

Init ==
  /\ doc = "a"
  /\ \/ (landed = doc /\ version = "")  \* legacy doc, no token
     \/ (landed = "" /\ version = "created")  \* approval push, not yet confirmed
  /\ prevMd = ""
  /\ commits = 0
  /\ lastCompleted = landed
  /\ receipts = {}
  /\ review = NoReview
  /\ fault = ""

\* bsave or smark(updates=1) changes the body without confirming a disk version.
Edit ==
  /\ doc' \in Bodies \ {doc}
  /\ prevMd' = IF doc' = landed THEN "" ELSE IF doc = landed THEN doc ELSE prevMd
  /\ UNCHANGED <<landed, version, commits, lastCompleted, receipts, review, fault>>

\* fetch() writes disk and baseline before confirmation. A file restored by
\* bdiscard can equal landed while another sync's receipt is still pending.
\* Do not filter those writes out. The serial is an observer, not a wire field.
Pull ==
  /\ commits < Len(Tokens)
  /\ Cardinality(receipts) < 2
  /\ receipts' = receipts \cup {[body |-> doc, baseLandedVersion |-> version, serial |-> commits]}
  /\ UNCHANGED <<doc, landed, prevMd, version, commits, lastCompleted, review, fault>>

\* A successful push after its body CAS also invalidates pending confirmations,
\* even if it publishes the same content as a previous disk version.
Push ==
  /\ commits < Len(Tokens)
  /\ doc' \in Bodies
  /\ landed' = doc'
  /\ lastCompleted' = doc'
  /\ prevMd' = ""
  /\ version' = Tokens[commits + 1]
  /\ commits' = commits + 1
  /\ UNCHANGED <<receipts, review, fault>>

\* A pending update can recreate a deleted id. While it is absent no receipt
\* can commit, so collapse that interval but keep the old in-flight requests.
Recreate ==
  /\ commits < Len(Tokens)
  /\ doc' \in Bodies
  /\ landed' = ""
  /\ lastCompleted' = ""
  /\ prevMd' = ""
  /\ version' = Tokens[commits + 1]
  /\ commits' = commits + 1
  /\ UNCHANGED <<receipts, review, fault>>

\* landed receives a valid compressed snapshot. Only the version is compared:
\* a later online edit must not prevent recording the body actually written.
Confirm ==
  /\ commits < Len(Tokens)
  /\ \E r \in receipts :
       \* Keep a copy if an identical receipt is still in flight.
       /\ receipts' \in {receipts \ {r}, receipts}
       /\ IF version = r.baseLandedVersion
            THEN /\ landed' = r.body
                 /\ prevMd' = IF doc = r.body THEN "" ELSE r.body
                 /\ version' = Tokens[commits + 1]
                 /\ commits' = commits + 1
                 /\ lastCompleted' = IF r.serial = commits THEN r.body ELSE lastCompleted
                 /\ fault' = IF r.serial # commits THEN "late receipt"
                             ELSE IF landed' # r.body THEN "wrong body" ELSE fault
            ELSE /\ UNCHANGED <<landed, prevMd, version, commits, lastCompleted>>
                 /\ fault' = IF r.serial = commits THEN "lost receipt" ELSE fault
  /\ UNCHANGED <<doc, review>>

Review ==
  /\ landed # "" /\ doc # landed
  /\ review' = [baseHash |-> doc, baseLanded |-> landed]
  /\ UNCHANGED <<doc, landed, prevMd, version, commits, lastCompleted, receipts, fault>>

Discard ==
  /\ review # NoReview
  /\ IF landed # "" /\ doc # landed /\ prevMd = landed
        /\ doc = review.baseHash /\ landed = review.baseLanded
       THEN /\ doc' = prevMd
            /\ prevMd' = ""
            /\ fault' = IF doc # review.baseHash THEN "unseen edit"
                        ELSE IF doc' # review.baseLanded THEN "wrong target"
                        ELSE IF doc' # lastCompleted THEN "restored superseded body" ELSE fault
       ELSE UNCHANGED <<doc, prevMd, fault>>
  /\ review' = NoReview
  /\ UNCHANGED <<landed, version, commits, lastCompleted, receipts>>

Next == Edit \/ Pull \/ Push \/ Recreate \/ Confirm \/ Review \/ Discard
Spec == Init /\ [][Next]_vars

NoStaleConfirmation == fault # "late receipt"
AcceptCurrentConfirmation == fault \notin {"lost receipt", "wrong body"}
NoDiscardOfUnseenEdit == fault # "unseen edit"
DiscardToReviewedTarget == fault # "wrong target"
DiscardRestoresCompletedWrite == fault # "restored superseded body"
RevertPointMatchesDisk == prevMd = (IF doc = landed THEN "" ELSE landed)
=============================================================================
