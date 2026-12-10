# Task 3: AI translation log

Record every LLM prompt used to produce or fix the formal specification, as it happens. This is the evidence for the Part C critique. Paste prompts exactly; do not tidy them afterwards.

## Summary

- **Models:** Claude Opus 5.5 as a Claude Code agent with repository access (Attempts 1–4). CodeRabbit's PR reviewer acted as a second AI critic in Attempt 2.
- **Attempts:** 4 logged prompts. Every generated specification parsed and ran in TLC first time.
- **Recurring flaw:** never syntax; always the meaning of the model. Examples: an unordered network that contradicted the LLM's own claim that a set of ops equals a state vector, a convergence invariant that is true by construction, weak fairness that starved a client because of the model's own channel bound, and prose claims about soundness that went beyond what the bounds support.
- **What caught them:** turning each prose claim into a TLC-checkable invariant (`CausalPrefix`, `RequestsAfterJoin`), planting a bug for each property, and a second reviewer.
- **Verdict:** a fast and accurate translator from rules to TLA+ once the rules are written down with code citations. It cannot be trusted to choose the abstraction or to say what the model proves. See the critique in the Task 3 report (`app/output/pdf/marksync-task3-report.pdf`).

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

### Attempt 3 — 2026-12-09, Claude Opus 5.5 (Claude Code agent, VS Code)

**Prompt:**

```text
complete task 3. make sure tags and pdf are done
```

**Output summary:** The agent reread the brief, the merged model and the client/server code. It then reworked `MarkSyncProtocol.tla`: per-socket FIFO channels replaced the unordered bag, `Drop` was removed (loss happens only on socket close), the heartbeat became one atomic `Heartbeat` action matching `repairMessages()`, and `Revoke` (1008 close, no reconnect) was added. It also added the `CausalPrefix` and `RequestsAfterJoin` invariants, the `EventualConvergence` liveness property with a `FairSpec`, and client symmetry. It argued, from the synchronous `persistRecovery()` calls, that tab-refresh restore is covered by `Disconnect`. Finally it wrote the liveness/simulation configs, saved TLC logs and built the PDF report.

**Did TLC accept it?** Every version parsed first time. TLC found three violations along the way (below), two of them in the AI's own earlier modelling choices.

**Flaws found:**

- **Attempt 1's network abstraction was too loose for its own claims.** Attempt 1 said a set of ops is equivalent to a Yjs state vector "because Yjs only integrates each client's ops contiguously", but nothing in the model enforced it. The agent wrote `CausalPrefix` to check the claim. On the Attempt 1 model TLC gave a 14-step trace in which peer `c2` integrates `<c1,2>` before `<c1,1>`, because two deltas in the unordered bag were delivered out of order. The real WebSocket is FIFO, so this was a modelling flaw, not a code bug.
- **First fairness choice was wrong.** With weak fairness on every protocol step, TLC reported an `EventualConvergence` violation: `c2`'s resync loop keeps its channel refilling, so `ServerUpdate(c1)` is never _continuously_ enabled and `c1`'s edit starves. The cause is the `MaxChan` bound (a real socket never blocks a send), not the protocol.
- **Decomposed heartbeat.** The model inherited from Attempt 1 split one heartbeat tick into separate `RetryJoin`/`SendPending`/`Resync` actions. Under strong fairness, the liveness check on a 19k-state graph had not finished after more than 10 minutes.
- **A tooling slip in the agent's own verification.** The first planted-bug test used a `sed` pattern that silently did not match. TLC was therefore checking the _unmodified_ model and reporting no error. The agent noticed only because a violation was expected and did not appear. It redid the edit in Python and asserted that the target text was present.

**Fix:** FIFO channels (faithful to TCP); strong fairness for steps the channel bound can block, with the reason recorded in the spec; one atomic `Heartbeat` action, as in the code (liveness then checked in 40 s); mutation tests with an explicit check that the edit applied. Two planted bugs were then each caught: clearing all pending on any sync breaks `AckedEditsDurable` (8 steps), and a heartbeat that never resends pending breaks `EventualConvergence`.

### Attempt 4 — 2026-12-10, Claude Opus 5.5 (Claude Code agent, VS Code)

**Prompt:**

```text
check the task 3 pr and fix accordingly
```

**Output summary:** The agent read the human review on PR #24. The reviewer raised two limitations. The agent checked both against the code, then added them to `PROTOCOL-RULES.md` and to a new §1.3 of the report, and rebuilt the PDF. The model was not changed.

**Flaws found (by the human reviewer, in Attempt 3's claims):**

- **State vector ≠ document.** Attempt 3 said the set of ops and the state vector "carry exactly the same information". A Yjs state vector does not record deletions (they live in a delete set and do not advance the clock), so equal vectors can hide different text. The code repairs missed deletions anyway, because `Y.encodeStateAsUpdate(doc, vector)` always sends the whole delete set. The model does not show this.
- **Refresh is not always `Disconnect` + `Connect`.** `RecoveryStore.save()` deletes the recovery copy once nothing is pending, so a refresh after everything is acknowledged starts a fresh replica with `sequence = 0`. The agent confirmed this is safe (new Yjs client ID; acks go only to the sender's socket) but out of the model's scope.

**Critique note:** Both flaws are the same kind as before: confident prose about what the abstraction covers. The LLM had read the code that refutes both claims, and a human reviewer still had to catch them.
