# Task 3: AI translation log

Record every LLM prompt used to produce or fix the formal specification, as it happens. This is the evidence for the Part C critique. Paste prompts exactly; do not tidy them afterwards.

## Summary

<!-- Fill in at the end: models used, number of attempts, main recurring flaws, overall verdict. -->

## Attempts

<!-- Copy this block for each attempt.

### Attempt N — <date>, <model>

**Prompt:**

```text
(paste exactly)
```

**Output summary:** what it generated

**Did TLC accept it?** parse errors / violations / passes

**Flaws found:** e.g. treated the network as a FIFO queue; acks never lost; clock reset on reconnect

**Fix:** what you changed and why

-->

### Attempt 1 — 2026-12-07, Claude Opus 5.5 (Claude Code agent, VS Code)

**Prompt:**

```text
contribute a bit more to finishing task 3
```

(The agent had repo access. It read `TASK3-BRIEF.md`, the skeleton `.tla`/`.cfg`, the placeholders in `PROTOCOL-RULES.md`, `public/collaboration.js`, `public/app.js`, `src/presence.ts` and `src/store.ts`. It then ran TLC from the VS Code TLA+ extension's `tla2tools.jar`.)

**Output summary:** Filled in `formal/PROTOCOL-RULES.md` with rules cited from the code. Extended `MarkSyncProtocol.tla` from Edit-only to Edit, SendPending (batch), Connect, RetryJoin, Resync, ClientReceive (ack deletes only `pending[ack]`), Disconnect, ServerSyncReply (join/resync), ServerUpdate (persist, ack sender, delta to joined peers) and Drop. Added the invariants AckedEditsDurable, PendingWellFormed, NoPhantomOps and Convergence, the temporal property KnownMonotone, and a MsgBound state constraint.

**Did TLC accept it?** Parsed first time. It passed on 2 clients, MaxClock 2, ≤3 messages: 4,356,767 distinct states, depth 45, about 20 s. With 3 clients it had not finished after 150 s.

**Flaws found / things to critique:**

- `Convergence` holds by construction, because a document is modelled as its set of ops. The model assumes Yjs's CRDT property rather than proving it. The brief's wording ("same set of operations ⇒ same state") only becomes non-trivial if a document's state depends on the order operations arrive in. The real gap is _eventual_ convergence (liveness), which is not yet modelled.
- The network is modelled as an unordered set, not as per-socket FIFO. This is sound for safety but admits more interleavings, which contributes to the state explosion with 3 clients.
- No counterexample was found, so the agent planted a bug to show the invariants are not vacuous: `ClientReceive` cleared all pending entries on every sync. TLC then reported an `AckedEditsDurable` violation, a 9-step trace in which an ack-less resync reply drops an unsent edit.

**Fix:** Nothing needed fixing yet. Remaining work (refresh restore, access revocation, liveness, symmetry to reach 3 clients / MaxClock 5) is listed at the bottom of `PROTOCOL-RULES.md`.

### Attempt 2 — 2026-12-07, Claude Opus 5.5 (Claude Code agent) acting on a CodeRabbit review of PR #21

**Prompt:**

```text
look at the coderabbit suggested fixes and address them
```

**Output summary:** The agent checked each of CodeRabbit's four findings against the code. All four were valid. Three were real modelling gaps in `PROTOCOL-RULES.md`, and the AI log also failed the Prettier CI check.

**Did TLC accept it?** The `.tla` did not change, so the earlier result still stands.

**Flaws found (in Attempt 1's write-up, found by a second AI):**

- **Overstated soundness.** Attempt 1 said "every real behaviour is a model behaviour", but `MsgBound` cuts off real states, for example two clients each with two batches in flight.
- **Missed code path.** Non-incremental (no `protocol: 2`) peers get full-state syncs from `changed()` and are refused resync. Attempt 1 read the code but did not mention this path.
- **Merged cases.** Attempt 1 treated access removal and read-only demotion as one rule. In the code, demotion does not close the socket; only an `update` from a read-only client does.

**Fix:** Narrowed the soundness claim to protocol-2 clients within the configured bounds. Listed non-incremental clients as out of scope. Split server rule 4 into "access removed" and "demoted to read-only". Ran Prettier on this file.

**Critique note:** The model itself was not wrong. The flaws were in the prose claims about what the model covers. The first LLM overstated how much the model proves, and a second LLM caught it. Both still needed checking against the code by hand.
