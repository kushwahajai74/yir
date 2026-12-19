// Run: npx tsx scripts/ai-smoke.ts   (mock-client checks always; live Gemini checks only if GEMINI_API_KEY is a real key)
import { env } from '../src/env.js';
import { GeminiProvider, type GenAIClient } from '../src/services/ai/gemini.provider.js';
import { AIError, type EntryInput, type InsightInput } from '../src/services/ai/types.js';

let failed = 0;
const ok = (c: unknown, label: string) => { console.log(`${c ? 'PASS' : 'FAIL'}  ${label}`); if (!c) failed++; };

const entries: EntryInput[] = [
  { refCode: 'S1-E1', date: '2026-02-10', content: 'Rough month. Three on-call incidents, skipped the gym, ordering dinner most nights.' },
  { refCode: 'S1-E2', date: '2026-06-03', content: 'Asked to lead the payments migration. Said yes. Started morning runs.' },
  { refCode: 'S1-E3', date: '2026-07-20', content: 'Doing nearly everything myself. Delegating feels slower.' },
];
const insights: InsightInput[] = [
  { id: 7, category: 'blind_spot', title: 'Over-owns work', summary: 'Rarely delegates.', evidenceRefs: ['S1-E3'], confidence: 'thin', thinEvidenceNote: 'One note.', userReshaped: false },
];
const reasoning = env.AI_REASONING_MODEL ?? env.AI_MODEL;

type Reply = { text?: string } | { throw: unknown } | 'hang';
function fake(replies: Reply[]) {
  const calls: { model: string; config: Record<string, unknown> }[] = [];
  const client: GenAIClient = {
    models: {
      async generateContent(a) {
        calls.push({ model: a.model, config: a.config });
        const r = replies[Math.min(calls.length - 1, replies.length - 1)];
        if (r === 'hang') return new Promise(() => {});
        if ('throw' in r) throw r.throw;
        return r;
      },
    },
  };
  return { calls, provider: new GeminiProvider(client, 80) };
}
const apiErr = (status: number) => Object.assign(new Error(`ApiError ${status}`), { status });
const j = (o: unknown) => ({ text: JSON.stringify(o) });
const code = async (p: Promise<unknown>) => { try { await p; return 'none'; } catch (e) { return e instanceof AIError ? e.code : `other:${e}`; } };

const analysis = j({
  insights: [
    { category: 'pattern', title: 'Stress eating', summary: 's', evidenceRefs: ['S1-E1', 'S9-E9'], confidence: 'strong', thinEvidenceNote: null },
    { category: 'blind_spot', title: 'Only fake refs', summary: 's', evidenceRefs: ['S9-E9'], confidence: 'strong', thinEvidenceNote: null },
    { category: 'turning_point', title: 'Migration lead', summary: 's', evidenceRefs: ['S1-E2'], confidence: 'thin' },
  ],
});
const plan = j({ theme: 'Sustainable ownership', executiveSummary: 'x', focusAreas: [{ title: 'Delegate', linkedInsightTitles: ['Over-owns work'], whyItMatters: 'w', realisticHabits: ['h'], quarterlyMilestones: [{ quarter: 'Q1', milestone: 'm' }], blindSpotGuardrail: 'g' }] });
const story = j({ headline: 'h', subtitle: 's', sections: [{ heading: 'a', narrative: 'b' }], keyHighlights: ['k'], yearAheadPledge: 'p' });
const chat = j({
  answer: 'February.', citedRefs: ['S1-E1', 'S8-E8'], honestyNote: null,
  proposedInsightUpdates: [
    { action: 'update', targetInsightId: 7, category: 'blind_spot', title: 't', summary: 's', evidenceRefs: ['S1-E3', 'S1-E99'], confidence: 'strong', thinEvidenceNote: null },
    { action: 'update', targetInsightId: 999, category: 'pattern', title: 't2', summary: 's', evidenceRefs: ['S1-E1'], confidence: 'strong', thinEvidenceNote: null },
  ],
});

// --- typed output, ref cleaning, routing, config ---
{
  const { provider, calls } = fake([analysis]);
  const r = await provider.analyzeYear({ scopeLabel: 'Test', entries });
  ok(r.insights.length === 2, 'analyzeYear: insight citing only invalid refs is dropped');
  ok(JSON.stringify(r.insights[0].evidenceRefs) === '["S1-E1"]', 'analyzeYear: hallucinated ref S9-E9 stripped');
  ok(r.insights[1].confidence === 'thin' && !!r.insights[1].thinEvidenceNote, 'analyzeYear: thin insight always carries a plain-English note');
  ok(calls[0].model === reasoning, `analyzeYear uses AI_REASONING_MODEL (${reasoning})`);
  const c = calls[0].config;
  ok(c.responseMimeType === 'application/json' && !!c.responseSchema && !('tools' in c), 'JSON mime + responseSchema set, no tools / search grounding');
}
{
  const { provider } = fake([j({ insights: [{ category: 'pattern', title: 'Bracketed', summary: 's', evidenceRefs: ['[S1-E2]', 'S1-E3 (2026-07-20)', '[S9-E9]'], confidence: 'strong' }] })]);
  const r = await provider.analyzeYear({ scopeLabel: 'Test', entries });
  ok(JSON.stringify(r.insights[0]?.evidenceRefs) === '["S1-E2","S1-E3"]', 'refs echoed as "[S1-E2]" / "S1-E3 (date)" are normalized; invented ones still stripped');
}
{
  const { provider, calls } = fake([chat]);
  const r = await provider.askAndChallenge({ scopeLabel: 'Test', message: 'Which months drained me?', entries, insights });
  ok(JSON.stringify(r.citedRefs) === '["S1-E1"]', 'askAndChallenge: citedRefs filtered');
  ok(r.proposedInsightUpdates[0].action === 'update' && r.proposedInsightUpdates[0].targetInsightId === 7 && JSON.stringify(r.proposedInsightUpdates[0].evidenceRefs) === '["S1-E3"]', 'askAndChallenge: valid update kept, bad ref stripped');
  ok(r.proposedInsightUpdates[1].action === 'create' && r.proposedInsightUpdates[1].targetInsightId === null, 'askAndChallenge: update of unknown insight id becomes create');
  ok(calls[0].model === env.AI_MODEL, `askAndChallenge uses AI_MODEL (${env.AI_MODEL})`);
}
{
  const { provider, calls } = fake([plan]);
  const r = await provider.generatePlan({ scopeLabel: 'Test', insights });
  ok(r.focusAreas[0].quarterlyMilestones[0].quarter === 'Q1' && calls[0].model === reasoning, 'generatePlan: typed plan, reasoning model');
}
{
  const { provider, calls } = fake([story]);
  const r = await provider.generateStory({ scopeLabel: 'Test', entries, insights });
  ok(r.headline === 'h' && calls[0].model === env.AI_MODEL, 'generateStory: typed story, AI_MODEL');
}

// --- retries & error mapping ---
{
  const { provider, calls } = fake([{ text: 'not json' }, plan]);
  await provider.generatePlan({ scopeLabel: 'T', insights });
  ok(calls.length === 2, 'malformed JSON once -> retried and recovered');
}
{
  const { provider, calls } = fake([{ text: 'not json' }]);
  ok((await code(provider.generatePlan({ scopeLabel: 'T', insights }))) === 'AI_PARSE_ERROR' && calls.length === 2, 'malformed JSON twice -> AI_PARSE_ERROR after 1 retry');
}
{
  const { provider } = fake([j({ theme: 'only theme' })]);
  ok((await code(provider.generatePlan({ scopeLabel: 'T', insights }))) === 'AI_PARSE_ERROR', 'schema-invalid JSON (Zod) -> AI_PARSE_ERROR');
}
{
  const { provider, calls } = fake([{ throw: apiErr(503) }, story]);
  await provider.generateStory({ scopeLabel: 'T', entries, insights });
  ok(calls.length === 2, '503 once -> retried and recovered');
}
{
  const { provider, calls } = fake([{ throw: apiErr(503) }]);
  ok((await code(provider.generateStory({ scopeLabel: 'T', entries, insights }))) === 'AI_UPSTREAM_ERROR' && calls.length === 2, '503 twice -> AI_UPSTREAM_ERROR');
}
{
  const { provider, calls } = fake([{ throw: apiErr(400) }]);
  ok((await code(provider.generateStory({ scopeLabel: 'T', entries, insights }))) === 'AI_UPSTREAM_ERROR' && calls.length === 1, '400 -> AI_UPSTREAM_ERROR, no retry');
}
{
  const { provider, calls } = fake([{ throw: apiErr(429) }, plan]);
  const r = await provider.generatePlan({ scopeLabel: 'T', insights });
  ok(r.theme === 'Sustainable ownership' && calls.length === 2 && calls[0].model === reasoning && calls[1].model === env.AI_MODEL, '429 on reasoning model -> automatic fallback to AI_MODEL');
}
{
  const { provider, calls } = fake([{ throw: Object.assign(new Error('RESOURCE_EXHAUSTED: quota'), {}) }, plan]);
  await provider.generatePlan({ scopeLabel: 'T', insights });
  ok(calls.length === 2, 'RESOURCE_EXHAUSTED message (no status) also triggers fallback');
}
{
  const { provider, calls } = fake([{ throw: apiErr(429) }]);
  ok((await code(provider.generatePlan({ scopeLabel: 'T', insights }))) === 'AI_RATE_LIMITED' && calls.length === 2, '429 on both models -> AI_RATE_LIMITED');
}
{
  const { provider, calls } = fake([{ throw: apiErr(429) }]);
  ok((await code(provider.generateStory({ scopeLabel: 'T', entries, insights }))) === 'AI_RATE_LIMITED' && calls.length === 1, '429 on AI_MODEL call -> AI_RATE_LIMITED, no pointless fallback');
}
{
  const { provider } = fake(['hang']);
  ok((await code(provider.generateStory({ scopeLabel: 'T', entries, insights }))) === 'AI_TIMEOUT', 'hung call -> AI_TIMEOUT');
}

// --- live (opt-in: LIVE=1, spends 4 requests) ---
if (!process.env.LIVE || env.GEMINI_API_KEY === 'your_api_key_here') {
  console.log('\nSKIPPED live Gemini checks (set LIVE=1 with a real key to run them).');
} else {
  console.log('\nLive Gemini checks:');
  const p = new GeminiProvider();
  const a = await p.analyzeYear({ scopeLabel: 'Test person', entries });
  ok(a.insights.length > 0 && a.insights.every((i) => i.evidenceRefs.length > 0), `live analyzeYear -> ${a.insights.length} cited insights`);
  const stored: InsightInput[] = a.insights.map((i, n) => ({ id: n + 1, ...i, userReshaped: false }));
  const c = await p.askAndChallenge({ scopeLabel: 'Test person', message: 'Which months drained me most, and why?', entries, insights: stored });
  ok(c.answer.length > 0, 'live askAndChallenge');
  const pl = await p.generatePlan({ scopeLabel: 'Test person', insights: stored });
  ok(pl.focusAreas.length > 0, 'live generatePlan');
  const st = await p.generateStory({ scopeLabel: 'Test person', entries, insights: stored });
  ok(st.sections.length > 0, 'live generateStory');
}

console.log(failed ? `\n${failed} FAILED` : '\nALL PASSED');
process.exit(failed ? 1 : 0);
