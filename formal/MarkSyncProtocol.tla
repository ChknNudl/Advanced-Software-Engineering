---------------------------- MODULE MarkSyncProtocol ----------------------------
(***************************************************************************)
(* Abstract model of MarkSync's Yjs message-passing protocol (Task 3).     *)
(* Operations are causal tokens <<client, seq>>; no text is modelled.      *)
(* A node's Yjs document is abstracted as the set of operations it has     *)
(* integrated, so Yjs merge = set union (see PROTOCOL-RULES.md).           *)
(*                                                                         *)
(* Network: one WebSocket per client, modelled as two FIFO channels        *)
(* (client->server, server->client). A WebSocket runs over TCP, so on an   *)
(* open socket nothing is lost or reordered; everything in flight is lost  *)
(* when the socket closes. (Attempt 1 used an unordered lossy bag; TLC     *)
(* found that this lets a peer integrate op 2 before op 1, which the real  *)
(* system cannot do. See CausalPrefix and PROTOCOL-RULES.md.)              *)
(*                                                                         *)
(* Modelled: Edit, batching/retry of pending edits, Connect + join (with   *)
(* retry), resync, server update handling with ack and peer deltas, client *)
(* receive, socket close (which also covers tab refresh, see rules), and   *)
(* access revocation (1008 close, no reconnect).                           *)
(***************************************************************************)
EXTENDS Naturals, Sequences, FiniteSets, TLC

CONSTANTS Clients, MaxClock, MaxChan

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
  revoked,    \* client -> closed with 1008 (access removed); never reconnects
  toServer,   \* client -> FIFO of messages from that client's socket
  toClient    \* client -> FIFO of messages to that client's socket
vars == <<clock, known, pending, connected, ready, joined, revoked, toServer, toClient>>
chans == <<toServer, toClient>>

(* ---------------------------- Messages -------------------------------- *)
\* Client -> server. `vec` abstracts the Yjs state vector as the set of ops known.
JoinMsg(c)     == [type |-> "join",   vec |-> known[c]]
ResyncMsg(c)   == [type |-> "resync", vec |-> known[c]]
UpdateMsg(k,S) == [type |-> "update", seq |-> k, ops |-> S]
\* Server -> client. ack = 0 means "no ack" (the code sends undefined).
SyncMsg(S,a)   == [type |-> "sync",   ops |-> S, ack |-> a]

PendingOps(c) == UNION {e[2] : e \in pending[c]}
Max(S) == CHOOSE x \in S : \A y \in S : y <= x

\* Client c may put a message on its socket.
CanSend(c) == connected[c] /\ Len(toServer[c]) < MaxChan
Send(c, m) == toServer' = [toServer EXCEPT ![c] = Append(@, m)]

TypeOK ==
  /\ clock     \in [Clients -> 0..MaxClock]
  /\ known     \in [Nodes -> SUBSET Ops]
  /\ pending   \in [Clients -> SUBSET (Seqs \X SUBSET Ops)]
  /\ connected \in [Clients -> BOOLEAN]
  /\ ready     \in [Clients -> BOOLEAN]
  /\ joined    \in [Clients -> BOOLEAN]
  /\ revoked   \in [Clients -> BOOLEAN]
  /\ \A c \in Clients :
       /\ ready[c] => connected[c]
       /\ joined[c] => connected[c]
       /\ revoked[c] => ~connected[c]
       /\ ~connected[c] => toServer[c] = <<>> /\ toClient[c] = <<>>

Init ==
  /\ clock     = [c \in Clients |-> 0]
  /\ known     = [n \in Nodes |-> {}]
  /\ pending   = [c \in Clients |-> {}]
  /\ connected = [c \in Clients |-> FALSE]
  /\ ready     = [c \in Clients |-> FALSE]
  /\ joined    = [c \in Clients |-> FALSE]
  /\ revoked   = [c \in Clients |-> FALSE]
  /\ toServer  = [c \in Clients |-> <<>>]
  /\ toClient  = [c \in Clients |-> <<>>]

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
  /\ UNCHANGED <<connected, ready, joined, revoked, toServer, toClient>>

\* flush() (app.js:157-164), run 120 ms after an edit and on the first sync:
\* collaboration.js:49-58 batch() merges every entry under the largest seq.
SendPending(c) ==
  LET k == Max({e[1] : e \in pending[c]})
      S == PendingOps(c)
  IN
  /\ ready[c] /\ CanSend(c)
  /\ pending[c] # {}
  /\ pending' = [pending EXCEPT ![c] = {<<k, S>>}]
  /\ Send(c, UpdateMsg(k, S))
  /\ UNCHANGED <<clock, known, connected, ready, joined, revoked, toClient>>

\* app.js:244-246: on open, send join.
Connect(c) ==
  /\ ~connected[c] /\ ~revoked[c]
  /\ connected' = [connected EXCEPT ![c] = TRUE]
  /\ toServer'  = [toServer  EXCEPT ![c] = <<JoinMsg(c)>>]
  /\ UNCHANGED <<clock, known, pending, ready, joined, revoked, toClient>>

\* app.js:247-259: every 3 s the heartbeat re-sends join until ready; once
\* ready, repairMessages() (collaboration.js:42-48) batches pending edits into
\* one update and sends it followed by resync{vector}, in the same tick.
Heartbeat(c) ==
  LET k == Max({e[1] : e \in pending[c]})
      S == PendingOps(c)
  IN
  /\ connected[c]
  /\ IF ~ready[c] THEN
       /\ Len(toServer[c]) < MaxChan
       /\ Send(c, JoinMsg(c))
       /\ UNCHANGED pending
     ELSE IF pending[c] = {} THEN
       /\ Len(toServer[c]) < MaxChan
       /\ Send(c, ResyncMsg(c))
       /\ UNCHANGED pending
     ELSE
       /\ Len(toServer[c]) + 2 <= MaxChan
       /\ pending'  = [pending EXCEPT ![c] = {<<k, S>>}]
       /\ toServer' = [toServer EXCEPT ![c] = @ \o <<UpdateMsg(k, S), ResyncMsg(c)>>]
  /\ UNCHANGED <<clock, known, connected, ready, joined, revoked, toClient>>

\* app.js:186-232 sync(): apply update, delete the acked pending entry, become ready.
\* collaboration.js:59-62 receive() deletes only the entry whose key equals ack.
ClientReceive(c) ==
  LET m == Head(toClient[c]) IN
  /\ toClient[c] # <<>>
  /\ known'    = [known    EXCEPT ![c] = @ \cup m.ops]
  /\ pending'  = [pending  EXCEPT ![c] = {e \in @ : e[1] # m.ack}]
  /\ ready'    = [ready    EXCEPT ![c] = TRUE]
  /\ toClient' = [toClient EXCEPT ![c] = Tail(@)]
  /\ UNCHANGED <<clock, connected, joined, revoked, toServer>>

CloseSocket(c) ==
  /\ connected' = [connected EXCEPT ![c] = FALSE]
  /\ ready'     = [ready     EXCEPT ![c] = FALSE]
  /\ joined'    = [joined    EXCEPT ![c] = FALSE]
  /\ toServer'  = [toServer  EXCEPT ![c] = <<>>]
  /\ toClient'  = [toClient  EXCEPT ![c] = <<>>]

\* Socket closes at any time: network failure, server restart or tab refresh
\* (app.js:286-307, presence.ts:317-318). In-flight messages are lost; the
\* replica, including pending edits, survives (in memory, or via RecoveryStore
\* on refresh, which is written synchronously after every change).
Disconnect(c) ==
  /\ connected[c]
  /\ CloseSocket(c)
  /\ UNCHANGED <<clock, known, pending, revoked>>

(* --------------------------- Server actions --------------------------- *)

\* presence.ts:174-207 join, presence.ts:208-231 resync: reply with what the client lacks.
ServerSyncReply(c) ==
  LET m == Head(toServer[c]) IN
  /\ toServer[c] # <<>>
  /\ m.type = "join" \/ (m.type = "resync" /\ joined[c])
  /\ Len(toClient[c]) < MaxChan
  /\ joined'   = [joined   EXCEPT ![c] = TRUE]
  /\ toServer' = [toServer EXCEPT ![c] = Tail(@)]
  /\ toClient' = [toClient EXCEPT ![c] = Append(@, SyncMsg(known[Server] \ m.vec, 0))]
  /\ UNCHANGED <<clock, known, pending, connected, ready, revoked>>

\* presence.ts:270-302 + store.ts:117-131: merge and persist, then changed()
\* (presence.ts:123-136) acks the sender and forwards the delta to every
\* other joined connection.
ServerUpdate(c) ==
  LET m == Head(toServer[c]) IN
  /\ toServer[c] # <<>>
  /\ m.type = "update" /\ joined[c]
  /\ \A p \in Clients : joined[p] => Len(toClient[p]) < MaxChan
  /\ known'    = [known EXCEPT ![Server] = @ \cup m.ops]
  /\ toServer' = [toServer EXCEPT ![c] = Tail(@)]
  /\ toClient' = [p \in Clients |->
                    IF p = c THEN Append(toClient[p], SyncMsg(m.ops, m.seq))
                    ELSE IF joined[p] THEN Append(toClient[p], SyncMsg(m.ops, 0))
                    ELSE toClient[p]]
  /\ UNCHANGED <<clock, pending, connected, ready, joined, revoked>>

\* presence.ts:94-95, 132-133, 339-344: the user's role is removed; the server
\* closes with 1008 and the client does not reconnect (app.js:298-302).
Revoke(c) ==
  /\ connected[c]
  /\ CloseSocket(c)
  /\ revoked' = [revoked EXCEPT ![c] = TRUE]
  /\ UNCHANGED <<clock, known, pending>>

(* ------------------------------ Spec ---------------------------------- *)

ClientStep(c) ==
  \/ Edit(c) \/ SendPending(c) \/ Connect(c) \/ Heartbeat(c) \/ ClientReceive(c)
ServerStep(c) == ServerSyncReply(c) \/ ServerUpdate(c)
Fault(c)      == Disconnect(c) \/ Revoke(c)

Next == \E c \in Clients : ClientStep(c) \/ ServerStep(c) \/ Fault(c)

Spec == Init /\ [][Next]_vars

\* Liveness spec: the protocol's own steps are fair (timers fire, queued
\* messages get processed). Edits, flush() and faults are not: users may stop
\* typing, the heartbeat alone must be enough, and the network may fail at
\* any time.
\* Heartbeat and server steps can be blocked by the MaxChan bound, so they get
\* strong fairness. The real socket never blocks a send, so "enabled
\* infinitely often" is the faithful reading. With weak fairness TLC found a
\* spurious starvation trace: c2's resync loop keeps refilling its channel, so
\* ServerUpdate(c1) is never continuously enabled and c1's update waits for ever.
Fairness ==
  \A c \in Clients :
    /\ WF_vars(Connect(c)) /\ WF_vars(ClientReceive(c))
    /\ SF_vars(Heartbeat(c)) /\ SF_vars(ServerStep(c))
FairSpec == Spec /\ Fairness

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

\* The server only ever reads a resync/update from a joined connection, so
\* the "Invalid event or document" error path (presence.ts:308-314, which
\* would drop the client's ready flag) is unreachable for the shipped client.
RequestsAfterJoin ==
  \A c \in Clients : \A i \in 1..Len(toServer[c]) :
    toServer[c][i].type \in {"resync", "update"} => joined[c]

\* Causal prefix: every node holds each author's ops as a prefix 1..k. This is
\* what makes "set of ops" an exact stand-in for a Yjs state vector, which
\* records only the highest contiguous clock per author.
CausalPrefix ==
  \A n \in Nodes : \A op \in known[n] :
    \A j \in 1..op[2] : <<op[1], j>> \in known[n]

\* Convergence (safety form): nodes that have integrated the same operations
\* hold identical documents. Doc(n) is the abstract Y.Doc content; under the
\* set-of-ops abstraction it is a function of known[n] alone, independent of
\* delivery order, which is the CRDT property Yjs provides.
Doc(n) == known[n]
Convergence ==
  \A a, b \in Nodes : known[a] = known[b] => Doc(a) = Doc(b)

\* Convergence (liveness form): if faults eventually stop, every client that
\* still has access ends up with exactly the server's document and nothing
\* pending, i.e. all its edits are persisted and it has everyone else's.
Converged ==
  \A c \in Clients :
    ~revoked[c] => /\ known[c] = known[Server]
                   /\ pending[c] = {}
FaultsStop == <>[][\A c \in Clients : ~Fault(c)]_vars
EventualConvergence == FaultsStop => <>[]Converged

\* Simulation only (MarkSyncSimulate.cfg, as an ACTION_CONSTRAINT): left alone,
\* a random walk soon revokes every client, after which nothing is enabled and
\* traces end early. Exhaustive runs keep unrestricted revocation.
AtMostOneRevoked == Cardinality({c \in Clients : revoked'[c]}) <= 1

\* Reachability witness (cfg/Witness_3c_m5.cfg): TLC is *expected* to report
\* this as violated. That proves the simulation reaches states where every
\* client has made MaxClock edits, so the brief's bounds are actually exercised.
NotAllEditsMade == ~(\A c \in Clients : clock[c] = MaxClock)

\* Clients are interchangeable, so TLC may treat permuted states as equal
\* (safety checking only; TLC does not support symmetry for liveness).
ClientSymmetry == Permutations(Clients)
=============================================================================
