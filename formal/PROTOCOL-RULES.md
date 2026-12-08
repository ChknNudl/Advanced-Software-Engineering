# MarkSync sync protocol: plain-English rules

Source for the TLA+ model in `MarkSyncProtocol.tla`. Each rule is written from the code and cites the file/lines it comes from (paths relative to `app/`). Each rule says who acts, when it can happen, and what state changes.

## Participants and state

- **Clients** (browser tabs). Each holds a `Replica` (`public/collaboration.js:12-29`):
  - `sequence`: a local counter, incremented once per local Yjs update → model `clock[c]`.
  - the Y.Doc → model `known[c]`, the set of operations integrated.
  - `pending`: a `Map<seq, update>` of unacknowledged local updates → model `pending[c]`, a set of `<<seq, ops>>` entries.
  - socket open (`socket.readyState === OPEN`) → `connected[c]`; `ready` (`public/app.js:221`, set on the first `sync`) → `ready[c]`.
- **Server** (`src/presence.ts`, `src/store.ts`). Holds the persisted Y.Doc (`documents.y_state`) → `known[Server]`, and for each socket a `Connection` whose `document` is set once a join succeeds → `joined[c]`.
- **Network**: in-flight messages → `msgs`.

## Client rules

1. **Local edit.** Only while `ready` and with edit access (`public/app.js:683-684`; undo/redo `public/app.js:696-697`; formatting toolbar `public/app.js:708-711` → `public/formatting.js:33-45`). The local Yjs update gets `seq = ++sequence` and is stored in `pending` (`public/collaboration.js:22-27`). → `Edit(c)`.
2. **Send / batch pending.** When `ready` and the socket is open, `batch()` merges every pending entry into one entry keyed by the largest seq, replaces the map with that entry, and sends it as `update{seq, update}` (`public/collaboration.js:49-58`, `public/app.js:157-164`). Triggered 120 ms after an edit, on the first `sync`, and on every 3 s heartbeat. → `SendPending(c)`.
3. **Receive sync.** Apply the update (idempotent Yjs merge), then delete *only* the pending entry whose key equals `ack` (`public/collaboration.js:59-62`). Set `ready = true` (`public/app.js:186-232`). → `ClientReceive(m)`.
4. **Heartbeat** every 3 s (`public/app.js:247-259`): if not `ready`, resend `join`; if `ready`, send the batched pending update (if any) and then `resync{vector}`. → `RetryJoin(c)`, `SendPending(c)`, `Resync(c)`.
5. **Reconnect with backoff.** On close: `ready = false`, editor read-only, pending kept in memory. Unless the close code is 1008, reconnect after 1 s, doubling to a maximum of 15 s (`public/app.js:286-307`). On open, send `join{vector}` (`public/app.js:244-246`). → `Disconnect(c)`, `Connect(c)`.
6. **Restore after tab refresh.** `RecoveryStore` writes `{state, pending, sequence}` to sessionStorage, and `restore()` reinstates them (`public/collaboration.js:132-183`, `public/app.js:426-438, 489`). *Not yet modelled.*

## Server rules

1. **Join** (`src/presence.ts:174-207`): if the user has a role on the document, mark the connection as joined and reply `sync{update = state the client's vector lacks, ack = undefined}` (`src/presence.ts:84-122`). → `ServerSyncReply(m)` with type `join`.
2. **Resync** (`src/presence.ts:208-231`): only for a joined connection; reply the same way. → `ServerSyncReply(m)` with type `resync`.
3. **Update** (`src/presence.ts:270-305`): requires a joined connection and owner/edit role. `store.apply` merges and persists (`src/store.ts:116-131`). Then `changed()` (`src/presence.ts:123-136`) sends the sender `sync{delta, ack = seq}` and every other joined connection `sync{delta}`. → `ServerUpdate(m)`.
4. **Access removed** (no role at all): the server closes with 1008 the next time it syncs to, or session-checks, that connection (`src/presence.ts:94-95, 132-133, 339-344`), and the client does not reconnect. *Not yet modelled.*
5. **Demoted to read-only**: the role check above only fails when there is no role at all, so a read-only client stays connected and keeps receiving `sync` messages. The server closes with 1008 only if that client sends an `update` (`src/presence.ts:275-281`). In practice it does not send one, because `canEdit()` (`public/app.js:32`) gates `flush()` and `repairMessages()`, and any pending edits stay unsent. *Not yet modelled* (all modelled clients are editors).

## Network assumptions

- Any message may be lost (`Drop`).
- Messages are delivered in any order. This over-approximates WebSocket's per-connection FIFO, which is sound for safety properties. Every real behaviour of a protocol-2 client is a model behaviour, *up to the configured bounds* (`MaxClock` and `MsgBound`; see Abstractions). For example, two ready clients can each send two batches before any are delivered, which needs 4 messages in flight. `MsgBound` cuts that state off, so a TLC pass says nothing about it.
- A socket can close at any time. Every in-flight message to or from that client is discarded (`Disconnect`).
- Duplication is not modelled as a network fault, but the client's own retries put the same update on the wire repeatedly, so the server and peers do receive duplicates.

## Abstractions (what is not modelled)

- **Text → causal tokens.** An operation is `<<client, seq>>`. A Yjs document is the set of operations integrated, so Yjs merge is set union: commutative, associative and idempotent. This relies on Yjs being a correct CRDT, which we take as given (we use the library; we did not write it).
- **State vector → set of known ops.** This is more precise than a real Yjs vector (per-client max clock), but it yields the same "what you lack" diff, because Yjs only integrates each client's ops contiguously.
- **Timers → actions enabled at any time.** Debounce, heartbeat and backoff delays are dropped. Removing timing only adds interleavings, which is sound for safety.
- **Omitted, because they do not affect the sync safety properties:** rate limits (200 updates per 10 s), size caps, cursors/awareness, presence lists, titles/versions and ping/pong. Rate limits and size caps lead to a 1008 close, which falls under "access removed" above.
- **One document.** Documents are independent; the server routes by `member.document`.
- **Only incremental (protocol 2) clients.** The shipped client always joins with `protocol: 2` (`public/collaboration.js:33-41`). A join without it creates a non-incremental connection. That connection is refused resync (`src/presence.ts:208-213`), and `changed()` sends it the server's *full* state rather than just the delta (`src/presence.ts:100-111`), so it can pick up operations it missed earlier. `ServerUpdate` only models delta delivery, so such clients are out of scope. The extra full-state replies only carry operations the server already holds, so they should not break `NoPhantomOps`, but this has not been model-checked.
- **Bounds.** `MaxClock` limits edits per client, and the `MsgBound` state constraint limits in-flight messages to 3. Results are only valid within these bounds: TLC does not explore behaviours that need more edits or more messages in flight.

## Invariants in English

- **Monotonicity** (`Monotonicity`, `KnownMonotone`): a client's sequence counter never decreases, and no node ever loses an operation it has integrated.
- **Acknowledged edits are never lost** (`AckedEditsDurable`): once an edit is no longer pending on its author, the server has persisted it. This is the property the seq/ack bookkeeping in `batch()`/`receive()` must ensure: deleting only `pending[ack]` is safe because a batch always becomes the highest key.
- **Pending is well formed** (`PendingWellFormed`): pending holds only the client's own issued operations, all already in its local document.
- **No phantom ops** (`NoPhantomOps`): any operation a client holds that it did not write came via the server.
- **Convergence** (`Convergence`): two nodes that have integrated the same set of operations hold identical documents. Under the set abstraction this holds by construction (that is the CRDT guarantee). The stronger claim still to be modelled as a liveness property is eventual convergence: once edits stop and the network stops losing messages, every client's `known` equals the server's.

## Model-checking status

| Bounds | Result |
|---|---|
| 2 clients, MaxClock 2, ≤3 msgs | All invariants and properties hold (within these bounds only). 4,356,767 distinct states, depth 45, about 20 s |
| 3 clients, MaxClock 2 | Did not finish within 150 s. Needs symmetry reduction / a smaller message abstraction |

Sanity check: changing `ClientReceive` to clear *all* pending entries on any sync makes TLC report an `AckedEditsDurable` violation (an ack-less sync arrives after an edit and the edit is silently dropped). The invariant does catch real faults.

Next steps: tab-refresh restore, access revocation, eventual convergence as a liveness property with fairness, and scaling to 3 clients / MaxClock 5 (`SYMMETRY Permutations(Clients)` and/or bounding message types).
