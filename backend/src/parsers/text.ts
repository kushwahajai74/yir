import { findDate } from './dates.js';
import type { ParsedEntry } from './index.js';

const HEADING = /^#{1,6}\s+/;
const stripHash = (s: string) => s.replace(HEADING, '');

/** .txt/.md: split on markdown headings that contain a date; otherwise on blank lines. */
export function parseText(raw: string): ParsedEntry[] {
  const lines = raw.replace(/\r\n?/g, '\n').split('\n');
  const isDateHeading = (l: string) => HEADING.test(l) && findDate(l) !== null;
  return lines.some(isDateHeading) ? byDateHeadings(lines, isDateHeading) : byParagraphs(lines.join('\n'));
}

function byDateHeadings(lines: string[], isDateHeading: (l: string) => boolean): ParsedEntry[] {
  const out: ParsedEntry[] = [];
  let date: string | null = null;
  let buf: string[] = [];
  const flush = () => {
    const content = buf.join('\n').trim();
    const titleOnly = date === null && /^(#{1,6}\s[^\n]*\n?)+$/.test(content); // document title before the first dated heading
    if (content && !titleOnly) out.push({ date, content });
  };
  for (const l of lines) {
    if (isDateHeading(l)) {
      flush();
      date = findDate(l);
      buf = [stripHash(l)];
    } else buf.push(l);
  }
  flush();
  return out;
}

function byParagraphs(text: string): ParsedEntry[] {
  const out: ParsedEntry[] = [];
  let prefix = ''; // heading-only paragraphs are glued onto the next paragraph
  for (const p of text.split(/\n\s*\n/)) {
    const t = p.trim();
    if (!t) continue;
    if (/^#{1,6}\s[^\n]*$/.test(t)) {
      prefix += stripHash(t) + '\n';
      continue;
    }
    const content = prefix + t;
    prefix = '';
    out.push({ date: findDate(content.slice(0, 80)), content });
  }
  if (prefix.trim()) out.push({ date: null, content: prefix.trim() });
  return out;
}
