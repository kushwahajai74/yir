import { parse } from 'csv-parse/sync';
import { findDate } from './dates.js';
import type { ParsedEntry } from './index.js';

const MAX_ROWS = 350;
const KEEP_ROWS = 300;

type Row = Record<string, string>;

/** Each row -> "Col: Val | Col: Val". Over 350 rows: first 300 rows + month/category summaries of ALL rows. */
export function parseCsv(raw: string): ParsedEntry[] {
  const rows: Row[] = parse(raw, { columns: true, skip_empty_lines: true, relax_column_count: true, trim: true, bom: true });
  if (!rows.length) return [];
  const cols = Object.keys(rows[0]);
  const dateCol = cols.find((c) => /date|day|time|when/i.test(c));
  const toEntry = (r: Row): ParsedEntry => ({
    date: dateCol ? findDate(r[dateCol] ?? '') : null,
    content: cols.map((c) => `${c}: ${r[c] ?? ''}`).join(' | '),
  });
  if (rows.length <= MAX_ROWS) return rows.map(toEntry);
  // ponytail: only the first 300 rows are kept verbatim; the summaries are what represent the rest
  return [...rows.slice(0, KEEP_ROWS).map(toEntry), ...summaries(rows, cols, dateCol)];
}

function summaries(rows: Row[], cols: string[], dateCol?: string): ParsedEntry[] {
  const amountCol = cols.find((c) => /amount|cost|price|total|hours|duration|spend/i.test(c));
  const catCol = cols.find((c) => c !== dateCol && c !== amountCol && /category|type|tag|project|activity/i.test(c));
  const out: ParsedEntry[] = [];
  const group = (label: string, key: (r: Row) => string | null, date: (k: string) => string | null) => {
    const g = new Map<string, { n: number; sum: number }>();
    for (const r of rows) {
      const k = key(r);
      if (!k) continue;
      const v = g.get(k) ?? { n: 0, sum: 0 };
      v.n++;
      if (amountCol) v.sum += parseFloat((r[amountCol] ?? '').replace(/[^0-9.\-]/g, '')) || 0;
      g.set(k, v);
    }
    for (const [k, v] of [...g].sort(([a], [b]) => a.localeCompare(b))) {
      const total = amountCol ? ` | ${amountCol} total: ${v.sum.toFixed(2)}` : '';
      out.push({ date: date(k), content: `Summary of all ${rows.length} rows - ${label} ${k}: ${v.n} rows${total}` });
    }
  };
  if (dateCol) group('month', (r) => findDate(r[dateCol] ?? '')?.slice(0, 7) ?? null, (k) => `${k}-01`);
  if (catCol) group(`${catCol}`, (r) => r[catCol] || null, () => null);
  return out;
}
