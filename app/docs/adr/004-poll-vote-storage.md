# ADR 004: Where poll votes are stored

## Status

Proposed

## Context

Task 4 needs votes to sync in real time through the Task 2 CRDT, with one vote
per authenticated user. Votes must not be written into the Markdown text,
because each vote would then be an edit that can conflict with typing, and a
plain counter would lose updates under concurrent votes.

Options considered:

- **Shared Yjs map written directly by clients.** Simple, but any editor could
  write a vote under another user's ID.
- **Shared Yjs map written only by the server after a `vote` message.** The
  user ID comes from the authenticated session.
- **A separate SQL table with its own sync messages.** Needs a second protocol
  and its own recovery path.

For identifying what a vote refers to we considered stable option IDs, which
would keep votes when options are reordered, and including the options in the
poll ID, which is simpler.

## Decision

We will store votes in a `polls` Y.Map inside the existing document:
pollId -> userId -> option number. Clients send a `vote` WebSocket message. The
server takes the user ID from the session, checks that the poll and option
exist in the current Markdown, writes the vote and broadcasts the Yjs update.

The server rejects any client update that touches the `polls` map. It detects
this with a Yjs deep observer rather than by comparing the map's values,
because a value comparison cannot see a nested Y.Map being replaced by a plain
object that holds the same values.

A poll's ID is a hash of its question and its options, in order. Voting does
not change the document version, so it cannot cause a stale-save conflict.

## Consequences

- One vote per user is built into the data structure, and changing a vote
  overwrites the old one.
- Votes persist and sync through the existing Yjs machinery, including resync
  and recovery.
- Any change to a poll's question or options, including reordering, gives it a
  new ID. Votes for the old version stop counting instead of being silently
  re-attributed to a different option. A side effect is that fixing a typo in
  an option restarts that poll. Stable option IDs would avoid this but need
  option IDs in the rendered HTML and in the counting code, so we deferred
  them.
- Votes for changed or deleted polls remain in the document state as unused
  entries.
- Read-only users can vote. They still cannot edit text.
- The server parses the document's Markdown on every vote.

## AI Prompt Appendix

### Prompts used

(Fill in the prompts you really used.)

### Critical commentary

(One paragraph on where the AI advice was sound and where it was not.)
