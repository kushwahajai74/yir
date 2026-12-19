import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { env } from '../env.js';
import { hashPin, isHashed } from '../pin.js';

fs.mkdirSync(path.dirname(path.resolve(env.DB_PATH)), { recursive: true });

export const db = new Database(env.DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('busy_timeout = 5000');
db.pragma('foreign_keys = ON');

db.exec(`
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
`);

// Indexes for the lookups the app does on every request (by workspace, member, source, scope). IF NOT EXISTS makes this safe on old databases.
db.exec(`
CREATE INDEX IF NOT EXISTS idx_members_workspace ON members(workspace_id);
CREATE INDEX IF NOT EXISTS idx_sources_member ON sources(member_id);
CREATE INDEX IF NOT EXISTS idx_entries_source ON source_entries(source_id);
CREATE INDEX IF NOT EXISTS idx_entries_member ON source_entries(member_id);
CREATE INDEX IF NOT EXISTS idx_entries_team_view ON source_entries(workspace_id, is_private, share_with_team);
CREATE INDEX IF NOT EXISTS idx_insights_scope ON insights(workspace_id, scope, member_id);
CREATE INDEX IF NOT EXISTS idx_artifacts_lookup ON artifacts(workspace_id, kind, scope, member_id);
`);

const compiled = new Map<string, Database.Statement<unknown[]>>();
/** Like db.prepare, but each distinct SQL text is parsed and compiled once and then reused (db.prepare re-parses it on every call). */
export function stmt(sql: string): Database.Statement<unknown[]> {
  let s = compiled.get(sql);
  if (!s) { s = db.prepare<unknown[]>(sql); compiled.set(sql, s); }
  return s;
}

/** One-time upgrade for databases made before PINs were hashed: any plain-text PIN is replaced by its hash. Safe to run on every start. */
export function hashLegacyPins(): number {
  const legacy = (db.prepare('SELECT id, access_pin FROM members').all() as { id: string; access_pin: string }[]).filter((m) => !isHashed(m.access_pin));
  const update = db.prepare('UPDATE members SET access_pin = ? WHERE id = ?');
  db.transaction(() => legacy.forEach((m) => update.run(hashPin(m.access_pin), m.id)))();
  return legacy.length;
}
const migrated = hashLegacyPins();
if (migrated) console.log(`Hashed ${migrated} plain-text PIN(s)`);

/** Insight row with evidence_refs decoded from its JSON text column. */
export const parseInsight = <T extends { evidence_refs: string }>(r: T) => ({ ...r, evidence_refs: JSON.parse(r.evidence_refs) as string[] });

/** ref_codes currently visible to the team rollup (entry and its source are non-private, entry is team-shared). */
export function teamSharedRefs(wsId: string): Set<string> {
  const rows = db
    .prepare(
      `SELECT e.ref_code FROM source_entries e JOIN sources s ON s.id = e.source_id
       WHERE e.workspace_id = ? AND e.is_private = 0 AND s.is_private = 0 AND e.share_with_team = 1`,
    )
    .all(wsId) as { ref_code: string }[];
  return new Set(rows.map((r) => r.ref_code));
}

/** Team-visible insight: not private AND every cited entry is still team-shared (taint check). */
export const isTeamVisible = (i: { is_private: number; evidence_refs: string[] }, refs: Set<string>) =>
  !i.is_private && i.evidence_refs.every((r) => refs.has(r));

/** ref_code -> entry_date for every entry visible to the team rollup (no content). Lets the UI place team evidence on the year. */
export function teamSharedRefDates(wsId: string): Record<string, string | null> {
  const rows = db
    .prepare(
      `SELECT e.ref_code, e.entry_date FROM source_entries e JOIN sources s ON s.id = e.source_id
       WHERE e.workspace_id = ? AND e.is_private = 0 AND s.is_private = 0 AND e.share_with_team = 1`,
    )
    .all(wsId) as { ref_code: string; entry_date: string | null }[];
  return Object.fromEntries(rows.map((r) => [r.ref_code, r.entry_date]));
}
