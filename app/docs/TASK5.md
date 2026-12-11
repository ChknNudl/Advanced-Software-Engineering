# MarkSync Task 5: Agentic Features & Production Hardening

## Short Guide on How to Trigger the Embedded AI Agent Feature

1. **Open a document in MarkSync:** Sign in at `http://localhost:3000` and open an existing document or create a new document in the workspace.
2. **Open the Semantic Auditor modal:** Click the **Semantic audit** flag button (`#open-audit`) in the document action bar.
3. **Run the semantic audit:** Click **Run semantic audit** inside the modal. The backend (`src/semantic-auditor.ts`) evaluates the document Markdown for exposed secrets/PII, missing ADR sections (`Context`, `Decision`, `Status`, `Consequences`), and risky or non-inclusive wording, returning structured JSON matching the audit schema and validated programmatically via `validateAuditReport`.
4. **Review findings before changing the document:** Inspect `overallSummary` and each finding (`category`, `severity`, `summary`, `recommendation`) in the modal. Running the audit displays results without altering the document text first.
5. **Inject into the collaborative document:** Click **Inject into document** to write the structured audit summary/findings into the document through the Yjs CRDT state (`injectAuditIntoYjs`) so connected collaborators see the update cleanly. Re-injecting updates the managed audit block idempotently rather than duplicating it.

### Live LLM Mode vs. Local Fallback Mode

- **With `OPENAI_API_KEY` and `OPENAI_MODEL` set:** The server calls `https://api.openai.com/v1/responses` with `store: false` and a strict `json_schema` (`text.format` with `strict: true`) alongside `validateAuditReport`.
- **Without `OPENAI_API_KEY` / `OPENAI_MODEL`:** The backend falls back to a deterministic local evaluator that returns structured output matching the same schema and uses the same validation and Yjs injection path.
- **Secrets hygiene:** Never hardcode API keys or tokens in source files, `Dockerfile`, `compose.yaml`, or Git commits.

---

## Clear Docker Instructions

### Prerequisites

- **Docker Desktop** installed and running (with the Linux engine active on Windows).
- Terminal positioned in the `app` directory: `Advanced-Software-Engineering\app`.

### 1. Optional Environment Variables (Without Hardcoding Secrets)

If you want to pass `OPENAI_API_KEY` and `OPENAI_MODEL` into the container for a session, set them in your shell environment rather than hardcoding them in files:

```powershell
$env:OPENAI_API_KEY="your-api-key-here"
$env:OPENAI_MODEL="your-gpt-model-here"

```

When finished in that PowerShell session, clear them with:

```powershell
Remove-Item Env:OPENAI_API_KEY, Env:OPENAI_MODEL -ErrorAction SilentlyContinue
```

### 2. Build and Start the Container

From `app/`, run:

```powershell
docker compose up -d --build
```

Then open **`http://localhost:3000`** in your browser.

### 3. Data Persistence vs. Local `pnpm` Mode

- `compose.yaml` binds to `127.0.0.1:3000:3000`, sets `restart: unless-stopped`, and mounts the named volume `marksync-data` to `/app/data` (`DATABASE_PATH=/app/data/marksync.sqlite`).
- `.dockerignore` excludes local `data/`, `.env`, `.env.*` (except `!.env.example`), build artifacts, and editor clutter.
- Because Docker uses the `marksync-data` volume rather than your local Windows `app/data/` SQLite database, accounts or documents created in local `pnpm` dev mode do not automatically appear inside a fresh Docker volume (and vice versa).

### 4. Stop the Container

To stop and remove the container while keeping the `marksync-data` volume intact:

```powershell
docker compose down
```

---

## Design Notes

- **Compose file:** the stack is described in `app/compose.yaml`, which is the current default name for what older guides call `docker-compose.yml`. `docker compose up -d --build` reads it directly.
- **Optional `.env` file:** instead of setting shell variables, copy `app/.env.example` to `app/.env` and fill in the values. Docker Compose reads it automatically, and Git ignores it, so keys are never committed.
- **Database:** MarkSync uses SQLite, an embedded database that runs inside the application process, so there is no separate database server to containerise. Its file lives on the named Docker volume `marksync-data`, which keeps the data when the container is rebuilt or removed with `docker compose down`.
- **Services:** the backend serves the built frontend files, so one container runs the frontend and backend together, with the database volume attached.

---

## Implementation & Validation Summary

- **Backend & Schema (`app/src/semantic-auditor.ts`):** Enforces structured JSON Schema output (`text.format` with `strict: true`), validates payloads with `validateAuditReport`, and applies idempotent Yjs CRDT injection.
- **UI & Styling (`app/public/semantic-audit.js`, `app/public/style.css`):** Provides the `#open-audit` flag trigger, audit modal workflow, and toolbar button styling.
- **Container & Build Config (`app/Dockerfile`, `app/compose.yaml`, `app/.dockerignore`):** Builds TypeScript and client assets as a non-root `node` user, persists SQLite data in `marksync-data`, and avoids baking secrets into images.
