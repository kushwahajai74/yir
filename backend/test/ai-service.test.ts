import './setup.ts';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

const { GeminiProvider } = await import('../src/services/ai/gemini.provider.ts');
const { AIError } = await import('../src/services/ai/types.ts');
type GenAIClient = import('../src/services/ai/gemini.provider.ts').GenAIClient;
type EntryInput = import('../src/services/ai/types.ts').EntryInput;
type InsightInput = import('../src/services/ai/types.ts').InsightInput;

const AI_MODEL = process.env.AI_MODEL!;
const REASONING = process.env.AI_REASONING_MODEL ?? AI_MODEL;

const entries: EntryInput[] = [
  { refCode: 'S1-E1', date: '2026-02-10', content: 'Rough month.' },
  { refCode: 'S1-E2', date: '2026-06-03', content: 'Asked to lead migration.' },
  { refCode: 'S1-E3', date: '2026-07-20', content: 'Doing everything myself.' },
];
const insights: InsightInput[] = [
  { id: 7, category: 'blind_spot', title: 'Over-owns work', summary: 'x', evidenceRefs: ['S1-E3'], confidence: 'thin', thinEvidenceNote: 'One note.', userReshaped: false },
];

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
const ins = (o: Record<string, unknown>) => ({ category: 'pattern', title: 't', summary: 's', evidenceRefs: ['S1-E1'], confidence: 'thin', thinEvidenceNote: 'n', ...o });
const plan = j({ theme: 'Theme', executiveSummary: 'x', focusAreas: [{ title: 'D', linkedInsightTitles: ['Over-owns work'], whyItMatters: 'w', realisticHabits: ['h'], quarterlyMilestones: [{ quarter: 'Q1', milestone: 'm' }], blindSpotGuardrail: 'g' }] });
const story = j({ headline: 'h', subtitle: 's', sections: [{ heading: 'a', narrative: 'b' }], keyHighlights: ['k'], yearAheadPledge: 'p' });
const analyze = (p: InstanceType<typeof GeminiProvider>) => p.analyzeYear({ scopeLabel: 'T', entries });
const doPlan = (p: InstanceType<typeof GeminiProvider>) => p.generatePlan({ scopeLabel: 'T', insights });

describe('GeminiProvider output cleaning', () => {
  it('strips hallucinated refs and drops insights with no valid refs', async () => {
    const { provider, calls } = fake([j({ insights: [
      ins({ title: 'A', evidenceRefs: ['S1-E1', 'S9-E9'] }),
      ins({ title: 'B', evidenceRefs: ['S9-E9'] }),
    ] })]);
    const r = await analyze(provider);
    assert.equal(r.insights.length, 1);
    assert.deepEqual(r.insights[0].evidenceRefs, ['S1-E1']);
    assert.equal(calls[0].model, REASONING);
  });
  it('normalizes "[S1-E2]" and "S1-E3 (date)" refs', async () => {
    const { provider } = fake([j({ insights: [ins({ evidenceRefs: ['[S1-E2]', 'S1-E3 (2026-07-20)', '[S9-E9]'] })] })]);
    assert.deepEqual((await analyze(provider)).insights[0].evidenceRefs, ['S1-E2', 'S1-E3']);
  });
  it('downgrades "strong" with <3 refs to thin with a note', async () => {
    const { provider } = fake([j({ insights: [ins({ confidence: 'strong', thinEvidenceNote: null })] })]);
    const i = (await analyze(provider)).insights[0];
    assert.equal(i.confidence, 'thin');
    assert.match(i.thinEvidenceNote ?? '', /1 record/);
  });
  it('keeps "strong" with 3 refs', async () => {
    const { provider } = fake([j({ insights: [ins({ confidence: 'strong', thinEvidenceNote: null, evidenceRefs: ['S1-E1', 'S1-E2', 'S1-E3'] })] })]);
    assert.equal((await analyze(provider)).insights[0].confidence, 'strong');
  });
  it('gives a default note to thin insights without one', async () => {
    const { provider } = fake([j({ insights: [ins({ thinEvidenceNote: null })] })]);
    assert.match((await analyze(provider)).insights[0].thinEvidenceNote ?? '', /limited/);
  });
  it('chat: update for an unknown insight id becomes create; known id kept', async () => {
    const upd = (id: number) => ins({ action: 'update', targetInsightId: id });
    const { provider } = fake([j({ answer: 'a', citedRefs: ['S1-E1', 'S8-E8'], honestyNote: null, proposedInsightUpdates: [upd(7), upd(999)] })]);
    const r = await provider.askAndChallenge({ scopeLabel: 'T', message: 'q', entries, insights });
    assert.deepEqual(r.citedRefs, ['S1-E1']);
    assert.equal(r.proposedInsightUpdates[0].action, 'update');
    assert.equal(r.proposedInsightUpdates[1].action, 'create');
    assert.equal(r.proposedInsightUpdates[1].targetInsightId, null);
  });
  it('story output has internal ref codes stripped', async () => {
    const { provider } = fake([j({ headline: 'A year [S1-E1]', subtitle: 's', sections: [{ heading: 'h', narrative: 'Shipped [S1-E2, S1-E3] in April. Then ran.' }], keyHighlights: ['Run [S1-E3]'], yearAheadPledge: 'p' })]);
    const r = await provider.generateStory({ scopeLabel: 'T', entries, insights });
    assert.equal(r.headline, 'A year');
    assert.equal(r.sections[0].narrative, 'Shipped in April. Then ran.');
    assert.equal(r.keyHighlights[0], 'Run');
  });
});

describe('GeminiProvider retries and errors', () => {
  it('malformed JSON retried once and recovered', async () => {
    const { provider, calls } = fake([{ text: 'nope' }, plan]);
    await doPlan(provider);
    assert.equal(calls.length, 2);
  });
  it('malformed JSON twice -> AI_PARSE_ERROR', async () => {
    const { provider, calls } = fake([{ text: 'nope' }]);
    assert.equal(await code(doPlan(provider)), 'AI_PARSE_ERROR');
    assert.equal(calls.length, 2);
  });
  it('503 retried then succeeds', async () => {
    const { provider, calls } = fake([{ throw: apiErr(503) }, story]);
    await provider.generateStory({ scopeLabel: 'T', entries, insights });
    assert.equal(calls.length, 2);
  });
  it('reasoning model 429 falls back to AI_MODEL', async () => {
    const { provider, calls } = fake([{ throw: apiErr(429) }, plan]);
    await doPlan(provider);
    assert.deepEqual(calls.map((c) => c.model), [REASONING, AI_MODEL]);
  });
  it('reasoning model 503 twice falls back to AI_MODEL', async () => {
    const { provider, calls } = fake([{ throw: apiErr(503) }, { throw: apiErr(503) }, plan]);
    await doPlan(provider);
    assert.deepEqual(calls.map((c) => c.model), [REASONING, REASONING, AI_MODEL]);
  });
  it('429 on both models -> AI_RATE_LIMITED', async () => {
    const { provider } = fake([{ throw: apiErr(429) }]);
    assert.equal(await code(doPlan(provider)), 'AI_RATE_LIMITED');
  });
  it('400 is not retried', async () => {
    const { provider, calls } = fake([{ throw: apiErr(400) }]);
    assert.equal(await code(doPlan(provider)), 'AI_UPSTREAM_ERROR');
    assert.equal(calls.length, 1);
  });
  it('hung call -> AI_TIMEOUT', async () => {
    const { provider } = fake(['hang']);
    assert.equal(await code(provider.generateStory({ scopeLabel: 'T', entries, insights })), 'AI_TIMEOUT');
  });
  it('sends JSON mime type + schema and no tools', async () => {
    const { provider, calls } = fake([plan]);
    await doPlan(provider);
    assert.equal(calls[0].config.responseMimeType, 'application/json');
    assert.ok(calls[0].config.responseSchema);
    assert.ok(!('tools' in calls[0].config));
  });
});
