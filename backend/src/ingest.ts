import { db } from './db/sqlite.js';
import { parseByFormat, type Format } from './parsers/index.js';
import { HttpError } from './routes/workspaces.routes.js';

export type SourceType = 'journal' | 'csv' | 'calendar' | 'retro';

/** Parses `rawText` and stores one source + its entries (ref codes S{sourceId}-E{n}). Private forces share_with_team = 0. */
export function createSource(a: {
  wsId: string;
  memberId: string;
  title: string;
  sourceType: SourceType;
  format: Format;
  rawText: string;
  isPrivate: boolean;
  shareWithTeam: boolean;
}) {
  const entries = parseByFormat(a.format, a.rawText);
  if (!entries.length) throw new HttpError(400, 'No entries could be parsed from this source');
  const priv = a.isPrivate ? 1 : 0;
  const share = priv ? 0 : a.shareWithTeam ? 1 : 0;
  return db.transaction(() => {
    const sourceId = Number(
      db
        .prepare(
          'INSERT INTO sources (workspace_id, member_id, title, source_type, is_private, share_with_team) VALUES (?, ?, ?, ?, ?, ?)',
        )
        .run(a.wsId, a.memberId, a.title, a.sourceType, priv, share).lastInsertRowid,
    );
    const ins = db.prepare(
      'INSERT INTO source_entries (source_id, workspace_id, member_id, ref_code, entry_date, content, is_private, share_with_team) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    );
    entries.forEach((e, i) => ins.run(sourceId, a.wsId, a.memberId, `S${sourceId}-E${i + 1}`, e.date, e.content, priv, share));
    return { sourceId, entryCount: entries.length };
  })();
}
