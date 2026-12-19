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
  const calls: { model: string; config: Record<string, unknown>; contents: string }[] = [];
  const client: GenAIClient = {
    models: {
      async generateContent(a) {
        calls.push({ model: a.model, config: a.config, contents: a.contents });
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

{
  const noisy = j({ headline: 'A year [S1-E1]', subtitle: 's', sections: [{ heading: 'h', narrative: 'Shipped the revamp [S1-E2, S1-E3] in April [S1-E1]. Then ran.' }], keyHighlights: ['Half marathon [S1-E3]'], yearAheadPledge: 'p' });
  const { provider } = fake([noisy]);
  const r = await provider.generateStory({ scopeLabel: 'T', entries, insights });
  ok(r.headline === 'A year' && r.sections[0].narrative === 'Shipped the revamp in April. Then ran.' && r.keyHighlights[0] === 'Half marathon', 'generateStory strips internal reference codes from public text');
}

{
  // thin-evidence rule is enforced in code, not just requested in the prompt
  const { provider, calls } = fake([j({ insights: [
    { category: 'pattern', title: 'Solid', summary: 's', evidenceRefs: ['S1-E1', 'S1-E2', 'S1-E3'], confidence: 'strong', thinEvidenceNote: null },
    { category: 'pattern', title: 'Overclaimed', summary: 's', evidenceRefs: ['S1-E1'], confidence: 'strong', thinEvidenceNote: null },
    { category: 'blind_spot', title: 'Own note kept', summary: 's', evidenceRefs: ['S1-E2', 'S1-E3'], confidence: 'strong', thinEvidenceNote: 'Two notes, one month.' },
  ] })]);
  const r = await provider.analyzeYear({ scopeLabel: 'T', entries });
  const by = (t: string) => r.insights.find((i) => i.title === t)!;
  ok(by('Solid').confidence === 'strong' && by('Solid').thinEvidenceNote === null, 'three cited records -> stays strong');
  ok(by('Overclaimed').confidence === 'thin' && /1 record/.test(by('Overclaimed').thinEvidenceNote ?? ''), '"strong" with one cited record is downgraded to thin with a plain note');
  ok(by('Own note kept').confidence === 'thin' && by('Own note kept').thinEvidenceNote === 'Two notes, one month.', 'downgrade keeps the model\'s own thin note when it gave one');
  ok(/at least three records from different dates/.test(String(calls[0].config.systemInstruction)), 'system rules state the strong/thin threshold');
  ok(/as "you"/.test(calls[0].contents) && !/by their names/.test(calls[0].contents), 'default voice: addressed as "you"');
}
{
  const { provider, calls } = fake([analysis]);
  await provider.analyzeYear({ scopeLabel: 'T', entries, addressAs: 'names' });
  ok(/by their names/.test(calls[0].contents) && /Never say "the user"/.test(calls[0].contents), 'team voice: refers to people by name');
  const f2 = fake([story]);
  await f2.provider.generateStory({ scopeLabel: 'T', entries, insights });
  ok(/never as "you" or "the user"/.test(f2.calls[0].contents), 'public story prompt forbids "you" / "the user"');
}

{
  // a reasoning model that stays overloaded (503 after its own retry) falls back to the lite model once
  const { provider, calls } = fake([{ throw: apiErr(503) }, { throw: apiErr(503) }, plan]);
  const r = await provider.generatePlan({ scopeLabel: 'T', insights });
  ok(r.theme === 'Sustainable ownership' && calls.length === 3 && calls[0].model === reasoning && calls[2].model === env.AI_MODEL, 'reasoning model 503 twice -> falls back to AI_MODEL and succeeds');
}
{
  const { provider, calls } = fake([{ throw: apiErr(503) }]);
  ok((await code(provider.generatePlan({ scopeLabel: 'T', insights }))) === 'AI_UPSTREAM_ERROR' && calls.length === 4, '503 on both models -> AI_UPSTREAM_ERROR after one retry each');
}
{
  const { provider, calls } = fake([{ throw: apiErr(400) }]);
  ok((await code(provider.generatePlan({ scopeLabel: 'T', insights }))) === 'AI_UPSTREAM_ERROR' && calls.length === 1, 'a 400 on the reasoning model is not retried or sent to the lite model');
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
