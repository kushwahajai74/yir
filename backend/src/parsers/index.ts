import { parseCsv } from './csv.js';
import { parseIcs } from './ics.js';
import { parseText } from './text.js';

export type ParsedEntry = { date: string | null; content: string };
export type Format = 'text' | 'csv' | 'ics';

export const parseByFormat = (format: Format, raw: string): ParsedEntry[] =>
  format === 'csv' ? parseCsv(raw) : format === 'ics' ? parseIcs(raw) : parseText(raw);
