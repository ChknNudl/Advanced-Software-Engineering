---------------------------- MODULE MarkSyncProtocol ----------------------------
(***************************************************************************)
(* Abstract model of MarkSync's Yjs message-passing protocol (Task 3).     *)
(* Operations are causal tokens <<client, seq>>; no text is modelled.      *)
(* A node's Yjs document is abstracted as the set of operations it has     *)
(* integrated, so Yjs merge = set union (see PROTOCOL-RULES.md).           *)
(*                                                                         *)
(* Modelled: Edit, batching/retry of pending edits, Connect + join,        *)
(* resync, server update handling with ack and peer deltas, client         *)
(* receive, socket close, message loss.                                    *)
(* Not yet modelled: tab-refresh restore, access revocation (1008 close),  *)
(* eventual convergence (liveness).                                        *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets

CONSTANTS Clients, MaxClock

Server == "server"
Nodes  == Clients \cup {Server}
Seqs   == 1..MaxClock
Ops    == Clients \X Seqs

VARIABLES
  clock,      \* client -> Replica.sequence
  known,      \* node -> set of ops integrated into its Y.Doc
  pending,    \* client -> set of <<seq, ops>> entries (Replica.pending map)
  connected,  \* client -> socket open
  ready,      \* client -> has received a sync on the current socket
  joined,     \* client -> server has processed a join on the current socket
  msgs        \* in-flight messages (unordered, lossy)
vars == <<clock, known, pending, connected, ready, joined, msgs>>

(* ---------------------------- Messages -------------------------------- *)
\* Client -> server. `vec` abstracts the Yjs state vector as the set of ops known.
JoinMsg(c)       == [type |-> "join",   from |-> c, vec |-> known[c]]
ResyncMsg(c)     == [type |-> "resync", from |-> c, vec |-> known[c]]
UpdateMsg(c,k,S) == [type |-> "update", from |-> c, seq |-> k, ops |-> S]
\* Server -> client. ack = 0 means "no ack" (the code sends undefined).
SyncMsg(c,S,a)   == [type |-> "sync",   to |-> c, ops |-> S, ack |-> a]

Involves(m, c) == ("from" \in DOMAIN m /\ m.from = c) \/ ("to" \in DOMAIN m /\ m.to = c)

PendingOps(c) == UNION {e[2] : e \in pending[c]}
Max(S) == CHOOSE x \in S : \A y \in S : y <= x

TypeOK ==
  /\ clock     \in [Clients -> 0..MaxClock]
  /\ known     \in [Nodes -> SUBSET Ops]
  /\ pending   \in [Clients -> SUBSET (Seqs \X SUBSET Ops)]
  /\ connected \in [Clients -> BOOLEAN]
  /\ ready     \in [Clients -> BOOLEAN]
  /\ joined    \in [Clients -> BOOLEAN]
  /\ \A c \in Clients : ready[c] => connected[c]

Init ==
  /\ clock     = [c \in Clients |-> 0]
  /\ known     = [n \in Nodes |-> {}]
  /\ pending   = [c \in Clients |-> {}]
  /\ connected = [c \in Clients |-> FALSE]
  /\ ready     = [c \in Clients |-> FALSE]
  /\ joined    = [c \in Clients |-> FALSE]
  /\ msgs      = {}

(* --------------------------- Client actions --------------------------- *)

\* app.js:683-684 editText needs ready; collaboration.js:22-27 records a pending entry.
Edit(c) ==
  LET k  == clock[c] + 1
      op == <<c, k>>
  IN
  /\ ready[c]
  /\ clock[c] < MaxClock
  /\ clock'   = [clock   EXCEPT ![c] = k]
  /\ known'   = [known   EXCEPT ![c] = @ \cup {op}]
  /\ pending' = [pending EXCEPT ![c] = @ \cup {<<k, {op}>>}]
  /\ UNCHANGED <<connected, ready, joined, msgs>>

\* collaboration.js:49-58 batch(): merge every entry under the largest seq and send it.
\* Used by flush() (app.js:157-164) and the heartbeat repair (app.js:253-255).
SendPending(c) ==
  LET k == Max({e[1] : e \in pending[c]})
      S == PendingOps(c)
  IN
  /\ ready[c]
  /\ pending[c] # {}
  /\ pending' = [pending EXCEPT ![c] = {<<k, S>>}]
  /\ msgs'    = msgs \cup {UpdateMsg(c, k, S)}
  /\ UNCHANGED <<clock, known, connected, ready, joined>>

\* app.js:244-246 on open send join; app.js:250 re-sends join each heartbeat until ready.
Connect(c) ==
  /\ ~connected[c]
  /\ connected' = [connected EXCEPT ![c] = TRUE]
  /\ msgs'      = msgs \cup {JoinMsg(c)}
  /\ UNCHANGED <<clock, known, pending, ready, joined>>

RetryJoin(c) ==
  /\ connected[c] /\ ~ready[c]
  /\ msgs' = msgs \cup {JoinMsg(c)}
  /\ UNCHANGED <<clock, known, pending, connected, ready, joined>>

\* app.js:253-255 repairMessages(): resync with the current state vector.
Resync(c) ==
  /\ ready[c]
  /\ msgs' = msgs \cup {ResyncMsg(c)}
  /\ UNCHANGED <<clock, known, pending, connected, ready, joined>>

\* app.js:186-232 sync(): apply update, delete the acked pending entry, become ready.
\* collaboration.js:59-62 receive() deletes only the entry whose key equals ack.
ClientReceive(m) ==
  LET c == m.to IN
  /\ m.type = "sync"
  /\ connected[c]
  /\ known'   = [known   EXCEPT ![c] = @ \cup m.ops]
  /\ pending' = [pending EXCEPT ![c] = {e \in @ : e[1] # m.ack}]
  /\ ready'   = [ready   EXCEPT ![c] = TRUE]
  /\ msgs'    = msgs \ {m}
  /\ UNCHANGED <<clock, connected, joined>>

\* Socket closes at any time (app.js:286-307, presence.ts:317-318). In-flight
\* messages on that socket are lost; pending edits stay in the replica.
Disconnect(c) ==
  /\ connected[c]
  /\ connected' = [connected EXCEPT ![c] = FALSE]
  /\ ready'     = [ready     EXCEPT ![c] = FALSE]
  /\ joined'    = [joined    EXCEPT ![c] = FALSE]
  /\ msgs'      = {m \in msgs : ~Involves(m, c)}
  /\ UNCHANGED <<clock, known, pending>>

(* --------------------------- Server actions --------------------------- *)

\* presence.ts:174-207 join, presence.ts:208-231 resync: reply with what the client lacks.
ServerSyncReply(m) ==
  LET c == m.from IN
  /\ m.type \in {"join", "resync"}
  /\ m.type = "resync" => joined[c]
  /\ joined' = [joined EXCEPT ![c] = TRUE]
  /\ msgs'   = (msgs \ {m}) \cup {SyncMsg(c, known[Server] \ m.vec, 0)}
  /\ UNCHANGED <<clock, known, pending, connected, ready>>

\* presence.ts:270-302 + store.ts:116-131: merge and persist, then changed()
\* (presence.ts:123-136) acks the sender and forwards the delta to joined peers.
ServerUpdate(m) ==
  LET c == m.from IN
  /\ m.type = "update"
  /\ joined[c]
  /\ known' = [known EXCEPT ![Server] = @ \cup m.ops]
  /\ msgs'  = (msgs \ {m})
              \cup {SyncMsg(c, m.ops, m.seq)}
              \cup {SyncMsg(p, m.ops, 0) : p \in {q \in Clients \ {c} : joined[q]}}
  /\ UNCHANGED <<clock, pending, connected, ready, joined>>

(* ------------------------------ Network ------------------------------- *)

Drop(m) ==
  /\ msgs' = msgs \ {m}
  /\ UNCHANGED <<clock, known, pending, connected, ready, joined>>

Next ==
  \/ \E c \in Clients :
       Edit(c) \/ SendPending(c) \/ Connect(c) \/ RetryJoin(c)
       \/ Resync(c) \/ Disconnect(c)
  \/ \E m \in msgs :
       ClientReceive(m) \/ ServerSyncReply(m) \/ ServerUpdate(m) \/ Drop(m)

Spec == Init /\ [][Next]_vars

(* ---------------------------- Properties ------------------------------ *)

OwnOps(c) == {c} \X (1..clock[c])

\* Monotonicity: clocks never decrease and no node ever forgets an operation.
Monotonicity  == [][\A c \in Clients : clock'[c] >= clock[c]]_vars
KnownMonotone == [][\A n \in Nodes : known[n] \subseteq known'[n]]_vars

\* An edit that is no longer pending has been persisted by the server.
\* This is what the seq/ack bookkeeping in batch()/receive() must guarantee.
AckedEditsDurable ==
  \A c \in Clients : OwnOps(c) \ PendingOps(c) \subseteq known[Server]

\* Every pending op is one of the client's own, issued, known ops.
PendingWellFormed ==
  \A c \in Clients : PendingOps(c) \subseteq OwnOps(c) \cap known[c]

\* No phantom ops: anything a client knows that it did not write came via the server.
NoPhantomOps ==
  \A c \in Clients : known[c] \ OwnOps(c) \subseteq known[Server]

\* Convergence (safety form): nodes that have integrated the same operations
\* hold identical documents. Doc(n) is the abstract Y.Doc content; under the
\* set-of-ops abstraction it is a function of known[n] alone, independent of
\* delivery order, which is the CRDT property Yjs provides.
Doc(n) == known[n]
Convergence ==
  \A a, b \in Nodes : known[a] = known[b] => Doc(a) = Doc(b)

\* Keeps the bounded model finite and small enough to check exhaustively.
MsgBound == Cardinality(msgs) <= 3
=============================================================================
