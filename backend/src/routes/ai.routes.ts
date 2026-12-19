import { Router, type Request } from 'express';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { db, isTeamVisible, parseInsight, teamSharedRefs } from '../db/sqlite.js';
import { findLeaks, privateOnlyTerms } from '../privacy.js';
import { rateLimit } from '../rateLimit.js';
import { getAIProvider, type EntryInput, type InsightInput } from '../services/ai/index.js';
import { HttpError, requireMemberPin } from './workspaces.routes.js';

export const aiRouter = Router();

// ---------- scope resolution ----------

const scopeInput = z.object({ scope: z.enum(['member', 'team']), memberId: z.string().optional() });
type Ctx = { wsId: string; scope: 'member' | 'team'; memberId: string | null; label: string; title: string };

/** Validates scope (+ PIN for member scope) and builds the label the AI and the story title use. */
function resolve(req: Request, body: z.infer<typeof scopeInput>): Ctx {
  const wsId = req.params.wsId as string;
  const ws = db.prepare('SELECT id, name, mode FROM workspaces WHERE id = ?').get(wsId) as { id: string; name: string; mode: string } | undefined;
  if (!ws) throw new HttpError(404, 'Workspace not found');
  if (body.scope === 'member') {
    if (!body.memberId) throw new HttpError(400, 'memberId is required for member scope');
    const m = requireMemberPin(req, wsId, body.memberId);
    return { wsId, scope: 'member', memberId: m.id, label: m.role_label ? `${m.name} (${m.role_label})` : m.name, title: `${m.name}'s Year in Review` };
  }
  if (ws.mode !== 'team') throw new HttpError(400, 'Team scope requires a team workspace');
  const names = (db.prepare('SELECT name FROM members WHERE workspace_id = ? ORDER BY created_at').all(wsId) as { name: string }[]).map((m) => m.name).join(', ');
  return { wsId, scope: 'team', memberId: null, label: `Team "${ws.name}" (members: ${names})`, title: `${ws.name}: Team Year in Review` };
}

type EntryRow = { ref_code: string; entry_date: string | null; content: string; is_private: number; member_name: string };

/**
 * Entries visible to this scope.
 *  - team: ONLY is_private = 0 AND share_with_team = 1 (always).
 *  - member + publicOnly (story): only non-private entries of non-private sources.
 *  - member otherwise: everything the member owns, private included (honest personal reflection).
 */
const entryFilter = (ctx: Ctx, publicOnly: boolean) =>
  ctx.scope === 'team'
    ? 'e.workspace_id = ? AND e.is_private = 0 AND s.is_private = 0 AND e.share_with_team = 1'
    : `e.member_id = ?${publicOnly ? ' AND e.is_private = 0 AND s.is_private = 0' : ''}`;

/** Just the ref codes of the same entries (no text), for validating citations cheaply. */
function scopedRefs(ctx: Ctx): Set<string> {
  const rows = db
    .prepare(`SELECT e.ref_code FROM source_entries e JOIN sources s ON s.id = e.source_id WHERE ${entryFilter(ctx, false)}`)
    .all(ctx.scope === 'team' ? ctx.wsId : ctx.memberId) as { ref_code: string }[];
  return new Set(rows.map((r) => r.ref_code));
}

function scopedEntries(ctx: Ctx, publicOnly: boolean): EntryInput[] {
  const where = entryFilter(ctx, publicOnly);
  const rows = db
    .prepare(
      `SELECT e.ref_code, e.entry_date, e.content, e.is_private, m.name AS member_name
       FROM source_entries e JOIN sources s ON s.id = e.source_id JOIN members m ON m.id = e.member_id
       WHERE ${where} ORDER BY e.id`,
    )
    .all(ctx.scope === 'team' ? ctx.wsId : ctx.memberId) as EntryRow[];
  return rows.map((r) => ({
    refCode: r.ref_code,
    date: r.entry_date,
    content: r.content,
    memberName: ctx.scope === 'team' ? r.member_name : undefined,
    isPrivate: !!r.is_private,
  }));
}

type InsightRow = {
  id: number; scope: string; member_id: string | null; category: 'pattern' | 'turning_point' | 'blind_spot'; title: string; summary: string;
  evidence_refs: string[]; confidence: 'strong' | 'thin'; thin_evidence_note: string | null; is_private: number; user_reshaped: number; updated_at: string;
};

/** Private views are written to the person ("you"); team views name people. */
const voice = (ctx: Ctx) => (ctx.scope === 'member' ? ('you' as const) : ('names' as const));

const scopeWhere = (ctx: Ctx) =>
  ctx.scope === 'member' ? { sql: "scope = 'member' AND member_id = ?", arg: ctx.memberId } : { sql: "scope = 'team' AND workspace_id = ?", arg: ctx.wsId };

const loadInsights = (ctx: Ctx): InsightRow[] => {
  const w = scopeWhere(ctx);
  return (db.prepare(`SELECT * FROM insights WHERE ${w.sql} ORDER BY id`).all(w.arg) as { evidence_refs: string }[]).map((r) => parseInsight(r)) as unknown as InsightRow[];
};

const toInput = (r: InsightRow): InsightInput => ({
  id: r.id, category: r.category, title: r.title, summary: r.summary, evidenceRefs: r.evidence_refs,
  confidence: r.confidence, thinEvidenceNote: r.thin_evidence_note, userReshaped: !!r.user_reshaped,
});

/** Insights to show / feed the AI: all of a member's own; for team only non-private, non-tainted ones. */
const activeInsights = (ctx: Ctx) => {
  const all = loadInsights(ctx);
  if (ctx.scope === 'member') return all;
  const shared = teamSharedRefs(ctx.wsId);
  return all.filter((i) => isTeamVisible(i, shared));
};

const insertInsight = db.prepare(
  `INSERT INTO insights (workspace_id, scope, member_id, category, title, summary, evidence_refs, confidence, thin_evidence_note, user_reshaped)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
);

function saveArtifact(ctx: Ctx, kind: 'chat_turn' | 'year_plan' | 'share_story', payload: unknown, replace: boolean): string | null {
  const json = JSON.stringify(payload);
  if (replace) {
    const ex = db
      .prepare('SELECT id, share_token FROM artifacts WHERE workspace_id = ? AND kind = ? AND scope = ? AND member_id IS ?')
      .get(ctx.wsId, kind, ctx.scope, ctx.memberId) as { id: number; share_token: string | null } | undefined;
    if (ex) {
      db.prepare("UPDATE artifacts SET payload = ?, updated_at = datetime('now') WHERE id = ?").run(json, ex.id);
      return ex.share_token; // regenerating keeps the same share link
    }
  }
  const token = kind === 'share_story' ? randomBytes(18).toString('base64url') : null;
  db.prepare('INSERT INTO artifacts (workspace_id, scope, member_id, kind, payload, share_token) VALUES (?, ?, ?, ?, ?, ?)').run(
    ctx.wsId, ctx.scope, ctx.memberId, kind, json, token,
  );
  return token;
}

// ---------- analyze ----------

aiRouter.post('/workspaces/:wsId/analyze', rateLimit('ai'), async (req, res) => {
  const body = scopeInput.extend({ overwriteReshaped: z.boolean().optional() }).parse(req.body);
  const ctx = resolve(req, body);
  const entries = scopedEntries(ctx, false);
  if (!entries.length) throw new HttpError(400, 'No entries to analyze yet. Add sources first.');

  const out = await getAIProvider().analyzeYear({ scopeLabel: ctx.label, entries, addressAs: voice(ctx) });
  if (!out.insights.length) throw new HttpError(502, 'The AI returned no evidence-backed insights. Please try again.');

  const w = scopeWhere(ctx);
  db.transaction(() => {
    // user-reshaped insights survive unless overwriteReshaped is passed
    db.prepare(`DELETE FROM insights WHERE ${w.sql} AND (user_reshaped = 0 OR ?)`).run(w.arg, body.overwriteReshaped ? 1 : 0);
    for (const i of out.insights) {
      insertInsight.run(ctx.wsId, ctx.scope, ctx.memberId, i.category, i.title, i.summary, JSON.stringify(i.evidenceRefs), i.confidence, i.thinEvidenceNote, 0);
    }
  })();
  res.json({ insights: activeInsights(ctx) });
});

// ---------- chat ----------

aiRouter.post('/workspaces/:wsId/chat', rateLimit('ai'), async (req, res) => {
  const body = scopeInput.extend({ message: z.string().trim().min(1).max(4000) }).parse(req.body);
  const ctx = resolve(req, body);
  const entries = scopedEntries(ctx, false);
  if (!entries.length) throw new HttpError(400, 'No entries to ask about yet. Add sources first.');

  const out = await getAIProvider().askAndChallenge({
    scopeLabel: ctx.label, message: body.message, entries, insights: activeInsights(ctx).map(toInput), addressAs: voice(ctx),
  });
  saveArtifact(ctx, 'chat_turn', { message: body.message, ...out, createdAt: new Date().toISOString() }, false);
  res.json(out);
});

// ---------- insights: apply a reshape / inline edit / create from a proposal ----------

const insightFields = z.object({
  category: z.enum(['pattern', 'turning_point', 'blind_spot']),
  title: z.string().trim().min(1).max(200),
  summary: z.string().trim().min(1).max(3000),
  confidence: z.enum(['strong', 'thin']),
  thinEvidenceNote: z.string().trim().max(500).nullish(),
  evidenceRefs: z.array(z.string()).min(1).max(40),
});
const THIN_DEFAULT = 'Evidence for this is limited; more records would be needed to be sure.';

const validRefs = (ctx: Ctx, refs: string[]) => {
  const ok = scopedRefs(ctx);
  return [...new Set(refs.filter((r) => ok.has(r)))];
};

// Needed so a chat proposal with action "create" can be applied (the plan's schema allows it).
aiRouter.post('/workspaces/:wsId/insights', (req, res) => {
  const body = scopeInput.merge(insightFields).parse(req.body);
  const ctx = resolve(req, body);
  const refs = validRefs(ctx, body.evidenceRefs);
  if (!refs.length) throw new HttpError(400, 'evidenceRefs must include at least one valid ref code in this scope');
  const note = body.confidence === 'thin' ? body.thinEvidenceNote || THIN_DEFAULT : null;
  const id = Number(insertInsight.run(ctx.wsId, ctx.scope, ctx.memberId, body.category, body.title, body.summary, JSON.stringify(refs), body.confidence, note, 1).lastInsertRowid);
  res.status(201).json(loadInsights(ctx).find((i) => i.id === id));
});

aiRouter.patch('/workspaces/:wsId/insights/:insightId', (req, res) => {
  const wsId = req.params.wsId as string;
  const row = db.prepare('SELECT * FROM insights WHERE id = ? AND workspace_id = ?').get(req.params.insightId, wsId) as
    | (Omit<InsightRow, 'evidence_refs'> & { evidence_refs: string })
    | undefined;
  if (!row) throw new HttpError(404, 'Insight not found');
  // member-scope insights need their owner's PIN; team insights are shared
  const ctx = resolve(req, row.scope === 'member' ? { scope: 'member', memberId: row.member_id ?? undefined } : { scope: 'team' });

  const b = insightFields.partial().extend({ isPrivate: z.boolean().optional() }).parse(req.body);
  if (!Object.keys(b).length) throw new HttpError(400, 'Nothing to update');
  const refs = b.evidenceRefs ? validRefs(ctx, b.evidenceRefs) : (JSON.parse(row.evidence_refs) as string[]);
  if (b.evidenceRefs && !refs.length) throw new HttpError(400, 'evidenceRefs must include at least one valid ref code in this scope');

  const confidence = b.confidence ?? row.confidence;
  const note = confidence === 'strong' ? null : b.thinEvidenceNote || row.thin_evidence_note || THIN_DEFAULT;
  const { isPrivate, ...content } = b;
  db.prepare(
    `UPDATE insights SET category = ?, title = ?, summary = ?, evidence_refs = ?, confidence = ?, thin_evidence_note = ?,
       is_private = ?, user_reshaped = ?, updated_at = datetime('now') WHERE id = ?`,
  ).run(
    b.category ?? row.category, b.title ?? row.title, b.summary ?? row.summary, JSON.stringify(refs), confidence, note,
    isPrivate === undefined ? row.is_private : isPrivate ? 1 : 0,
    Object.keys(content).length ? 1 : row.user_reshaped, // a pure privacy toggle is not a reshape
    row.id,
  );
  res.json(loadInsights(ctx).find((i) => i.id === row.id));
});

// ---------- plan ----------

aiRouter.post('/workspaces/:wsId/plan', rateLimit('ai'), async (req, res) => {
  const ctx = resolve(req, scopeInput.parse(req.body));
  const insights = activeInsights(ctx);
  if (!insights.length) throw new HttpError(400, 'Run the analysis first: there are no insights to plan from.');
  const plan = await getAIProvider().generatePlan({ scopeLabel: ctx.label, insights: insights.map(toInput), addressAs: voice(ctx) });
  const payload = { ...plan, generatedAt: new Date().toISOString(), reshapedInsightsUsed: insights.filter((i) => i.user_reshaped).length };
  saveArtifact(ctx, 'year_plan', payload, true);
  res.json(payload);
});

// ---------- story (hard privacy gate) ----------

aiRouter.post('/workspaces/:wsId/story', rateLimit('ai'), async (req, res) => {
  const ctx = resolve(req, scopeInput.parse(req.body));

  // 1. allowed entries: non-private only (and team-shared only for team scope)
  const allowedEntries = scopedEntries(ctx, true);
  if (!allowedEntries.length) throw new HttpError(400, 'No shareable (non-private) entries to build a story from.');
  const allowedRefs = new Set(allowedEntries.map((e) => e.refCode));

  // 2. allowed insights: not private, every cited ref allowed (taint), and no wording that exists only in hidden entries
  const universe = db
    .prepare(`SELECT ref_code, content, is_private FROM source_entries WHERE ${ctx.scope === 'member' ? 'member_id' : 'workspace_id'} = ?`)
    .all(ctx.scope === 'member' ? ctx.memberId : ctx.wsId) as { ref_code: string; content: string; is_private: number }[];
  const hidden = universe.filter((e) => !allowedRefs.has(e.ref_code));
  const terms = privateOnlyTerms(hidden.map((e) => e.content), allowedEntries.map((e) => e.content));
  const insightText = (i: InsightRow) => `${i.title} ${i.summary} ${i.thin_evidence_note ?? ''}`;

  const allInsights = loadInsights(ctx);
  const allowedInsights = allInsights.filter((i) => !i.is_private && i.evidence_refs.every((r) => allowedRefs.has(r)) && !findLeaks(insightText(i), terms).length);

  // audit numbers for the UI
  const privateEntries = universe.filter((e) => e.is_private).length;
  const audit = {
    excludedPrivateEntries: privateEntries,
    excludedUnsharedEntries: universe.length - allowedEntries.length - privateEntries,
    excludedInsights: allInsights.length - allowedInsights.length,
    entriesSent: allowedEntries.length,
    insightsSent: allowedInsights.length,
    usedInsightIds: allowedInsights.map((i) => i.id), // lets the UI show the owner exactly what wording went into the story
  };

  // 3. only sanitized data ever reaches the model; the finished story is scanned too and refused if it uses private-only wording
  const write = () => getAIProvider().generateStory({ scopeLabel: ctx.label, entries: allowedEntries, insights: allowedInsights.map(toInput) });
  const leaky = (st: object) => findLeaks(JSON.stringify(st), terms).length > 0;
  let story = await write();
  if (leaky(story)) story = await write(); // one retry; the input was already clean, so this is a backstop
  if (leaky(story)) throw new HttpError(422, 'The generated story reused wording that appears only in private records, so nothing was published. Try again, or mark the related conclusions private.');

  // 4. save with a URL-safe token (kept stable when regenerating)
  const token = saveArtifact(ctx, 'share_story', { title: ctx.title, story, audit, generatedAt: new Date().toISOString() }, true);
  res.json({ story, audit, shareToken: token, sharePath: `/share/${token}` });
});

// ---------- public read-only share ----------

aiRouter.get('/share/:shareToken', (req, res) => {
  const row = db.prepare("SELECT payload FROM artifacts WHERE kind = 'share_story' AND share_token = ?").get(req.params.shareToken) as { payload: string } | undefined;
  if (!row) throw new HttpError(404, 'Story not found');
  const { title, story, generatedAt } = JSON.parse(row.payload); // audit counts stay private to the owner
  res.json({ title, story, generatedAt });
});
