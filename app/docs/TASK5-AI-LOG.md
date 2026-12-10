# AI Engineering & Debugging Log for Task 5

Recorded during the implementation, schema hardening, UI refinement, and containerisation of the MarkSync Semantic Auditor. AI assistance was used to scaffold the initial agent integration, JSON Schema constraints, and Docker orchestration; each generated output was audited against the codebase, refined to close edge-case gaps, and verified locally.

## 1. Enforcing Structured Output at Both Provider and Application Boundaries

**Initial AI-generated approach.** The first pass at `app/src/semantic-auditor.ts` relied on system prompt instructions to shape the model's response into JSON, paired with a server-side `validateAuditReport` check before rendering or injecting findings into the document.

**Critical evaluation & flaw identified.** Prompt-level formatting instructions alone do not prevent schema drift, missing keys, or unexpected properties from an LLM response before local parsing runs. Conversely, relying solely on upstream structured output constraints without server side validation would leave the injection pipeline exposed whenever responses come from mocks, local fallback evaluation, or malformed payloads.

**Resolution.** Added an explicit strict `json_schema` `text.format` definition (`strict: true`, `additionalProperties: false`, bounded string lengths and finding arrays) directly to the `/v1/responses` request payload in `app/src/semantic-auditor.ts`, while retaining `validateAuditReport` as an invariant gate before any output reaches the client or the Yjs CRDT injection path (`injectAuditIntoYjs`). Verified type safety across both live-provider and local-fallback paths with `pnpm typecheck`.

## 2. Hardening Container Build Context, Secret Isolation, and Volume Persistence

**Initial AI-generated approach.** The initial container configuration built the application image cleanly, but `.dockerignore` still permitted editor metadata, test outputs, logs, and environment variants (`*.env.*`) into the build context, and `compose.yaml` lacked explicit restart policy and pass-through bindings for optional provider credentials.

**Critical evaluation & adjustments.**

- Tightened `app/.dockerignore` to exclude `.env.*` (while preserving `!.env.example`), `.vscode`, `.idea`, `*.log`, `coverage`, `test-results`, and documentation files, reducing the build context to clean application sources.
- Updated `app/compose.yaml` with `restart: unless-stopped`, localhost-only port binding (`127.0.0.1:3000:3000`), and host environment pass-through for `OPENAI_API_KEY` and `OPENAI_MODEL` (defaulting to empty strings so zero secrets are baked into images or tracked in Git).
- Validated the resolved Compose manifest with `docker compose config`, built `app-marksync:latest` cleanly from scratch via `docker compose build`, and verified end-to-end startup and isolated SQLite persistence (`marksync-data:/app/data`) on `http://localhost:3000`.

## Verification Summary & Evidence Locations

- `app/src/semantic-auditor.ts`: Strict `json_schema` request formatting, `validateAuditReport` enforcement, deterministic local mode, and idempotent Yjs CRDT injection.
- `app/Dockerfile`, `app/compose.yaml`, `app/.dockerignore`: Multi-layer Node 24 container build running as non-root `node` with named-volume persistence.
- CLI & container verification (`pnpm typecheck`, `docker compose config`, `docker compose build`, `docker compose up -d`): Confirms TypeScript compilation, Compose manifest resolution, clean image build (`app-marksync:latest`), and local runtime availability on `http://localhost:3000`.
