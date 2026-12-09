# ADR 004: Markdown processor and `:::poll` block parser

## Status

Proposed

## Context

Task 4 needs an AST-based Markdown processor with a custom tokenizer for a
`:::poll` block, a dedicated node type, and no global regex string replacement.

Today `src/markdown.ts` renders Markdown on the server, then cleans the result
with `sanitize-html`. The browser fetches the finished HTML from `/api/preview`
and inserts it into the page.

Options considered:

- **markdown-it with a custom block rule.** Named in the brief. A block rule is a
  tokenizer: it scans lines and emits tokens. One package, a small plugin API,
  and TypeScript types are available. It produces a flat token stream, with
  nesting recorded by `level` and `nesting`, rather than a nested tree.
- **unified/remark.** Produces a true nested tree (mdast), but custom syntax
  needs a low-level micromark extension, or a tree transform that stitches a
  paragraph, a list and a closing paragraph together. More packages, a larger
  migration and a steeper learning curve.
- **marked extensions.** Already installed and supports custom block
  tokenizers, so it is the least work. It is not one of the processors the
  brief names, so it is harder to justify as AST-based.

## Decision

We will move the server-side renderer from `marked` to `markdown-it` and
implement the poll as a custom block rule in its own module
(`src/poll-plugin.ts`). The rule emits one leaf token of type `pollBlock` that
carries the question and the options. `sanitize-html` stays as the final step,
so all output remains sanitised.

Grammar:

- Opening line: `:::poll "question"` (question up to 200 characters).
- Then 2 to 10 option lines, each starting with `- ` (up to 100 characters).
- Closing line: `:::`.
- No blank lines inside the block.
- Inside a list item or quote, the block must stay within that container. A
  line indented less than the container ends the attempt.
- Anything that does not match falls through to ordinary Markdown, so a
  half-typed poll never breaks the page.

## Consequences

- Rendering of ordinary Markdown may differ slightly from `marked` in edge
  cases, so we added tests and reviewed the differences. For example, unsafe
  link syntax such as `[x](javascript:...)` now stays visible as plain text
  instead of becoming a link with its `href` removed.
- `public/writing-editor.js` still imports `marked`, so two Markdown parsers
  exist until that file is migrated.
- We own a small parser, so it needs thorough unit tests, including list and
  quote nesting.
- markdown-it exposes a token stream, not a nested tree. We treat `pollBlock`
  as a leaf node and explain this in the report.
- Vote storage is decided separately (ADR 004).

## AI Prompt Appendix

### Prompts used

(Fill in the prompts you really used.)

### Critical commentary

(One paragraph on where the AI advice was sound and where it was not.)
