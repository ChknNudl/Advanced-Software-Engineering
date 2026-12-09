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

## Decision

We will store votes in a `polls` Y.Map inside the existing document:
pollId -> userId -> option number. Clients send a `vote` WebSocket message. The
server takes the user ID from the session, checks that the poll and option
exist in the current Markdown, writes the vote and broadcasts
