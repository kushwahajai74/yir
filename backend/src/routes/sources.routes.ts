import { Router } from 'express';
import multer from 'multer';
import path from 'node:path';
import { z } from 'zod';
import { db } from '../db/sqlite.js';
import { createSource, type SourceType } from '../ingest.js';
import type { Format } from '../parsers/index.js';
import { verifyPin } from '../pin.js';
import { assertPinNotLocked, clearPinFailures, recordPinFailure } from '../rateLimit.js';
import { HttpError, requireMemberPin } from './workspaces.routes.js';

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

// Accepts true/false/1/0/"true"/"false"/"1"/"0" (JSON and multipart form values).
const flag = z.preprocess(
  (v) => (v === true || v === 1 || v === 'true' || v === '1' ? true : v === false || v === 0 || v === 'false' || v === '0' ? false : v),
  z.boolean(),
);

const sourceInput = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  sourceType: z.enum(['journal', 'csv', 'calendar', 'retro']).optional(),
  rawText: z.string().optional(),
  isPrivate: flag.default(false),
  shareWithTeam: flag.default(true),
});

const FILE_TYPES: Record<string, { format: Format; sourceType: SourceType }> = {
  '.txt': { format: 'text', sourceType: 'journal' },
  '.md': { format: 'text', sourceType: 'journal' },
  '.csv': { format: 'csv', sourceType: 'csv' },
  '.ics': { format: 'ics', sourceType: 'calendar' },
};
const TYPE_FORMAT: Record<SourceType, Format> = { journal: 'text', retro: 'text', csv: 'csv', calendar: 'ics' };

export const sourcesRouter = Router();

sourcesRouter.post(
  '/workspaces/:wsId/members/:memberId/sources',
  (req, _res, next) => {
    requireMemberPin(req, req.params.wsId as string, req.params.memberId as string); // PIN check before accepting an upload
    next();
  },
  upload.single('file'),
  (req, res) => {
    const wsId = req.params.wsId as string;
    const memberId = req.params.memberId as string;
    const body = sourceInput.parse(req.body ?? {});

    let rawText: string, format: Format, sourceType: SourceType, title: string;
    if (req.file) {
      const kind = FILE_TYPES[path.extname(req.file.originalname).toLowerCase()];
      if (!kind) throw new HttpError(400, 'Unsupported file type (use .txt, .md, .csv or .ics)');
      rawText = req.file.buffer.toString('utf8');
      format = kind.format;
      sourceType = body.sourceType ?? kind.sourceType;
      title = body.title ?? req.file.originalname;
    } else {
      if (!body.rawText?.trim()) throw new HttpError(400, 'Provide a file or rawText');
      if (!body.sourceType) throw new HttpError(400, 'sourceType is required for pasted text');
      rawText = body.rawText;
      sourceType = body.sourceType;
      format = TYPE_FORMAT[sourceType];
      title = body.title ?? 'Pasted notes';
    }

    const { sourceId, entryCount } = createSource({
      wsId, memberId, title, sourceType, format, rawText,
      isPrivate: body.isPrivate,
      shareWithTeam: body.shareWithTeam,
    });
    const source = db.prepare('SELECT * FROM sources WHERE id = ?').get(sourceId);
    res.status(201).json({ source, entryCount });
  },
);

const privacyInput = z.object({
  targetType: z.enum(['source', 'entry', 'insight']),
  targetId: z.number().int(),
  isPrivate: flag.optional(),
  shareWithTeam: flag.optional(),
});

type Flags = { is_private: number; share_with_team: number };

sourcesRouter.patch('/workspaces/:wsId/members/:memberId/privacy', (req, res) => {
  const wsId = req.params.wsId as string;
  const memberId = req.params.memberId as string;
  requireMemberPin(req, wsId, memberId);
  const b = privacyInput.parse(req.body);
  if (b.isPrivate === undefined && b.shareWithTeam === undefined) throw new HttpError(400, 'Provide isPrivate and/or shareWithTeam');

  db.transaction(() => {
    if (b.targetType === 'source') {
      const s = db.prepare('SELECT * FROM sources WHERE id = ? AND member_id = ?').get(b.targetId, memberId) as Flags | undefined;
      if (!s) throw new HttpError(404, 'Source not found');
      const wasPrivate = !!s.is_private;
      const priv = b.isPrivate ?? wasPrivate;
      const share = priv ? 0 : (b.shareWithTeam ?? !!s.share_with_team) ? 1 : 0;
      db.prepare('UPDATE sources SET is_private = ?, share_with_team = ? WHERE id = ?').run(priv ? 1 : 0, share, b.targetId);
      if (priv) {
        db.prepare('UPDATE source_entries SET is_private = 1, share_with_team = 0 WHERE source_id = ?').run(b.targetId);
      } else if (wasPrivate) {
        // un-private: entries follow the source; share stays whatever the source says (0 unless explicitly shared)
        db.prepare('UPDATE source_entries SET is_private = 0, share_with_team = ? WHERE source_id = ?').run(share, b.targetId);
      } else {
        db.prepare('UPDATE source_entries SET share_with_team = ? WHERE source_id = ? AND is_private = 0').run(share, b.targetId);
      }
    } else if (b.targetType === 'entry') {
      const e = db
        .prepare(
          'SELECT e.*, s.is_private AS source_private FROM source_entries e JOIN sources s ON s.id = e.source_id WHERE e.id = ? AND e.member_id = ?',
        )
        .get(b.targetId, memberId) as (Flags & { source_private: number }) | undefined;
      if (!e) throw new HttpError(404, 'Entry not found');
      const priv = b.isPrivate ?? !!e.is_private;
      if (!priv && e.source_private) throw new HttpError(400, 'Entry belongs to a private source; un-private the source first');
      const share = priv ? 0 : (b.shareWithTeam ?? !!e.share_with_team) ? 1 : 0;
      db.prepare('UPDATE source_entries SET is_private = ?, share_with_team = ? WHERE id = ?').run(priv ? 1 : 0, share, b.targetId);
    } else {
      if (b.isPrivate === undefined) throw new HttpError(400, 'Insights only support isPrivate');
      const r = db
        .prepare("UPDATE insights SET is_private = ?, updated_at = datetime('now') WHERE id = ? AND member_id = ? AND scope = 'member'")
        .run(b.isPrivate ? 1 : 0, b.targetId, memberId);
      if (!r.changes) throw new HttpError(404, 'Insight not found');
    }
  })();
  res.json({ ok: true });
});

// Citation popover. The owner's PIN sees anything; everyone else (team scope / no PIN) only non-private, team-shared entries.
sourcesRouter.get('/workspaces/:wsId/entries/:refCode', (req, res) => {
  const row = db
    .prepare(
      `SELECT e.ref_code, e.entry_date, e.content, e.is_private, e.share_with_team, e.member_id,
              m.name AS member_name, m.access_pin, s.title AS source_title, s.source_type
       FROM source_entries e JOIN members m ON m.id = e.member_id JOIN sources s ON s.id = e.source_id
       WHERE e.workspace_id = ? AND e.ref_code = ?`,
    )
    .get(req.params.wsId, req.params.refCode) as
    | (Flags & { member_id: string; access_pin: string; ref_code: string; entry_date: string | null; content: string; member_name: string; source_title: string; source_type: string })
    | undefined;
  if (!row) throw new HttpError(404, 'Entry not found');
  const pin = req.header('x-member-pin');
  const restricted = !!row.is_private || !row.share_with_team;
  let isOwner = false;
  if (pin && restricted) {
    // the PIN only decides the outcome here, so this is the only place it can be guessed: count wrong tries like anywhere else
    assertPinNotLocked(req, row.member_id);
    isOwner = verifyPin(pin, row.access_pin);
    if (isOwner) clearPinFailures(req, row.member_id);
    else recordPinFailure(req, row.member_id);
  }
  if (restricted && !isOwner) throw new HttpError(403, 'This entry is not shared');
  const { access_pin, member_id, ...entry } = row;
  res.json(entry);
});
