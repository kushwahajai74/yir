# Year-in-Review Analyst

Year-in-Review Analyst turns a year of messy records (journals, calendar exports, expense and activity CSVs, retros) into evidence-cited insights, an interactive Q&A where you can challenge and reshape those conclusions, a realistic year-ahead plan, and a privacy-safe shareable story. It works for one person (a personal workspace) or for a small team of 2-3 people (a team workspace), where each member's raw records stay isolated behind a PIN.

## The four stages

| Stage | What happens | Where |
| --- | --- | --- |
| 1. Ingest | Upload or paste `.txt`, `.md`, `.csv`, `.ics`. Every row, event or paragraph becomes an entry with an immutable ref code (`S1-E12`). Mark sources or single entries private or unshared. | `ingest.ts`, `parsers/` |
| 2. Analyze | The AI finds Patterns, Turning Points and Blind Spots. Each insight cites real ref codes and is marked `strong` or `thin` (with a note saying what evidence is missing). | `routes/ai.routes.ts` |
| 3. Ask and reshape | Ask questions with cited answers. Challenge a conclusion and the AI proposes an update you can apply in one click, or edit an insight inline. Reshaped insights are flagged and become the source of truth. | `routes/ai.routes.ts` |
| 4. Plan and story | Active (including reshaped) insights feed a year-ahead plan. A story is generated only from non-private data and published at a read-only `/share/:token` link. | `routes/ai.routes.ts`, `privacy.ts` |

## Architecture

```mermaid
flowchart LR
  B[Browser SPA<br/>React + Vite + Tailwind] -->|/api/*| E
  subgraph P[Single Node process]
    E[Express routes] --> S[AI service layer<br/>services/ai]
    E --> D[(SQLite, WAL)]
    E -->|production| F[Built frontend<br/>frontend/dist]
  end
  S -->|@google/genai| G[Gemini]
```

- One Express process serves the API and, when `NODE_ENV=production`, the built frontend (non-`/api` GETs fall back to `index.html` so `/share/:token` works). State lives in a single SQLite file in WAL mode.
- All AI logic is isolated in `backend/src/services/ai/`. Route handlers only call `getAIProvider()`; they never import the SDK. The `AIProvider` interface (`analyzeYear`, `askAndChallenge`, `generatePlan`, `generateStory`) has one implementation, `GeminiProvider`.
- Model routing: `AI_MODEL` handles the high-frequency calls (chat, story); `AI_REASONING_MODEL` (falls back to `AI_MODEL` when unset) handles analysis and planning.
- Every call uses structured output (`responseMimeType: application/json` plus a `responseSchema`), and the reply is then validated again with zod.
- Citations are sanitised: any ref code the model returns that does not exist in the allowed entries is dropped, and insights left without evidence are discarded.
- Resilience: a reasoning call that gets 429 (or stays at 503) falls back once to `AI_MODEL`; each call has a 90 s timeout and one retry on a transient 503 or malformed JSON. Failures map to `AI_RATE_LIMITED` (429), `AI_TIMEOUT` (504), `AI_PARSE_ERROR` (502) and `AI_UPSTREAM_ERROR` (502).

## Data ingestion and traceability

- Parsers: plain text/markdown (split into dated paragraphs or sections), CSV (each row becomes `Col: Val | Col: Val`), and iCalendar events.
- CSVs over 350 rows keep the first 300 rows verbatim plus month/category summaries computed over all rows.
- Ref codes are `S{sourceId}-E{n}` and never change. Insights, chat answers and the story cite them, and the UI opens the original entry from a citation (`GET /api/workspaces/:wsId/entries/:refCode`).
- Uploads are limited to 5 MB per file; JSON bodies to 2 MB.

## Privacy and security model

- Two tiers: `is_private` (never leaves the owner, never enters a rollup or the story) and `share_with_team` (whether a non-private entry feeds the team rollup). Private forces unshared.
- Team scope only ever sees entries that are non-private and team-shared.
- Story pipeline (`POST /api/workspaces/:wsId/story`), in order:
  1. Only non-private entries of non-private sources are selected, in SQL, before any prompt is built. Private text is never sent to the story prompt.
  2. Insights are dropped if they are private, cite any ref outside the allowed set (taint check), or use wording found only in hidden entries (`privacy.ts`, a lexical private-only-term guard).
  3. The generated story is scanned for the same private-only wording. It is regenerated once, and refused (HTTP 422) if it still leaks.
  4. The public `/api/share/:token` response omits the audit counts, which only the owner sees.
- PINs are 4-12 characters, hashed with scrypt (random salt per PIN, constant-time compare), and sent as the `x-member-pin` header. Member data (raw entries, private insights, uploads, privacy changes) requires the owner's PIN; the workspace overview returns counts and team-scope outputs only.
- Limits (in-memory, per process, from `rateLimit.ts`):

| Limit | Value |
| --- | --- |
| AI calls (analyze, chat, plan, story) | 30 per IP per 10 min |
| New workspaces and demo seeds | 10 per IP per hour |
| Wrong PINs | 10 per IP and member per 10 min; 30 per member from anywhere per hour. While locked, even the right PIN is refused (429). |

- Set `TRUST_PROXY` when behind a reverse proxy so limits see the real client IP. The API key is read only by the backend and never reaches the browser.

## Accessibility

- Skip links on the landing, picker and workspace screens.
- Dialogs move focus in, trap Tab, close on Escape and return focus.
- Workspace sections use `role="tab"`; busy and status messages use `role="status"` / `role="alert"` and `aria-live` regions (including chat).
- Data tables carry screen-reader captions; the year strip has text alternatives.
- Animations respect `prefers-reduced-motion`.
- There is no automated accessibility test in this repo; checks were done by hand and with browser tooling.

## Project structure

```
.
├── backend/
│   ├── src/
│   │   ├── index.ts           server start, graceful shutdown, last-resort error handlers
│   │   ├── app.ts             Express app, error mapping, static frontend in production
│   │   ├── env.ts             zod-validated environment
│   │   ├── demoData.ts        synthetic demo workspaces (generators + canary strings)
│   │   ├── ingest.ts          parse + store a source and its entries
│   │   ├── privacy.ts         private-only wording guard
│   │   ├── pin.ts             scrypt PIN hashing
│   │   ├── rateLimit.ts       in-memory limits and PIN lockout
│   │   ├── db/sqlite.ts       schema, pragmas, helpers
│   │   ├── parsers/           text, csv, ics, date detection
│   │   ├── routes/            workspaces, sources, seed, ai (analyze/chat/insights/plan/story/share)
│   │   └── services/ai/       AIProvider interface, Gemini provider, schemas
│   ├── scripts/               e2e, ai-smoke, live-e2e, serve-fake, smoke, fake provider
│   └── .env.example
├── frontend/src/              React app (components/, api.ts)
├── deploy/                    Caddyfile example, backup script, production env example
├── Dockerfile, docker-compose.yml
├── DEPLOY.md, PLAN.md
└── .editorconfig
```

## Getting started

Prerequisites: Node 20.11 or newer (see `.nvmrc`) and a Gemini API key.

```bash
npm install
cp backend/.env.example backend/.env     # then set GEMINI_API_KEY
npm run dev        # API on http://localhost:3000 (tsx watch)
npm run dev:web    # Vite dev server (proxies /api to :3000); run in a second terminal
```

Production build and run (one process, one port):

```bash
npm run build
NODE_ENV=production npm start            # serves API + frontend/dist on PORT
```

### Environment variables

Read and validated in `backend/src/env.ts`; the process exits with a message if they are invalid.

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `GEMINI_API_KEY` | yes | | Gemini API key (backend only). |
| `AI_MODEL` | yes | | Model for chat and story calls and the fallback model. |
| `AI_REASONING_MODEL` | no | `AI_MODEL` | Model for analysis and plan calls. |
| `AI_PROVIDER` | no | `gemini` | Provider factory switch (only `gemini` exists). |
| `PORT` | no | `3000` | HTTP port. |
| `NODE_ENV` | no | `development` | `production` serves `frontend/dist`. |
| `DB_PATH` | no | `./data/app.db` | SQLite file location. |
| `TRUST_PROXY` | no | `0` | Number of reverse proxies in front. |
| `AI_DEBUG` | no | unset | `1` writes full prompts and responses to `ai-debug.log` next to the database (contains your data). |

### Scripts (repo root)

| Script | Does |
| --- | --- |
| `npm run dev` | Backend with file watching. |
| `npm run dev:web` | Frontend Vite dev server. |
| `npm run build` | Build frontend, then compile backend. |
| `npm start` | Run the compiled backend (`backend/dist`). |
| `npm run typecheck` | `tsc --noEmit` for backend and frontend. |
| `npm test` | Unit tests (`node:test`), the AI-service checks and the end-to-end privacy scenario, all with a fake AI provider. |
| `npm run check` | Typecheck, build and tests together. |

## API

Base path `/api`. "PIN" means the `x-member-pin` header of the member concerned.

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| GET | `/health` | none | Status and configured model names. |
| GET | `/workspaces` | none | List workspaces. |
| POST | `/workspaces` | none, create limit | Create a personal or team workspace with its first member. |
| POST | `/workspaces/seed` | none, create limit | Create a demo workspace (`personal` or `team`) with synthetic data. |
| POST | `/workspaces/:wsId/members` | none | Add a team member (max 3). |
| GET | `/workspaces/:wsId` | none | Overview: counts, team-visible insights and artifacts. |
| GET | `/workspaces/:wsId/members/:memberId` | PIN | The member's own sources, entries, insights, artifacts. |
| POST | `/workspaces/:wsId/members/:memberId/sources` | PIN | Add a source (file upload or pasted text). |
| PATCH | `/workspaces/:wsId/members/:memberId/privacy` | PIN | Change private/shared flags on a source, entry or insight. |
| GET | `/workspaces/:wsId/entries/:refCode` | PIN optional | Citation lookup; non-owners get only non-private, shared entries. |
| POST | `/workspaces/:wsId/analyze` | PIN for member scope, AI limit | Generate insights. |
| POST | `/workspaces/:wsId/chat` | PIN for member scope, AI limit | Cited answer plus proposed insight updates. |
| POST | `/workspaces/:wsId/insights` | PIN for member scope | Create an insight (for example from a chat proposal). |
| PATCH | `/workspaces/:wsId/insights/:insightId` | PIN for member scope | Edit an insight inline or toggle its privacy. |
| POST | `/workspaces/:wsId/plan` | PIN for member scope, AI limit | Generate the year-ahead plan. |
| POST | `/workspaces/:wsId/story` | PIN for member scope, AI limit | Generate the shareable story and a share token. |
| GET | `/share/:shareToken` | none | Public read-only story. |

Scope is `member` or `team` in the request body; team scope requires a team workspace.

## Testing

- `backend/scripts/e2e.ts` (`cd backend && npx tsx scripts/e2e.ts`): boots the real app on a temporary database with a recording fake AI provider, so no tokens are spent. It drives the full workflow and asserts isolation, PIN lockout, rate limits, privacy flags, the story's taint checks and canary strings, and error mapping, ending with `ALL PASSED`.
- `backend/scripts/ai-smoke.ts`: checks `GeminiProvider` against a mock client (schema validation, citation stripping, retry, fallback, timeout). Live Gemini checks run only if `GEMINI_API_KEY` is a real key.
- `backend/scripts/live-e2e.ts` is one real-Gemini pass (4 requests) and spends quota; `serve-fake.ts` runs the app with the fake provider for clicking around the UI.
- Unit tests run with `npm test`.

## Deployment

A multi-stage `Dockerfile` builds frontend and backend into one image that runs as a non-root user with SQLite on a `/data` volume. `docker-compose.yml` publishes it on the host loopback only, for a reverse proxy to expose. Step-by-step instructions, Caddy configuration and backups are in [DEPLOY.md](DEPLOY.md) and `deploy/`.

## Known limitations and trade-offs

- SQLite on a single node: no horizontal scaling. This is sized for 2-3 concurrent users.
- Rate limits and PIN lockouts are in memory and reset on restart.
- The private-wording guard is lexical: it catches reused words and phrases, not synonyms or paraphrases.
- AI calls share one Gemini quota, which is small on the free tier; heavy use hits 429 and the fallback model.
- PINs are lightweight access codes, not accounts: there is no login, password reset or session management.
- Demo endpoints (`/workspaces/seed`, workspace listing) are public, and demo PINs are fixed (documented in `demoData.ts` and `seed.routes.ts`).
