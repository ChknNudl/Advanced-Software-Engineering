# MarkSync

**Advanced Software Engineering — University of Sussex**

MarkSync is a collaborative Markdown document platform designed for individuals and teams to create, organise, share and edit documents.

## Team

- Jakub Kulczak
- Tom Doherty
- Dhanvin Sajith
- Algiz Zhumagazy

## Features

- User registration and authentication
- Markdown document creation, editing and rendering
- Projects and folder organisation
- Document deletion and restoration
- Read-only and editing permissions
- Document and project sharing
- Real-time collaborative editing using Yjs and WebSockets
- Custom `:::poll` blocks with one changeable vote per signed-in user (Task 4)
- Semantic Auditor AI agent with schema-validated output (Task 5)

## Technology Stack

- **Backend:** Node.js, TypeScript and Express
- **Frontend:** HTML, CSS and JavaScript
- **Database:** SQLite
- **Real-time communication:** WebSockets and Yjs
- **Package manager:** pnpm
- **Testing:** Automated TypeScript tests

## Prerequisites

Install the following before running the project:

- Node.js (a version supported by the application)
- pnpm
- Git
- A modern web browser such as Chrome

## Running Locally

### 1. Clone the repository

```bash
git clone https://github.com/ChknNudl/Advanced-Software-Engineering.git
cd Advanced-Software-Engineering
```

### 2. Enter the application directory

```bash
cd app
```

### 3. Install dependencies

```bash
pnpm install --frozen-lockfile
```

On Windows PowerShell, use `pnpm.cmd` if `pnpm` is not recognised.

### 4. Start MarkSync

```bash
pnpm dev
```

For Windows PowerShell:

```powershell
pnpm.cmd dev
```

### 5. Open the application

Visit:

**http://localhost:3000**

The development server must remain running while using the application.

## Project Structure

```text
Advanced-Software-Engineering/
├── .github/          # GitHub configuration
├── docs/adr/         # Group architectural decisions
├── formal/           # Task 3: TLA+ model, configs and model-checker logs
├── app/
│   ├── src/          # TypeScript backend
│   ├── public/       # Web interface
│   ├── test/         # Automated tests
│   ├── docs/         # Application documentation
│   ├── package.json
│   └── pnpm-lock.yaml
└── README.md
```

## Collaboration and Development

All development should take place through feature branches and Pull Requests. Changes must be reviewed by another team member and pass the required automated quality checks before merging.

## Additional Documentation

For more information, see:

- [Application README](app/README.md)
- [Architecture](app/docs/ARCHITECTURE.md)
- [Collaboration Guide](app/docs/COLLABORATION.md)
- [ADR 001](docs/adr/)
- [Poll block parser ADR](app/docs/adr/004-poll-block-parser.md) and [poll vote storage ADR](app/docs/adr/004-poll-vote-storage.md)
- [Task 3 report](app/output/pdf/marksync-task3-report.pdf), [Task 4 report](app/output/pdf/marksync-task4-report.pdf)
- [Task 1 Checklist](app/docs/TASK1-CHECKLIST.md)

## Deployment

MarkSync runs locally with `pnpm dev`, or in Docker with `docker compose up -d --build` from `app/` (see [Task 5](#task-5-semantic-auditor--docker-deployment)). Remote collaboration between computers requires a reachable server deployment, see the [deployment notes](app/docs/DEPLOYMENT.md).

## Submission tags

Each assessed task is submitted as a Git tag on the final commit for that task: `task1`, `task2`, `task3`, `task4` and `task5`. Tags are never moved once submitted.

## Task 2: collaboration and chaos tests

Requires **Node.js 24** and **pnpm 11.25.0**. From the repository root:

```sh
cd app
pnpm install --frozen-lockfile
pnpm test:chaos
```

On Windows PowerShell, use `pnpm.cmd` for these commands. The chaos suite starts its own temporary local server and SQLite database; do not start the site first. It uses three editing clients and one read-only observer over real WebSockets, with simulated message delay, loss, duplication and reordering. It checks convergence against all generated edits, persistence and acknowledgement queues, and includes a negative control that must detect loss when recovery is disabled. The default runs 100 generated scenarios, plus focused regression and replay tests.

To reproduce a failure in PowerShell, use the seed and path printed by fast-check:

```powershell
$env:CHAOS_SEED = '20261104'
$env:CHAOS_RUNS = '100'
# Set CHAOS_PATH only when replaying the exact path reported by a failure:
# $env:CHAOS_PATH = 'paste-the-reported-path'
pnpm.cmd test:chaos
Remove-Item Env:CHAOS_SEED, Env:CHAOS_RUNS, Env:CHAOS_PATH -ErrorAction SilentlyContinue
```

On macOS/Linux: `CHAOS_SEED=20261104 CHAOS_RUNS=100 pnpm test:chaos`. Add `CHAOS_PATH='reported-path'` to replay a shrunk counterexample. Raise CHAOS_RUNS up to 2000 for additional exploration. Seeds reproduce a bounded experiment; passing tests are not a proof for every possible execution.

`pnpm check` runs all local quality gates. GitHub Actions runs the chaos suite inside `checks` with seeds 20261104 and 11042026 (100 scenarios each). **The repository owner must require `checks` in the main-branch ruleset**; workflow execution alone does not enforce a merge gate.

See [Task 2 design and demonstration](app/docs/TASK2.md), [AI debugging log](app/docs/TASK2-AI-LOG.md), and the [two-page submission report](app/output/pdf/marksync-task2-report.pdf). After peer review and successful CI, merge the PR, tag the final main commit, and email the tag, report and merged PR URL. Do not move the existing Task 1 tag.

## Task 3: formal specification and verification

The Yjs message-passing protocol is modelled in TLA+ in [`formal/`](formal/). Requires Java 11+ and `tla2tools.jar` (bundled with the VS Code TLA+ extension, or from the TLA+ releases page). From `formal/`:

```sh
java -XX:+UseParallelGC -cp tla2tools.jar tlc2.TLC -workers auto MarkSyncProtocol.tla                                   # safety, 2 clients + server, MaxClock 3
java -XX:+UseParallelGC -cp tla2tools.jar tlc2.TLC -workers auto -config MarkSyncLiveness.cfg MarkSyncProtocol.tla      # eventual convergence
java -XX:+UseParallelGC -cp tla2tools.jar -Dtlc2.TLC.stopAfter=900 tlc2.TLC -workers auto -config MarkSyncSimulate.cfg -simulate -depth 300 MarkSyncProtocol.tla
```

Extra bounds are in `formal/cfg/`, and the logs of every run in the report are in `formal/logs/`. See the [plain-English protocol rules](formal/PROTOCOL-RULES.md), the [AI translation log](app/docs/TASK3-AI-LOG.md) and the [submission report](app/output/pdf/marksync-task3-report.pdf). To rebuild the PDF after new runs, use `python formal/report/build.py` (needs Edge or Chrome). The submission commit is tagged `task3`. Do not move the Task 1 or Task 2 tags.

## Task 4: custom `:::poll` block

Documents can contain a poll, written as a custom block in the Markdown:

```markdown
:::poll "Which feature should we build next?"
- Dark mode
- PDF export
- Comments
:::
```

A poll has a question in double quotes (up to 200 characters) and 2 to 10 option lines starting with `- ` (up to 100 characters each). A block that does not follow this is shown as ordinary text.

How it works:

- **Parser:** `app/src/poll-plugin.ts` is a markdown-it block rule with a custom tokenizer. It produces a dedicated `pollBlock` token in the syntax tree, with no regular-expression text replacement. `app/src/markdown.ts` renders it as escaped, sanitised HTML.
- **Widget:** `app/public/polls.js` turns each rendered poll into voting buttons with live counts. Users can change their vote at any time. Read-only users can vote too.
- **Votes:** each user has one vote per poll, stored in a separate `polls` map in the Yjs document (poll id, then user id, then option) and **not** in the Markdown text. The server takes the user id from the signed-in session, and rejects any client update that writes to the votes map directly. Poll ids are derived from the question and options, so editing a poll starts a fresh vote.

To try it, run `pnpm dev` from `app/`, open a document in edit mode, paste the example above, and vote from two browser windows signed in as different users.

Tests: `app/test/poll-plugin.test.ts` (tokenizer and rendering), `app/test/poll-votes.test.ts` (vote storage rules) and `app/test/poll-sync.test.ts` (voting over real WebSockets). Run them with `pnpm test` from `app/`.

See the [two-page Task 4 report](app/output/pdf/marksync-task4-report.pdf) on how the custom node is tokenized and added to the tree, and the ADRs [poll block parser](app/docs/adr/004-poll-block-parser.md) and [poll vote storage](app/docs/adr/004-poll-vote-storage.md). The submission commit is tagged `task4`.

## Task 5: Semantic Auditor & Docker deployment

MarkSync embeds a **Semantic Auditor** agent in the document editor (`#open-audit`) that inspects Markdown for exposed secrets/PII, missing ADR sections, and risky or non-inclusive wording using strict JSON Schema validation and idempotent Yjs CRDT injection.

To run the containerised application from `app/`:

```powershell
cd app
docker compose up -d --build
```

Visit **`http://localhost:3000`**. Optional `OPENAI_API_KEY` and `OPENAI_MODEL` variables can be set in the host shell before starting Compose without hardcoding secrets. See [Task 5 guide & Docker instructions](app/docs/TASK5.md), [Semantic Auditor contract](app/docs/TASK5-SEMANTIC-AUDITOR.md), and [Task 5 AI log](app/docs/TASK5-AI-LOG.md).
