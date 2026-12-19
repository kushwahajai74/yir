import { Router, type Request } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { db, isTeamVisible, parseInsight, teamSharedRefDates } from '../db/sqlite.js';
import { HttpError } from '../http.js';
import { hashPin, verifyPin } from '../pin.js';
import { assertPinNotLocked, clearPinFailures, rateLimit, recordPinFailure } from '../rateLimit.js';

export { HttpError }; // other route files import it from here

const pinSchema = z.string().min(4).max(12);
const memberInput = z.object({
  name: z.string().trim().min(1).max(80),
  roleLabel: z.string().trim().max(80).optional(),
  accessPin: pinSchema,
});
const createWorkspaceInput = z.object({
  name: z.string().trim().min(1).max(120),
  mode: z.enum(['personal', 'team']),
  member: memberInput,
});

const MAX_TEAM_MEMBERS = 3;

type MemberRow = {
  id: string;
  workspace_id: string;
  name: string;
  role_label: string | null;
  access_pin: string;
  created_at: string;
};

const publicMember = ({ access_pin, ...rest }: MemberRow) => rest;

/** Loads the member (404 if absent from this workspace) and enforces x-member-pin (403). Reused by later tasks. */
export function requireMemberPin(req: Request, wsId: string, memberId: string): MemberRow {
  const member = db
    .prepare('SELECT * FROM members WHERE id = ? AND workspace_id = ?')
    .get(memberId, wsId) as MemberRow | undefined;
  if (!member) throw new HttpError(404, 'Member not found');
  const pin = req.header('x-member-pin');
  if (!pin) throw new HttpError(403, 'Invalid or missing x-member-pin'); // no guess made, nothing to count
  assertPinNotLocked(req, member.id); // too many wrong guesses: refuse even the right PIN for a while
  if (!verifyPin(pin, member.access_pin)) {
    recordPinFailure(req, member.id);
    throw new HttpError(403, 'Invalid or missing x-member-pin');
  }
  clearPinFailures(req, member.id);
  return member;
}

function requireWorkspace(wsId: string) {
  const ws = db.prepare('SELECT * FROM workspaces WHERE id = ?').get(wsId) as
    | { id: string; name: string; mode: 'personal' | 'team'; created_at: string }
    | undefined;
  if (!ws) throw new HttpError(404, 'Workspace not found');
  return ws;
}

const insertMember = db.prepare(
  'INSERT INTO members (id, workspace_id, name, role_label, access_pin) VALUES (?, ?, ?, ?, ?)',
);

export const workspacesRouter = Router();

workspacesRouter.get('/workspaces', (_req, res) => {
  res.json(db.prepare('SELECT id, name, mode, created_at FROM workspaces ORDER BY created_at DESC').all());
});

workspacesRouter.post('/workspaces', rateLimit('create'), (req, res) => {
  const body = createWorkspaceInput.parse(req.body);
  const wsId = randomUUID();
  const memberId = randomUUID();
  db.transaction(() => {
    db.prepare('INSERT INTO workspaces (id, name, mode) VALUES (?, ?, ?)').run(wsId, body.name, body.mode);
    insertMember.run(memberId, wsId, body.member.name, body.member.roleLabel ?? null, hashPin(body.member.accessPin));
  })();
  res.status(201).json({ workspace: requireWorkspace(wsId), memberId });
});

workspacesRouter.post('/workspaces/:wsId/members', (req, res) => {
  const ws = requireWorkspace(req.params.wsId);
  if (ws.mode !== 'team') throw new HttpError(400, 'Personal workspaces have exactly one member');
  const { count } = db.prepare('SELECT COUNT(*) AS count FROM members WHERE workspace_id = ?').get(ws.id) as {
    count: number;
  };
  if (count >= MAX_TEAM_MEMBERS) throw new HttpError(400, `Team workspaces are limited to ${MAX_TEAM_MEMBERS} members`);
  const body = memberInput.parse(req.body);
  const id = randomUUID();
  insertMember.run(id, ws.id, body.name, body.roleLabel ?? null, hashPin(body.accessPin));
  res.status(201).json(publicMember(db.prepare('SELECT * FROM members WHERE id = ?').get(id) as MemberRow));
});

// Overview: no PINs, no private data. Only counts, plus team-scope outputs.
workspacesRouter.get('/workspaces/:wsId', (req, res) => {
  const ws = requireWorkspace(req.params.wsId);
  const members = db
    .prepare(
      `SELECT m.id, m.name, m.role_label,
        (SELECT COUNT(*) FROM sources s WHERE s.member_id = m.id) AS total_sources,
        (SELECT COUNT(*) FROM sources s WHERE s.member_id = m.id AND s.is_private = 0 AND s.share_with_team = 1) AS team_shared_sources
       FROM members m WHERE m.workspace_id = ? ORDER BY m.created_at`,
    )
    .all(ws.id);
  const refDates = teamSharedRefDates(ws.id); // one scan: its keys are the team-visible refs
  const shared = new Set(Object.keys(refDates));
  const insights = db
    .prepare("SELECT * FROM insights WHERE workspace_id = ? AND scope = 'team' ORDER BY id")
    .all(ws.id)
    .map((i) => parseInsight(i as { evidence_refs: string; is_private: number }))
    .filter((i) => isTeamVisible(i, shared));
  const artifacts = db
    .prepare(
      "SELECT id, kind, payload, share_token, updated_at FROM artifacts WHERE workspace_id = ? AND scope = 'team' ORDER BY id",
    )
    .all(ws.id);
  res.json({ workspace: ws, members, insights, artifacts, refDates });
});

// Isolated member view: requires the member's PIN.
workspacesRouter.get('/workspaces/:wsId/members/:memberId', (req, res) => {
  const { wsId, memberId } = req.params;
  const member = requireMemberPin(req, wsId, memberId);
  res.json({
    member: publicMember(member),
    sources: db.prepare('SELECT * FROM sources WHERE member_id = ? ORDER BY id').all(memberId),
    entries: db.prepare('SELECT * FROM source_entries WHERE member_id = ? ORDER BY id').all(memberId),
    insights: db
      .prepare("SELECT * FROM insights WHERE member_id = ? AND scope = 'member' ORDER BY id")
      .all(memberId)
      .map((i) => parseInsight(i as { evidence_refs: string })),
    artifacts: db.prepare("SELECT * FROM artifacts WHERE member_id = ? AND scope = 'member' ORDER BY id").all(memberId),
  });
});
