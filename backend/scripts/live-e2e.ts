// ONE live pass against real Gemini on a temp DB: analyze -> chat -> plan -> story (4 requests, 2 on the reasoning model).
// Run: npx tsx scripts/live-e2e.ts   Stops at the first failure; never loops.
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
process.env.DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'yir-live-')), 'app.db');
const { app } = await import('../src/app.js');
const { env } = await import('../src/env.js');

const server = app.listen(0);
const BASE = `http://localhost:${(server.address() as any).port}/api`;
const api = async (method: string, p: string, json?: unknown, pin?: string) => {
  const r = await fetch(BASE + p, { method, headers: { ...(pin ? { 'x-member-pin': pin } : {}), ...(json ? { 'content-type': 'application/json' } : {}) }, body: json ? JSON.stringify(json) : undefined });
  const text = await r.text();
  return { status: r.status, body: JSON.parse(text), text };
};
const die = (step: string, r: { status: number; body: any }) => { console.log(`STOP at ${step}: HTTP ${r.status}`, r.body); server.close(); process.exit(1); };
let failed = 0;
const ok = (c: unknown, l: string) => { console.log(`${c ? 'PASS' : 'FAIL'}  ${l}`); if (!c) failed++; };

console.log(`models: ${env.AI_MODEL} / reasoning ${env.AI_REASONING_MODEL}`);
const seed = (await api('POST', '/workspaces/seed', { type: 'personal' })).body;
const ws = seed.workspace.id, m = seed.members[0];
const scope = { scope: 'member', memberId: m.id };
const mine = (await api('GET', `/workspaces/${ws}/members/${m.id}`, undefined, m.pin)).body;
const validRefs = new Set(mine.entries.map((e: any) => e.ref_code));

const a = await api('POST', `/workspaces/${ws}/analyze`, scope, m.pin);
if (a.status !== 200) die('analyze', a);
const ins = a.body.insights;
console.log(`\nanalyze -> ${ins.length} insights:`);
for (const i of ins) console.log(`  [${i.category}/${i.confidence}] ${i.title}  refs=${i.evidence_refs.join(',')}${i.thin_evidence_note ? `\n      thin note: ${i.thin_evidence_note}` : ''}`);
ok(ins.length > 0 && ins.every((i: any) => i.evidence_refs.length > 0 && i.evidence_refs.every((r: string) => validRefs.has(r))), 'every insight cites real ref codes');
ok(['pattern', 'turning_point', 'blind_spot'].every((c) => ins.some((i: any) => i.category === c)), 'all three categories present');
ok(ins.some((i: any) => i.confidence === 'thin' && i.thin_evidence_note), 'at least one honest thin-evidence insight with a note');

const c = await api('POST', `/workspaces/${ws}/chat`, { ...scope, message: 'Which months drained me most, and why? Also, I think my biggest blind spot is sleep, not delegating. Please reshape that conclusion.' }, m.pin);
if (c.status !== 200) die('chat', c);
console.log(`\nchat answer: ${c.body.answer.slice(0, 400)}\n  cited: ${c.body.citedRefs.join(',')}  honesty: ${c.body.honestyNote}\n  proposals: ${c.body.proposedInsightUpdates.map((p: any) => `${p.action}:${p.title}`).join(' | ')}`);
ok(c.body.citedRefs.every((r: string) => validRefs.has(r)), 'chat citations are real ref codes');

const p0 = c.body.proposedInsightUpdates[0];
if (p0) {
  const applied = p0.action === 'update' && p0.targetInsightId
    ? await api('PATCH', `/workspaces/${ws}/insights/${p0.targetInsightId}`, { title: p0.title, summary: p0.summary, category: p0.category, confidence: p0.confidence, evidenceRefs: p0.evidenceRefs, thinEvidenceNote: p0.thinEvidenceNote }, m.pin)
    : await api('POST', `/workspaces/${ws}/insights`, { ...scope, ...p0 }, m.pin);
  ok([200, 201].includes(applied.status) && applied.body.user_reshaped === 1, `applied proposal (${p0.action}) -> user_reshaped = 1`);
}

const pl = await api('POST', `/workspaces/${ws}/plan`, scope, m.pin);
if (pl.status !== 200) die('plan', pl);
console.log(`\nplan theme: ${pl.body.theme}\n  focus: ${pl.body.focusAreas.map((f: any) => f.title).join(' | ')}`);
ok(pl.body.focusAreas.length > 0 && pl.body.reshapedInsightsUsed >= 1, 'plan generated from active (reshaped) insights');

const st = await api('POST', `/workspaces/${ws}/story`, scope, m.pin);
if (st.status !== 200) die('story', st);
console.log(`\nstory: ${st.body.story.headline} -- ${st.body.story.subtitle}\naudit: ${JSON.stringify(st.body.audit)}`);
const pub = await api('GET', `/share/${st.body.shareToken}`);
ok(pub.status === 200 && !/PRIVATE_MEDICAL_LEAVE_OCT|PRIVATE_SALARY_BONUS/.test(pub.text), 'public story free of private canaries');
const lower = pub.text.toLowerCase();
console.log(`  (manual check) mentions surgery/medical/bonus/salary: ${/surgery|medical|bonus|salary/.test(lower)}`);

server.close();
console.log(failed ? `\n${failed} FAILED` : '\nLIVE PASS COMPLETE');
process.exit(failed ? 1 : 0);
