import type { ParsedEntry } from './index.js';

function when(v = ''): { date: string | null; text: string } {
  const m = v.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2}))?/);
  if (!m) return { date: null, text: v };
  const date = `${m[1]}-${m[2]}-${m[3]}`;
  return { date, text: m[4] ? `${date} ${m[4]}:${m[5]}` : date }; // ponytail: 'Z'/TZID ignored, times shown as written
}

const unescape = (s: string) => s.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1');

/** Each VEVENT -> "start -> end | SUMMARY | DESCRIPTION". */
export function parseIcs(raw: string): ParsedEntry[] {
  const text = raw.replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, ''); // unfold continuation lines
  const out: ParsedEntry[] = [];
  for (const [, body] of text.matchAll(/BEGIN:VEVENT\n([\s\S]*?)END:VEVENT/g)) {
    const p: Record<string, string> = {};
    for (const line of body.split('\n')) {
      const i = line.indexOf(':');
      if (i < 1) continue;
      const key = line.slice(0, i).split(';')[0].toUpperCase();
      if (!(key in p)) p[key] = unescape(line.slice(i + 1));
    }
    if (!p.SUMMARY && !p.DESCRIPTION) continue;
    const s = when(p.DTSTART);
    const e = p.DTEND ? when(p.DTEND) : null;
    const end = e && (e.date === s.date && e.text.length > 10 ? e.text.slice(11) : e.text);
    out.push({
      date: s.date,
      content: [`${s.text}${end ? ` -> ${end}` : ''}`, p.SUMMARY || '(no title)', p.DESCRIPTION].filter(Boolean).join(' | '),
    });
  }
  return out;
}
