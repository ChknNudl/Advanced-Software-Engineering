# MarkSync sync protocol: plain-English rules

Source for the TLA+ model in `MarkSyncProtocol.tla`. Each rule is written from the code and cites the file/lines it comes from (paths relative to `app/`). Each rule says who acts, when it can happen, and what state changes.

## Participants and state

- **Clients** (browser tabs). Each holds a `Replica` (`public/collaboration.js:12-29`):
  - `sequence`: a local counter, incremented once per local Yjs update → model `clock[c]`.
  - the Y.Doc → model `known[c]`, the set of operations integrated.
  - `pending`: a `Map<seq, update>` of unacknowledged local updates → model `pending[c]`, a set of `<<seq, ops>>` entries.
  - socket open (`socket.readyState === OPEN`) → `connected[c]`; `ready` (`public/app.js:221`, set on the first `sync`) → `ready[c]`.
  - closed with 1008 (access removed) and so never reconnects → `revoked[c]`.
- **Server** (`src/presence.ts`, `src/store.ts`). Holds the persisted Y.Doc (`documents.y_state`) → `known[Server]`, and for each socket a `Connection` whose `document` is set once a join succeeds → `joined[c]`.
- **Network**: one WebSocket per client → two FIFO channels, `toServer[c]` and `toClient[c]`.

## Client rules

1. **Local edit.** Only while `ready` and with edit access (`public/app.js:683-684`; undo/redo `public/app.js:696-697`; formatting toolbar `public/app.js:708-711` → `public/formatting.js:33-45`). The local Yjs update gets `seq = ++sequence` and is stored in `pending` (`public/collaboration.js:22-27`). → `Edit(c)`.
2. **Flush.** 120 ms after an edit and on the first `sync`, `flush()` calls `batch()`. That merges every pending entry into one entry keyed by the largest seq, replaces the map with it, and sends `update{seq, update}` (`public/collaboration.js:49-58`, `public/app.js:157-164`). → `SendPending(c)`. Not fair in the liveness spec: the heartbeat alone must be enough.
3. **Heartbeat** every 3 s (`public/app.js:247-259`). If not `ready`, it resends `join`. If `ready`, `repairMessages()` (`public/collaboration.js:42-48`) batches pending edits and sends that `update` (if any) followed by `resync{vector}`, all in the same timer tick. → `Heartbeat(c)` (one atomic action, as in the code).
4. **Receive sync.** Apply the update (idempotent Yjs merge), then delete *only* the pending entry whose key equals `ack` (`public/collaboration.js:59-62`). Set `ready = true` (`public/app.js:186-232`). → `ClientReceive(c)`.
5. **Reconnect with backoff.** On close: `ready = false`, editor read-only, pending kept. Unless the close code is 1008, reconnect after 1 s, doubling to a maximum of 15 s (`public/app.js:286-307`). On open, send `join{vector}` (`public/app.js:244-246`). → `Disconnect(c)`, `Connect(c)`.
6. **Restore after tab refresh.** `persistRecovery()` writes `{state, pending, sequence}` to sessionStorage *synchronously* on every `status()` call (`public/app.js:58-66, 84`). `status()` runs in the same JS task as every local edit (`public/app.js:311-314`), every received sync (`public/app.js:229`) and every batch (`public/app.js:161, 254`). A refresh can only happen between tasks, so the saved copy always equals the in-memory replica, and `restore()` reinstates exactly that (`public/collaboration.js:142-183`, `public/app.js:426-438`). A refresh *with edits still pending* is therefore the same as `Disconnect(c)` followed by `Connect(c)`, and the model needs no separate action. **Limitation:** the copy is not always kept. `RecoveryStore.save()` *removes* it once nothing is pending and the title is clean (`public/collaboration.js:202-206`), so a refresh after every edit is acknowledged starts a fresh `Replica` with an empty document and `sequence = 0` (`public/collaboration.js:13-17`). That is not `Disconnect` + `Connect` (which would keep `clock[c]` and `known[c]`); it is a new client that joins with an empty state vector. It is safe in the code: the new Y.Doc gets a new Yjs client ID, so its ops never collide with the old ones, and the server echoes `seq` only as the `ack` on the sender's own socket (`src/presence.ts:296-302`), so reused `seq` values cannot remove the wrong pending entry. But the model does not cover it, and `Monotonicity` is only claimed within one page load. (If sessionStorage throws, for example because it is full, the UI warns that recovery is unavailable. That case is out of scope.)

## Server rules

1. **Join** (`src/presence.ts:174-207`): if the user has a role on the document, mark the connection as joined and reply `sync{update = state the client's vector lacks, ack = undefined}` (`src/presence.ts:84-122`). → `ServerSyncReply(c)` with type `join`.
2. **Resync** (`src/presence.ts:208-231`): only for a joined connection; reply the same way. → `ServerSyncReply(c)` with type `resync`.
3. **Update** (`src/presence.ts:270-305`): requires a joined connection and owner/edit role. `store.apply` merges and persists (`src/store.ts:117-131`). Then `changed()` (`src/presence.ts:123-136`) sends the sender `sync{delta, ack = seq}` and every other joined connection `sync{delta}`. → `ServerUpdate(c)`.
4. **Unknown or out-of-order message** (`src/presence.ts:308-314`): replied to with `error`, which makes the client drop `ready`. The model has no action for this. Instead, the invariant `RequestsAfterJoin` proves that the shipped client never sends a resync or update before its join has been processed.
5. **Access removed** (no role at all): the server closes with 1008 the next time it syncs to, or session-checks, that connection (`src/presence.ts:94-95, 132-133, 338-344`). The client does not reconnect (`public/app.js:298-302`). → `Revoke(c)`.
6. **Demoted to read-only**: the role check above only fails when there is no role at all, so a read-only client stays connected and keeps receiving `sync` messages. The server closes with 1008 only if that client sends an `update` (`src/presence.ts:275-281`), and in practice it does not, because `canEdit()` (`public/app.js:32`) gates `flush()` and `repairMessages()`. *Not modelled*: all modelled clients are editors. A demoted client only ever stops sending updates, which is a behaviour the model already contains (the client stops editing and its flush never fires).

## Network assumptions

- **Per-socket FIFO, no loss while open.** A WebSocket runs over one TCP connection, so messages on an open socket arrive in order and are not lost. Messages are lost only when the socket closes, and then everything in flight on it is lost (`Disconnect`, `Revoke`).
- Different clients' sockets are independent, so the model interleaves them freely.
- Attempt 1 modelled the network as an unordered, lossy bag. That is sound for the original invariants, but TLC showed it lets a peer integrate `<c1,2>` before `<c1,1>`. The real system cannot do this, and it breaks the abstraction below (see the report and `CausalPrefix`).
- Duplicates arise from the client's own retries (heartbeat), not from the network.
- **Channel bound.** `MaxChan` caps each channel's length. A client only sends, and the server only replies, when there is room. This keeps the model finite and is an under-approximation: a TLC pass says nothing about states that need more messages in flight.

## Abstractions (what is not modelled)

- **Text → causal tokens.** An operation is `<<client, seq>>`. A Yjs document is the set of operations integrated, so Yjs merge is set union: commutative, associative and idempotent. This relies on Yjs being a correct CRDT, which we take as given (we use the library; we did not write it).
- **State vector → set of known ops.** A Yjs state vector records each author's highest *contiguous* clock, so it can only describe prefix-closed sets. The invariant `CausalPrefix` checks that every node's set is prefix-closed, so the set and the vector carry the same information *about insertions*. **Limitation:** a state vector does not record deletions. In Yjs a deletion creates no new struct and does not advance the clock; it goes in a separate delete set. Two documents can therefore have the same state vector and different text, if one has integrated a deletion the other has not. The model treats every edit (insert or delete) as a token that advances the clock, so in the model equal vectors imply equal documents, which is stronger than the real system. The code still repairs a missed deletion: every `join`/`resync` reply is `Y.encodeStateAsUpdate(doc, vector)` (`src/presence.ts:103-107`), which always carries the server's whole delete set whatever the vector says. That repair path is argued here, not model-checked.
- **Timers → actions enabled at any time.** Debounce, heartbeat and backoff delays are dropped. For liveness, the timers become fairness conditions.
- **Omitted, because they do not affect the sync properties:** rate limits (200 updates per 10 s), size caps, cursors/awareness, presence lists, titles/versions and ping/pong. Rate limits and size caps lead to a 1008 close, which `Revoke` covers.
- **One document.** Documents are independent; the server routes by `member.document`.
- **Only incremental (protocol 2) clients.** The shipped client always joins with `protocol: 2` (`public/collaboration.js:33-41`). Non-incremental connections get full-state syncs and are refused resync (`src/presence.ts:100-111, 208-213`). They are out of scope.

## Properties

| Name | Kind | Meaning |
|---|---|---|
| `Monotonicity` | action | A client's `sequence` never decreases. |
| `KnownMonotone` | action | No node ever loses an operation it has integrated. |
| `AckedEditsDurable` | invariant | Once an edit is no longer pending on its author, the server has persisted it. |
| `PendingWellFormed` | invariant | Pending holds only the client's own issued ops, all already in its local document. |
| `NoPhantomOps` | invariant | Any op a client holds that it did not write came via the server. |
| `CausalPrefix` | invariant | Every node holds each author's ops as a prefix `1..k` (the state-vector abstraction is exact). |
| `RequestsAfterJoin` | invariant | The server never reads a resync or update from an unjoined connection (the error path is unreachable). |
| `Convergence` | invariant | Nodes that have integrated the same ops hold identical documents. This holds by construction under the CRDT abstraction. |
| `EventualConvergence` | liveness | If faults (disconnects and revocations) eventually stop, every client that still has access ends with exactly the server's document and nothing pending. |

## Running the checker

From `formal/`, with `tla2tools.jar` (bundled with the VS Code TLA+ extension):

```sh
java -XX:+UseParallelGC -cp tla2tools.jar tlc2.TLC -workers auto -config MarkSyncProtocol.cfg MarkSyncProtocol.tla   # safety, exhaustive
java -XX:+UseParallelGC -cp tla2tools.jar tlc2.TLC -workers auto -config MarkSyncLiveness.cfg MarkSyncProtocol.tla   # eventual convergence
java -XX:+UseParallelGC -cp tla2tools.jar -Dtlc2.TLC.stopAfter=900 tlc2.TLC -workers auto -config MarkSyncSimulate.cfg -simulate -depth 300 MarkSyncProtocol.tla  # brief's bounds, random traces
```

The output of each run is in `logs/`. See the Task 3 report for results.
