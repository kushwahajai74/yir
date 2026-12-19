# Implementation Plan: Year-in-Review Analyst (Hackathon Prototype)

## 1. Context, Scope & Hackathon Constraints
You are building a **working hackathon prototype** for the **"Year-in-Review Analyst"** challenge, **NOT** a production SaaS application.
- **Core Goal:** Build a GenAI-powered assistant that turns an individual's or a team's heterogeneous year-long records (journal notes, calendar exports, expense/activity CSVs, project logs, retrospectives) into an honest, evidence-cited reflection, an interactive Q&A/conclusion-reshaping workspace, a realistic year-ahead plan, and a shareable year-in-review story that strictly omits anything marked private.
- **Evaluation Reality:** Evaluators test the application *as a whole* via connected workflows. Every stage (Ingest & Privacy -> Analyze with Citations -> Ask & Reshape -> Plan & Redacted Story) must connect seamlessly so insights reshaped by the user flow into the plan and story, and privacy flags strictly filter downstream outputs.
- **Concurrency & Environment:**
  - Only **2–3 simultaneous users** will use the app.
  - Self-hosted in an isolated environment (single Node.js process serving both API and compiled React static files in production, backed by a single SQLite file).
- **Strict Anti-Overengineering Rules:**
  - **NO** microservices, Docker clusters, Redis, Celery/background queues, or WebSockets.
  - **NO** OAuth, JWT auth systems, passwords/bcrypt user accounts, or external third-party live API syncs (Google Calendar OAuth, Plaid, Notion APIs).
  - **NO** vector databases, embeddings, or complex RAG chunking pipelines (Gemini's 1M context window easily handles 1 year of normalized personal/team logs directly with exact reference IDs).
  - Prefer flat, readable code, minimal dependencies, and synchronous SQLite queries (`better-sqlite3` in WAL mode).

---

## 2. Functional Requirements & Employee Data Isolation
1. **Multi-Format Ingestion:** Support uploading or pasting `.txt`, `.md` (journals, project logs, retros), `.csv` (expenses, activity logs), and `.ics` (calendar exports). Normalize every parsed row/event/paragraph into an addressable entry with an immutable `ref_code` (e.g., `S1-E12`).
2. **Strict Employee Data Separation (Personal vs. Team Workspaces):**
   - A workspace operates in either `personal` mode (1 member) or `team` mode (2–3 employees).
   - **Employee Isolation:** Each employee has their own isolated member profile protected by a lightweight 4–12 character access PIN (`x-member-pin` header). One employee **cannot** read another employee's raw uploaded files, private entries, or personal insights.
   - **Two-Tier Privacy Controls:**
     - `is_private` (`0` or `1`): Marks a source, entry, or insight as strictly private. Never enters any Shareable Story (personal or team) and never enters Team Rollups.
     - `share_with_team` (`0` or `1`): Controls whether an employee's non-private source/entry can be included in the **Team Rollup** analysis. (If `is_private = 1`, force `share_with_team = 0`).
3. **Evidence-Grounded AI Analysis:**
   - Categorize findings into **Patterns**, **Turning Points**, and **Blind Spots**.
   - Every insight **must** cite valid `ref_code`s from SQLite (`evidence_refs`).
   - **Plain Admission of Thin Evidence:** Whenever evidence is sparse or suggestive, the AI must set `confidence: "thin"` and provide a plain-English `thin_evidence_note` explaining what data is missing rather than overclaiming.
4. **Interactive Q&A & Conclusion Reshaping:**
   - Users can ask open-ended questions about their year (e.g., *"Which months drained me most, and why?"*) with cited answers.
   - Users can challenge or reshape conclusions via chat (AI returns structured `proposedInsightUpdates` that the user can apply in 1 click) OR edit insights directly inline. Reshaped insights are flagged `user_reshaped = 1` and become the active source of truth.
5. **Realistic Year-Ahead Plan:**
   - Convert the current active (including user-reshaped) insights into a realistic, grounded plan for the next year (theme, focus areas, realistic habits, quarterly milestones, guardrails).
6. **Privacy-Safe Shareable Story:**
   - Generate a polished Year-in-Review narrative accessible via a public read-only `/share/:shareToken` link.
   - **Hard Privacy Guarantee:** Filter out all `is_private = 1` sources, entries, and insights—**plus** any insight that cites a private `ref_code` (taint check)—in SQL/TypeScript **before** constructing the LLM prompt. Private data must never even be sent to the story generation prompt.

---

## 3. Tech Stack & Architecture
- **Monorepo Layout:** `root` managing `backend/` and `frontend/`.
- **Backend:** Node.js + Express + TypeScript (`tsx` for dev, `tsc` for build), `multer` (memory storage for file uploads, 5MB limit), `csv-parse` (sync CSV parser), `zod` (request & AI response validation).
- **Database:** SQLite via `better-sqlite3` (`./data/app.db`) configured with:
  - `PRAGMA journal_mode = WAL;`
  - `PRAGMA busy_timeout = 5000;`
  - `PRAGMA foreign_keys = ON;`
- **Frontend:** React + Vite + TypeScript + Tailwind CSS (lucide-react for icons).
- **Self-Hosting Ready:** When `NODE_ENV=production`, Express serves `frontend/dist` statically and falls back non-`/api` routes to `index.html` on a single port (`PORT=3000`).

---

## 4. AI Engine & Dedicated Service Layer Requirements (MANDATORY)
Follow these exact rules for all Generative AI functionality:
1. **Official SDK:** Use the official Google GenAI JavaScript SDK (`@google/genai`).
2. **Dedicated Service Layer:** Isolate all AI logic inside `backend/src/services/ai/`. Express route handlers must NEVER import `@google/genai` or contain provider-specific prompt/SDK wiring.
3. **Environment Configuration (Backend `.env` ONLY):**
   ```env
   PORT=3000
   NODE_ENV=development
   DB_PATH=./data/app.db
   AI_PROVIDER=gemini
   AI_MODEL=gemini-3.5-flash-lite
   AI_REASONING_MODEL=gemini-3.8-flash
   GEMINI_API_KEY=your_api_key_here
   ```
   - Never expose `GEMINI_API_KEY` to the frontend.
   - Do **NOT** attach Google Search Grounding tools (`googleSearch`)—free-tier Gemini 3+ throws `429` when search grounding is enabled, and all analysis must strictly come from user-provided data anyway.
4. **Quota-Smart Model Routing & Fallback Strategy:**
   - Use `AI_MODEL` (`gemini-3.5-flash-lite`) by default for high-frequency calls (`askAndChallenge`, `generateStory`).
   - Use `AI_REASONING_MODEL` (`gemini-3.8-flash`, falling back to `AI_MODEL` if unset) for deep synthesis (`analyzeYear`, `generatePlan`).
   - **Automatic Intra-Gemini 429 Fallback:** Free-tier `gemini-3.8-flash` has a tight daily request limit (~20 RPD). If a call using `AI_REASONING_MODEL` fails with HTTP `429` / `RESOURCE_EXHAUSTED`, automatically retry once using `AI_MODEL` (`gemini-3.5-flash-lite`).
   - **Modular Provider Interface:** Define an `AIProvider` TypeScript interface (`analyzeYear`, `askAndChallenge`, `generatePlan`, `generateStory`) and instantiate via a factory checking `env.AI_PROVIDER`. Implement **only** `GeminiProvider` right now. Keep the interface clean so an OpenAI-compatible fallback (Groq/OpenRouter) can be added in one file later only if needed.
5. **Structured Outputs & Double Validation:**
   - Define explicit `@google/genai` `Type` (`responseSchema`) schemas for all 4 AI features and set `responseMimeType: 'application/json'`.
   - Parse raw text with `JSON.parse()` and validate with matching **Zod** schemas before returning from the service layer.
   - Cross-check all AI-returned `evidenceRefs` / `citedRefs` against valid `ref_code`s in SQLite and strip any hallucinated IDs before saving or sending to the frontend.
6. **Graceful Error Handling:**
   - Wrap SDK calls with a 40-second timeout, 1 automatic retry on transient `503` or malformed JSON, and map failures to clean domain error codes (`AI_RATE_LIMITED`, `AI_TIMEOUT`, `AI_PARSE_ERROR`, `AI_UPSTREAM_ERROR`) so the frontend shows actionable retry banners instead of crashing.

---

## 5. Database Schema (SQLite)

Create these 6 flat tables in `backend/src/db/sqlite.ts`:

```sql
CREATE TABLE IF NOT EXISTS workspaces (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  mode TEXT NOT NULL CHECK(mode IN ('personal', 'team')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS members (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  name TEXT NOT NULL,
  role_label TEXT,
  access_pin TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS sources (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id TEXT NOT NULL,
  member_id TEXT NOT NULL,
  title TEXT NOT NULL,
  source_type TEXT NOT NULL CHECK(source_type IN ('journal', 'csv', 'calendar', 'retro')),
  is_private INTEGER NOT NULL DEFAULT 0,
  share_with_team INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
  FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS source_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source_id INTEGER NOT NULL,
  workspace_id TEXT NOT NULL,
  member_id TEXT NOT NULL,
  ref_code TEXT NOT NULL,
  entry_date TEXT,
  content TEXT NOT NULL,
  is_private INTEGER NOT NULL DEFAULT 0,
  share_with_team INTEGER NOT NULL DEFAULT 1,
  UNIQUE(workspace_id, ref_code),
  FOREIGN KEY (source_id) REFERENCES sources(id) ON DELETE CASCADE,
  FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS insights (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id TEXT NOT NULL,
  scope TEXT NOT NULL CHECK(scope IN ('member', 'team')),
  member_id TEXT,
  category TEXT NOT NULL CHECK(category IN ('pattern', 'turning_point', 'blind_spot')),
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  evidence_refs TEXT NOT NULL DEFAULT '[]',
  confidence TEXT NOT NULL CHECK(confidence IN ('strong', 'thin')),
  thin_evidence_note TEXT,
  is_private INTEGER NOT NULL DEFAULT 0,
  user_reshaped INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
  FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS artifacts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id TEXT NOT NULL,
  scope TEXT NOT NULL CHECK(scope IN ('member', 'team')),
  member_id TEXT,
  kind TEXT NOT NULL CHECK(kind IN ('chat_turn', 'year_plan', 'share_story')),
  payload TEXT NOT NULL,
  share_token TEXT UNIQUE,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
  FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE CASCADE
);
```

---

## 6. Structured AI Schemas (`backend/src/services/ai/schemas.ts`)

1. **`YearAnalysisResponse`** (Used by `analyzeYear`):
   - `insights`: Array of `{ category: 'pattern' | 'turning_point' | 'blind_spot', title: string, summary: string, evidenceRefs: string[], confidence: 'strong' | 'thin', thinEvidenceNote: string | null }`
2. **`ChatChallengeResponse`** (Used by `askAndChallenge`):
   - `answer`: string (direct evidence-backed response)
   - `citedRefs`: string[]
   - `honestyNote`: string | null (explicit note when evidence is thin or missing for the user's question)
   - `proposedInsightUpdates`: Array of `{ action: 'update' | 'create', targetInsightId: number | null, category: 'pattern' | 'turning_point' | 'blind_spot', title: string, summary: string, evidenceRefs: string[], confidence: 'strong' | 'thin', thinEvidenceNote: string | null }`
3. **`YearAheadPlanResponse`** (Used by `generatePlan`):
   - `theme`: string
   - `executiveSummary`: string
   - `focusAreas`: Array of `{ title: string, linkedInsightTitles: string[], whyItMatters: string, realisticHabits: string[], quarterlyMilestones: Array<{ quarter: 'Q1'|'Q2'|'Q3'|'Q4', milestone: string }>, blindSpotGuardrail: string }`
4. **`ShareableStoryResponse`** (Used by `generateStory`):
   - `headline`: string
   - `subtitle`: string
   - `sections`: Array of `{ heading: string, narrative: string }`
   - `keyHighlights`: string[]
   - `yearAheadPledge`: string

---

## 7. Backend API Design

### Workspace & Isolated Employee Management
- `GET /api/health` — Returns `{ status: 'ok', aiProvider, aiModel, reasoningModel }`.
- `GET /api/workspaces` — List workspace metadata.
- `POST /api/workspaces` — Create workspace + initial member with PIN.
- `POST /api/workspaces/seed` — Create a pre-populated **Demo Personal Workspace** or **Demo 2-Employee Team Workspace** (complete with realistic journal notes, expense CSV rows, calendar exports, and private canary items) for instant 1-click evaluator testing.
- `POST /api/workspaces/:wsId/members` — Add a new isolated employee (`name`, `roleLabel`, `accessPin`) to a team workspace.
- `GET /api/workspaces/:wsId` — Workspace overview: member list (with counts of total vs. team-shared sources, NO PINs or private data) + `team`-scope insights, chat, plan, and story metadata.
- `GET /api/workspaces/:wsId/members/:memberId` — Requires `x-member-pin` header matching `members.access_pin`. Returns that employee's isolated sources, entries, `member`-scope insights, chat history, plan, and story.

### Ingestion & Two-Tier Privacy (Requires `x-member-pin`)
- `POST /api/workspaces/:wsId/members/:memberId/sources` — Multipart file upload (`.txt`, `.md`, `.csv`, `.ics`) or JSON text paste (`title`, `sourceType`, `rawText`, `isPrivate`, `shareWithTeam`).
  - **Parser Rules:**
    - `.txt` / `.md`: Split by double newline or markdown date headings; extract ISO/human dates if present; assign `S{sourceId}-E{1..N}`.
    - `.csv`: Parse headers + rows with `csv-parse/sync`; format each row as `"Col1: Val1 | Col2: Val2"`; detect date column if present. If a CSV exceeds 350 rows, store the first 300 rows + monthly/category summary rows so prompts stay fast and crisp.
    - `.ics`: Parse `BEGIN:VEVENT` ... `END:VEVENT` blocks (`DTSTART`, `DTEND`, `SUMMARY`, `DESCRIPTION`) into clean readable event lines.
- `PATCH /api/workspaces/:wsId/members/:memberId/privacy` — Toggle `isPrivate` and/or `shareWithTeam` on `{ targetType: 'source' | 'entry' | 'insight', targetId }`. Cascading rule: marking a `source` private updates all its `source_entries` to `is_private = 1, share_with_team = 0`.

### Scoped AI Workflows (`scope = 'member'` with `x-member-pin`, OR `scope = 'team'` across team-shared data)
- `GET /api/workspaces/:wsId/entries/:refCode` — Fetch single entry for citation popover. Enforce access: if `scope=team` or caller lacks owning member's PIN, reject (`403`) if entry has `is_private = 1` or `share_with_team = 0`.
- `POST /api/workspaces/:wsId/analyze` — Body: `{ scope: 'member' | 'team', memberId?: string }`.
  - For `member` scope (verify PIN): pass all entries belonging to `memberId` (including private ones, so personal reflection is honest). Preserve `user_reshaped = 1` insights unless `overwriteReshaped: true` is passed.
  - For `team` scope: pass **only** entries across the workspace where `is_private = 0 AND share_with_team = 1`, prefixed with employee name (`[Member: Aarav] [S1-E4] ...`).
- `POST /api/workspaces/:wsId/chat` — Body: `{ scope, memberId?, message }`. Runs Q&A / conclusion challenge against the matching scoped entries + active insights; stores `chat_turn` artifact; returns answer, citations, `honestyNote`, and `proposedInsightUpdates`.
- `PATCH /api/workspaces/:wsId/insights/:insightId` — Apply a proposed reshape or inline edit (`title`, `summary`, `category`, `confidence`, `isPrivate`); sets `user_reshaped = 1` (verify member PIN if `scope = 'member'`).
- `POST /api/workspaces/:wsId/plan` — Body: `{ scope, memberId? }`. Generates `year_plan` from active scoped insights (including reshaped ones).
- `POST /api/workspaces/:wsId/story` — Body: `{ scope, memberId? }`.
  - **Hard Privacy Filter (CRITICAL):**
    1. Query allowed entries: `is_private = 0` (and `share_with_team = 1` if `scope = 'team'`). Build a `Set` of allowed `ref_code`s.
    2. Filter active scoped insights: keep only insights where `is_private = 0` **AND** every `ref_code` in `insight.evidence_refs` is inside the allowed `ref_code` Set (taint protection if a user marked an entry private *after* analysis).
    3. Pass **only** those sanitized insights and non-private entries to `aiService.generateStory()`.
    4. Save `share_story` with a random URL-safe `share_token`.
- `GET /api/share/:shareToken` — Public read-only endpoint returning only the `share_story` JSON + workspace/member display title. Zero private fields queried.

---

## 8. Connected Frontend User Experience
Keep the UI clean, fast, and obviously connected across 4 workflow tabs, with a clear **Scope Switcher** at the top of a Team Workspace:
- **Landing / Workspace Picker:**
  - Create Personal or Team Workspace, OR click **"Load Demo Personal Year"** / **"Load Demo Team Year (2 Employees)"** for instant evaluation.
- **Workspace Top Bar (Team vs. Employee Isolation Switcher):**
  - Tabs for each Employee Profile (clicking prompts for that employee's 4-digit PIN if unlocked, storing PIN in `sessionStorage` per tab so 2–3 simultaneous browser users stay isolated) + a **"Team Rollup View"** tab (shows combined team insights from `share_with_team = 1` data only).
- **4 Connected Workflow Steps inside the Active View:**
  1. **Step 1: Sources & Privacy** — Drag/upload `.csv`, `.ics`, `.txt`, `.md` or paste notes. Expand any source to inspect parsed `[S1-E1]` rows and toggle `Private` (lock icon) or `Share with Team` (users icon).
  2. **Step 2: Evidence-Backed Insights** — "Analyze Year" button. Displays **Patterns**, **Turning Points**, and **Blind Spots** cards. Each card shows:
     - Clickable `[S1-E4]` citation badges (opens modal/drawer with exact raw row/note).
     - Amber **"Thin Evidence"** badge + plain admission note whenever `confidence === 'thin'`.
     - **"Reshaped by User"** badge if modified, inline **Edit / Reshape** button, and `Private` lock toggle.
  3. **Step 3: Ask & Challenge Conclusions** — Split view or drawer showing active insights alongside Q&A chat. Include quick-prompt chips (e.g., *"Which months drained me most, and why?"*, *"Where is the evidence thinnest?"*). When the user challenges a conclusion and the AI returns `proposedInsightUpdates`, render an inline **"Apply Reshaped Conclusion"** card button that immediately updates Step 2's insights.
  4. **Step 4: Year-Ahead Plan & Shareable Story** —
     - Left/Top section: **Generate Realistic Year-Ahead Plan** (renders theme, habits, Q1–Q4 milestones, and blind-spot guardrails tied to reshaped insights).
     - Right/Bottom section: **Privacy Audit & Shareable Story** — explicitly displays *"Excluded X private entries and Y private/tainted insights"*, generates the story, provides a copyable `/share/:token` link, and opens the clean public story route.

---

## 9. Step-by-Step Implementation Tasks (Execute in Order)

### Task 1: Monorepo, Environment Config & SQLite WAL Foundation
- **Build:** Root `package.json`, `backend/` TypeScript + Express setup, `env.ts` Zod validator, `sqlite.ts` with all 6 tables + WAL mode, and `workspaces.routes.ts` (create workspace, add member, PIN check middleware/helper).
- **Verify:** `GET /api/health` returns 200; creating a workspace and fetching a member endpoint returns `403` without `x-member-pin` and `200` with the matching PIN.

### Task 2: Multi-Format Parsers, Two-Tier Privacy & Demo Seed Generator
- **Build:** Parsers for `.txt`/`.md`, `.csv` (with >350-row summarization guard), and `.ics` (`backend/src/parsers/`). Implement `POST /sources`, `PATCH /privacy` (with cascade), `GET /entries/:refCode`, and `POST /api/workspaces/seed` (rich personal + 2-employee team datasets containing deliberate blind spots, thin-evidence areas, and private canary strings like `"PRIVATE_MEDICAL_LEAVE_OCT"` and `"PRIVATE_SALARY_BONUS"`).
- **Verify:** Seed a team workspace and verify Employee A's private entries cannot be fetched with Employee B's PIN or via team scope.

### Task 3: Dedicated `@google/genai` Service Layer & Schemas
- **Build:** `backend/src/services/ai/types.ts`, `schemas.ts` (`@google/genai` `Type` + `zod` schemas), `gemini.provider.ts` (using `@google/genai`, 40s timeout, JSON + Zod validation, automatic `429` fallback from `AI_REASONING_MODEL` to `AI_MODEL`), and `index.ts` factory.
- **Verify:** Unit/smoke call each of the 4 methods with small fixture data; confirm valid typed responses and proper error mapping on invalid input.

### Task 4: Core AI Business Routes & Hard Privacy Gate
- **Build:** `POST /analyze`, `POST /chat`, `PATCH /insights/:id`, `POST /plan`, `POST /story`, and public `GET /api/share/:shareToken`. Implement backend citation sanitization (strip non-existent `ref_code`s) and the taint-aware hard privacy filter before `generateStory()`.
- **Verify:** Run Analyze -> Chat Reshape -> Plan -> Story on the seeded workspace; verify `"PRIVATE_MEDICAL_LEAVE_OCT"` appears in personal private entries, is referenced in personal insights if relevant, and is **100% absent** from `/api/share/:shareToken` and Team Rollup endpoints.

### Task 5: React + Tailwind Connected Frontend & Production Static Serving
- **Build:** Vite React app in `frontend/` implementing Workspace Picker (with 1-click Demo Seed buttons), Employee PIN unlock & Team Rollup switcher, the 4 connected workflow tabs, citation inspection modal, error/retry banners, and `/share/:shareToken` public reader view. Verify `npm run build` serves frontend + API together from Express on port 3000.
- **Verify:** Complete end-to-end browser walkthrough across 2 simultaneous browser tabs (Employee 1 + Employee 2 -> Team Rollup -> Public Share URL).

---

## 10. Verification & Acceptance Checklist
Before declaring the build complete, verify all 6 checks pass:
- [ ] **Multi-Format & Citations:** Uploading `.csv`, `.ics`, and `.md` produces `[S#-E#]` citations on every insight, and every citation chip opens real underlying data (zero hallucinated IDs).
- [ ] **Honest Thin-Evidence Admission:** Sparse topics trigger `confidence: "thin"` with a clear `thin_evidence_note` visible in the UI.
- [ ] **Ask & Reshape Continuity:** Challenging a conclusion in chat (or editing inline) updates the insight (`user_reshaped = 1`), and regenerating the Year-Ahead Plan clearly incorporates the reshaped conclusion.
- [ ] **Strict Employee & Privacy Isolation:** Employee A cannot view Employee B's space without Employee B's PIN; Team Rollup excludes `share_with_team = 0` and `is_private = 1` items; `/share/:shareToken` contains zero private text or private-tainted insights.
- [ ] **AI Architecture Compliance:** `@google/genai` is confined strictly to `backend/src/services/ai/`, uses `responseSchema` + Zod validation, reads `AI_PROVIDER`/`AI_MODEL`/`GEMINI_API_KEY` from backend `.env`, and handles `429`/timeouts without crashing the server.
- [ ] **2–3 Concurrent Users & Self-Host Build:** Running 2–3 simultaneous browser sessions triggers zero SQLite lock errors, and `NODE_ENV=production npm start` serves the entire app cleanly from a single port.