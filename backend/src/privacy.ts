// Defence in depth for the public story. Insight text written while the AI could see private entries may paraphrase them
// ("medical leave") while citing only public records, which the ref-based taint check cannot see. So we also look for wording
// that appears ONLY in hidden (private / unshared) entries and refuse to publish text that uses it.
// ponytail: lexical, so it catches shared wording but not synonyms. Upgrade path: re-analyse from public entries only.

const STOP = new Set(
  `a an and are as at be but by for from had has have he her his i in is it its me my of on or our she so that the their them then there these they this to was we were what when which who will with you your not no yes do did does done than too very also into over under about after before while during again here just only own same such can could would should may might must been being am if how all any both each few more most other some`.split(/\s+/),
);

// Single words that are rarely harmless when they occur only in hidden entries.
const SENSITIVE = new Set(
  ['medical', 'medication', 'surgery', 'surgical', 'hospital', 'diagnosis', 'diagnosed', 'illness', 'therapy', 'therapist', 'depression', 'anxiety', 'pregnant', 'pregnancy', 'salary', 'bonus', 'compensation', 'severance', 'layoff', 'lawsuit', 'divorce', 'immigration', 'recruiter', 'resignation', 'resign'],
);

// Light plural folding so "bonuses" matches "bonus" without mangling "bonus", "illness" or "diagnosis".
function stem(w: string): string {
  if (w.length <= 4) return w;
  if (w.endsWith('ies')) return w.slice(0, -3) + 'y';
  if (w.endsWith('es') && /(s|x|z|ch|sh)es$/.test(w)) return w.slice(0, -2);
  if (w.endsWith('s') && !/(ss|us|is)$/.test(w)) return w.slice(0, -1);
  return w;
}
const words = (s: string) => (s.toLowerCase().match(/[a-z0-9']+/g) ?? []).map(stem);

function bigrams(ws: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i + 1 < ws.length; i++) {
    const [a, b] = [ws[i], ws[i + 1]];
    if (a.length > 2 && b.length > 2 && !STOP.has(a) && !STOP.has(b)) out.push(`${a} ${b}`);
  }
  return out;
}

/** Wording (adjacent content-word pairs, plus a few sensitive single words) present in hidden entries but in no public entry. */
export function privateOnlyTerms(hiddenTexts: string[], publicTexts: string[]): Set<string> {
  const pub = new Set<string>();
  for (const t of publicTexts) {
    const ws = words(t);
    ws.forEach((w) => pub.add(w));
    bigrams(ws).forEach((b) => pub.add(b));
  }
  const out = new Set<string>();
  for (const t of hiddenTexts) {
    const ws = words(t);
    ws.forEach((w) => SENSITIVE.has(w) && !pub.has(w) && out.add(w));
    bigrams(ws).forEach((b) => !pub.has(b) && out.add(b));
  }
  return out;
}

/** Which private-only terms does this text use? Empty array means clean. */
export function findLeaks(text: string, terms: Set<string>): string[] {
  const ws = words(text);
  const hit = new Set<string>();
  ws.forEach((w) => terms.has(w) && hit.add(w));
  bigrams(ws).forEach((b) => terms.has(b) && hit.add(b));
  return [...hit];
}
