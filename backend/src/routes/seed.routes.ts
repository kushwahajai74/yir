import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { db } from '../db/sqlite.js';
import { AARAV, MEERA, type SeedSource } from '../demoData.js';
import { hashPin } from '../pin.js';
import { rateLimit } from '../rateLimit.js';
import { createSource } from '../ingest.js';

// ---------- seeding ----------

function addMember(wsId: string, name: string, roleLabel: string, pin: string, sources: SeedSource[]) {
  const id = randomUUID();
  db.prepare('INSERT INTO members (id, workspace_id, name, role_label, access_pin) VALUES (?, ?, ?, ?, ?)').run(id, wsId, name, roleLabel, hashPin(pin));
  for (const s of sources) {
    const { sourceId } = createSource({
      wsId, memberId: id, title: s.title, sourceType: s.sourceType, format: s.format, rawText: s.text,
      isPrivate: !!s.isPrivate, shareWithTeam: s.shareWithTeam ?? true,
    });
    if (s.privateEntryMarker) {
      db.prepare('UPDATE source_entries SET is_private = 1, share_with_team = 0 WHERE source_id = ? AND content LIKE ?').run(
        sourceId, `%${s.privateEntryMarker}%`,
      );
    }
  }
  return { id, name, roleLabel, pin };
}

function seedWorkspace(type: 'personal' | 'team') {
  return db.transaction(() => {
    const wsId = randomUUID();
    const name = type === 'personal' ? 'Demo Personal Year' : 'Demo Team Year';
    db.prepare('INSERT INTO workspaces (id, name, mode) VALUES (?, ?, ?)').run(wsId, name, type);
    // Demo PINs are fixed and returned so evaluators can unlock the demo members.
    const members =
      type === 'personal'
        ? [addMember(wsId, 'Demo User', 'Software engineer', '1111', AARAV)]
        : [addMember(wsId, 'Aarav', 'Software engineer', '1111', AARAV), addMember(wsId, 'Meera', 'Product designer', '2222', MEERA)];
    return { workspace: { id: wsId, name, mode: type }, members };
  })();
}

export const seedRouter = Router();

seedRouter.post('/workspaces/seed', rateLimit('create'), (req, res) => {
  const { type } = z.object({ type: z.enum(['personal', 'team']) }).parse(req.body);
  res.status(201).json(seedWorkspace(type));
});
