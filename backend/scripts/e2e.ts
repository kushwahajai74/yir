// Run: npx tsx scripts/e2e.ts  -- boots the real app in-process on a temp DB with a RECORDING FAKE AI provider (no tokens used).
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
process.env.DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'yir-e2e-')), 'app.db');

const { app } = await import('../src/app.js');
const { setAIProvider, AIError } = await import('../src/services/ai/index.js');
const { fake, rec, flags } = await import('./fake-provider.js');
const { privateOnlyTerms, findLeaks } = await import('../src/privacy.js');
const { limits, resetRateLimits } = await import('../src/rateLimit.js');
const defaults = { ...limits };
limits.aiMax = 1e6; limits.createMax = 1e6; // the long scenario below makes many calls from one address; limiter tests tighten these on purpose
type E = import('../src/services/ai/index.js').EntryInput;

let failed = 0;
const ok = (c: unknown, label: string) => { console.log(`${c ? 'PASS' : 'FAIL'}  ${label}`); if (!c) failed++; };

setAIProvider(fake);

// ---- privacy guard (pure function) ----
{
  const terms = privateOnlyTerms(['PRIVATE_MEDICAL_LEAVE_OCT: starting two weeks of medical leave on the 12th for a surgery.', 'Annual bonus landed at 12% of base.'], ['Back from leave. Energy is low but the migration kept moving.']);
  ok(findLeaks("while the user was on medical leave", terms).includes('medical leave'), 'guard: paraphrase "medical leave" detected');
  ok(findLeaks('After the surgery things slowed down', terms).includes('surgery'), 'guard: sensitive word that exists only in private text detected');
  ok(findLeaks('the annual bonuses were smaller', terms).length > 0 && findLeaks('a bonus this year', terms).includes('bonus'), 'guard: plural and singular forms both detected');
  ok(findLeaks('Back from leave, energy was low and the migration kept moving', terms).length === 0, 'guard: wording that is also public is NOT flagged');
  ok(findLeaks('She mentored a junior engineer and led the payments migration', terms).length === 0, 'guard: ordinary story text is clean');
  ok(privateOnlyTerms(['surgery planned'], ['surgery was discussed publicly']).size === 0 || !privateOnlyTerms(['surgery planned'], ['surgery was discussed publicly']).has('surgery'), 'guard: a sensitive word that is also public is not treated as private-only');
}

const server = app.listen(0);
const BASE = `http://localhost:${(server.address() as any).port}/api`;
const api = async (method: string, p: string, o: { pin?: string; json?: unknown } = {}) => {
  const r = await fetch(BASE + p, { method, headers: { ...(o.pin ? { 'x-member-pin': o.pin } : {}), ...(o.json ? { 'content-type': 'application/json' } : {}) }, body: o.json ? JSON.stringify(o.json) : undefined });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : null, text };
};
const leaks = (s: string) => /PRIVATE_|UNSHARED_/.test(s);

// ---- setup ----
const seed = (await api('POST', '/workspaces/seed', { json: { type: 'team' } })).body;
const ws = seed.workspace.id;
const [A, B] = seed.members;
const pers = (await api('POST', '/workspaces/seed', { json: { type: 'personal' } })).body;
const member = (m: any, pin = m.pin) => api('GET', `/workspaces/${ws}/members/${m.id}`, { pin });
const post = (p: string, json: unknown, pin?: string) => api('POST', `/workspaces/${ws}${p}`, { json, pin });
const aScope = { scope: 'member', memberId: A.id };

// ---- PIN hashing ----
{
  const { db, hashLegacyPins } = await import('../src/db/sqlite.js');
  const { hashPin, verifyPin } = await import('../src/pin.js');
  const stored = (db.prepare('SELECT access_pin FROM members').all() as { access_pin: string }[]).map((r) => r.access_pin);
  ok(stored.length >= 3 && stored.every((p) => p.startsWith('scrypt$') && p.split('$').length === 4), `every stored PIN is a salted scrypt hash (${stored.length} members checked)`);
  ok(!stored.some((p) => p.includes('1111') || p.includes('2222')), 'no demo PIN appears in the database as plain text');
  ok(hashPin('1234') !== hashPin('1234'), 'same PIN hashes differently each time (random salt)');
  ok(verifyPin('1234', hashPin('1234')) && !verifyPin('1235', hashPin('1234')), 'verifyPin accepts the right PIN and rejects a wrong one');
  ok(!verifyPin('1234', '1234') && !verifyPin('1234', 'scrypt$x') && !verifyPin('1234', '') && !verifyPin('x'.repeat(500), hashPin('1234')), 'plain, malformed or oversized input is refused without throwing');
  const t0 = performance.now(); const h = hashPin('1234'); verifyPin('1234', h); const ms = (performance.now() - t0) / 2;
  ok(ms < 250, `one PIN hash/check costs about ${ms.toFixed(0)} ms (fine for 2-3 users)`);
  // a database created before hashing existed: the plain row is upgraded in place and keeps working
  db.prepare('INSERT INTO members (id, workspace_id, name, role_label, access_pin) VALUES (?, ?, ?, ?, ?)').run('legacy-member', pers.workspace.id, 'Legacy', null, '7777');
  ok(hashLegacyPins() === 1 && (db.prepare("SELECT access_pin FROM members WHERE id = 'legacy-member'").get() as any).access_pin.startsWith('scrypt$'), 'a legacy plain-text PIN is migrated to a hash');
  ok(hashLegacyPins() === 0, 'the migration is idempotent (nothing left to convert)');
  ok((await api('GET', `/workspaces/${pers.workspace.id}/members/legacy-member`, { pin: '7777' })).status === 200, 'the migrated PIN still unlocks the member');
  ok((await api('GET', `/workspaces/${pers.workspace.id}/members/legacy-member`, { pin: '7778' })).status === 403, 'a wrong PIN is still refused (403)');
  const leaked = JSON.stringify((await member(A)).body) + JSON.stringify((await api('GET', `/workspaces/${ws}`)).body);
  ok(!leaked.includes('scrypt$') && !leaked.includes('access_pin'), 'no API response ever includes the stored hash or the PIN column');
}

// ---- abuse protection ----
{
  const legacy = `/workspaces/${pers.workspace.id}/members/legacy-member`;
  const tryPin = async (pin: string) => (await api('GET', legacy, { pin })).status;
  resetRateLimits();
  const codes: number[] = [];
  for (let i = 0; i < defaults.pinPerIpMax; i++) codes.push(await tryPin('0000'));
  ok(codes.every((c) => c === 403), `first ${defaults.pinPerIpMax} wrong PINs are plain 403s`);
  const locked = await api('GET', legacy, { pin: '0000' });
  ok(locked.status === 429 && /Too many wrong PINs/.test(locked.body.error), 'the next guess is refused with 429 and a clear message');
  ok((await tryPin('7777')) === 429, 'while locked, even the correct PIN is refused (so guessing gains nothing)');
  ok((await api('GET', `/workspaces/${ws}/members/${A.id}`, { pin: A.pin })).status === 200, "one member's lockout does not affect anyone else");
  resetRateLimits();
  ok((await tryPin('7777')) === 200, 'after the lock expires the right PIN works again');

  // the citation endpoint compares a PIN to a record's owner: it must not be a back door for guessing
  const medRefLocal = (await member(A)).body.entries.find((e: any) => e.content.includes('PRIVATE_MEDICAL_LEAVE_OCT')).ref_code;
  resetRateLimits();
  const cite = async (pin: string, ref = medRefLocal) => (await api('GET', `/workspaces/${ws}/entries/${ref}`, { pin })).status;
  const cc: number[] = [];
  for (let i = 0; i < defaults.pinPerIpMax; i++) cc.push(await cite('0000'));
  ok(cc.every((c) => c === 403) && (await cite('0000')) === 429 && (await cite(A.pin)) === 429, 'guessing an owner PIN through a private citation is locked out the same way');
  resetRateLimits();
  const shared = (await member(A)).body.entries.find((e: any) => !e.is_private && e.share_with_team);
  const sc: number[] = [];
  for (let i = 0; i < 15; i++) sc.push(await cite('not-a-pin', shared.ref_code));
  ok(sc.every((c) => c === 200), "a teammate's PIN on a shared citation is never counted as a guess");

  // a different address cannot dodge the per-member cap
  resetRateLimits();
  limits.pinPerIpMax = 1e6; limits.pinPerMemberMax = 3;
  for (let i = 0; i < 3; i++) await tryPin('0000');
  ok((await tryPin('0000')) === 429, 'per-member cap: wrong guesses from anywhere add up, whatever the per-address count');
  limits.pinPerIpMax = defaults.pinPerIpMax; limits.pinPerMemberMax = defaults.pinPerMemberMax;

  // AI quota and creation spam
  resetRateLimits();
  limits.aiMax = 2;
  const ai = [];
  for (let i = 0; i < 3; i++) ai.push((await api('POST', `/workspaces/${ws}/chat`, { json: { scope: 'team', message: 'q' } })).status);
  ok(ai[0] === 200 && ai[1] === 200 && ai[2] === 429, 'AI endpoints: the 3rd call inside the window from one address is refused (429)');
  limits.aiMax = 1e6;
  resetRateLimits();
  limits.createMax = 1;
  const mk = () => api('POST', '/workspaces', { json: { name: 'x', mode: 'personal', member: { name: 'x', accessPin: '4321' } } });
  ok((await mk()).status === 201 && (await mk()).status === 429, 'workspace creation is limited per address');
  limits.createMax = 1e6;
  resetRateLimits();
}

// ---- access control ----
ok((await post('/analyze', aScope)).status === 403, 'member analyze without PIN -> 403');
ok((await post('/analyze', aScope, B.pin)).status === 403, "member analyze with B's PIN -> 403");
ok((await api('POST', `/workspaces/${pers.workspace.id}/analyze`, { json: { scope: 'team' } })).status === 400, 'team scope on a personal workspace -> 400');
ok((await post('/analyze', { scope: 'member' }, A.pin)).status === 400, 'member scope without memberId -> 400');

// ---- analyze (member): includes private entries for honest self-reflection ----
let r = await post('/analyze', aScope, A.pin);
ok(r.status === 200 && r.body.insights.length === 3, 'member analyze -> 3 insights saved');
const sentToAnalyze = rec.analyze[0].entries as E[];
ok(sentToAnalyze.some((e) => e.content.includes('PRIVATE_MEDICAL_LEAVE_OCT') && e.isPrivate), 'member analysis sees own private entry (tagged isPrivate)');
const medRef = sentToAnalyze.find((e) => e.content.includes('PRIVATE_MEDICAL_LEAVE_OCT'))!.refCode;
const hidden = r.body.insights.find((i: any) => i.title === 'Hidden strain');
ok(hidden.evidence_refs.includes(medRef), 'personal insight cites the private medical-leave entry');
ok(Array.isArray(hidden.evidence_refs) && r.body.insights.find((i: any) => i.title === 'Turning X').confidence === 'thin', 'evidence_refs returned as array; thin confidence kept');

// ---- analyze (team): shared data only ----
const t = await post('/analyze', { scope: 'team' });
const teamSent = rec.analyze[1].entries as E[];
ok(t.status === 200 && teamSent.length > 0, 'team analyze runs without PIN (plan: team data is shared by design)');
ok(!teamSent.some((e) => leaks(e.content)), 'team analysis input contains NO private/unshared canary text');
ok(new Set(teamSent.map((e) => e.memberName)).size === 2 && teamSent.every((e) => e.memberName), 'team entries are prefixed with both employees\' names');
const teamRefs = new Set(teamSent.map((e) => e.refCode));
ok(t.body.insights.every((i: any) => i.evidence_refs.every((x: string) => teamRefs.has(x))), 'team insights cite only team-shared refs');

// ---- chat -> reshape ----
const insightsA = r.body.insights;
const chat = await post('/chat', { ...aScope, message: 'Which months drained me most, and why?' }, A.pin);
ok(chat.status === 200 && chat.body.proposedInsightUpdates.length === 2, 'chat returns answer + proposedInsightUpdates');
ok((await post('/chat', { ...aScope, message: 'hi' })).status === 403, 'chat without PIN -> 403');
ok(JSON.stringify(rec.chat.at(-1).insights.map((i: any) => i.id)) === JSON.stringify(insightsA.map((i: any) => i.id)), 'chat receives the active insights');
const upd = chat.body.proposedInsightUpdates[0];
const patch = (id: number, body: unknown, pin?: string) => api('PATCH', `/workspaces/${ws}/insights/${id}`, { json: body, pin });
ok((await patch(upd.targetInsightId, { title: 'x' })).status === 403, 'insight PATCH without PIN -> 403');
ok((await patch(upd.targetInsightId, { title: 'x' }, B.pin)).status === 403, "insight PATCH with B's PIN -> 403");
ok((await patch(upd.targetInsightId, { evidenceRefs: ['S999-E1'] }, A.pin)).status === 400, 'PATCH with only invalid refs -> 400');
const applied = await patch(upd.targetInsightId, { title: upd.title, summary: upd.summary, category: upd.category, confidence: upd.confidence, evidenceRefs: upd.evidenceRefs }, A.pin);
ok(applied.status === 200 && applied.body.user_reshaped === 1 && applied.body.title === 'Reshaped: Pattern A', 'applying proposal sets user_reshaped = 1');
ok(JSON.stringify(applied.body.evidence_refs) === JSON.stringify([upd.evidenceRefs[0]]), 'hallucinated ref in applied proposal stripped');
const created = await post('/insights', { ...aScope, ...chat.body.proposedInsightUpdates[1] }, A.pin);
ok(created.status === 201 && created.body.user_reshaped === 1, 'create-proposal applied via POST /insights');
ok((await post('/insights', { ...aScope, ...chat.body.proposedInsightUpdates[1], evidenceRefs: ['S999-E1'] }, A.pin)).status === 400, 'create with no valid refs -> 400');
const inline = await patch(insightsA[2].id, { summary: 'my edit', confidence: 'strong' }, A.pin);
ok(inline.body.user_reshaped === 1 && inline.body.thin_evidence_note === null, 'inline edit sets user_reshaped; strong clears thin note');
ok(member(A).then((m) => m.body.artifacts.some((x: any) => x.kind === 'chat_turn')) && (await member(A)).body.artifacts.some((x: any) => x.kind === 'chat_turn'), 'chat_turn artifact stored');

// ---- plan includes reshaped ----
const plan = await post('/plan', aScope, A.pin);
ok(plan.status === 200 && plan.body.focusAreas.some((f: any) => f.title.includes('Reshaped: Pattern A')), 'plan is generated from reshaped insights');
ok(rec.plan[0].insights.find((i: any) => i.title === 'Reshaped: Pattern A').userReshaped === true && plan.body.reshapedInsightsUsed >= 2, 'plan input flags reshaped insights');
ok((await post('/plan', { scope: 'member', memberId: B.id }, B.pin)).status === 400, 'plan with no insights -> 400 (analyze first)');

// ---- re-analyze keeps reshaped ----
r = await post('/analyze', aScope, A.pin);
const titles = r.body.insights.map((i: any) => i.title);
ok(titles.includes('Reshaped: Pattern A') && titles.includes('Brand new insight') && titles.filter((x: string) => x === 'Hidden strain').length === 1, 're-analyze preserves reshaped insights and replaces the rest');

// ---- STORY: hard privacy gate (member) ----
let s = await post('/story', aScope, A.pin);
const storyIn = rec.story[0];
ok(s.status === 200 && !!s.body.shareToken, 'story generated with share token');
ok(storyIn.entries.length > 0 && !storyIn.entries.some((e: E) => leaks(e.content) || e.isPrivate), 'story prompt contains ZERO private entries');
ok(!JSON.stringify(storyIn).includes('PRIVATE_MEDICAL_LEAVE_OCT') && !JSON.stringify(storyIn).includes('PRIVATE_SALARY_BONUS'), 'canaries absent from everything sent to generateStory');
ok(!storyIn.insights.some((i: any) => i.title === 'Hidden strain'), 'insight citing a private entry (taint) excluded from story input');
ok(s.body.audit.excludedPrivateEntries === 3 && s.body.audit.excludedInsights >= 1, `audit: excluded ${s.body.audit.excludedPrivateEntries} private entries, ${s.body.audit.excludedInsights} insights`);
ok(JSON.stringify(s.body.audit.usedInsightIds) === JSON.stringify(storyIn.insights.map((i: any) => i.id)) && s.body.audit.usedInsightIds.length > 0, 'audit lists exactly the conclusions that went into the story (for owner review)');
const pub = await api('GET', `/share/${s.body.shareToken}`);
ok(pub.status === 200 && !leaks(pub.text) && !pub.text.includes('Hidden strain') && !pub.text.includes('audit'), 'public /share JSON: no canaries, no tainted insight, no audit counts');
ok(pub.body.title === "Aarav's Year in Review" && pub.body.story.headline.length > 0, 'public share returns story + title');
const s2 = await post('/story', aScope, A.pin);
ok(s2.body.shareToken === s.body.shareToken, 'regenerating keeps the same share link');
ok((await api('GET', '/share/not-a-token')).status === 404, 'unknown share token -> 404');
ok((await post('/story', aScope)).status === 403, 'story without PIN -> 403');

// ---- taint after the fact + private insight ----
const me = (await member(A)).body;
const refOfFirstPattern = (r.body.insights.find((i: any) => i.title === 'Turning X') ?? r.body.insights[0]).evidence_refs[0];
const victim = me.entries.find((e: any) => e.ref_code === refOfFirstPattern);
const victimInsights = (await member(A)).body.insights.filter((i: any) => i.evidence_refs.includes(refOfFirstPattern) && !i.is_private && !i.evidence_refs.includes(medRef));
ok(victimInsights.length > 0, 'found a shared insight whose evidence we can taint');
await api('PATCH', `/workspaces/${ws}/members/${A.id}/privacy`, { pin: A.pin, json: { targetType: 'entry', targetId: victim.id, isPrivate: true } });
const s3 = await post('/story', aScope, A.pin);
const in3 = rec.story.at(-1);
ok(!in3.entries.some((e: E) => e.refCode === refOfFirstPattern), 'entry marked private AFTER analysis is dropped from story input');
ok(victimInsights.every((v: any) => !in3.insights.some((i: any) => i.id === v.id)), 'insights now tainted by that entry are excluded');
ok(!JSON.stringify(in3).includes(victim.content), 'tainted entry text never sent');
const priv = (await member(A)).body.insights.find((i: any) => !i.is_private && !victimInsights.some((v: any) => v.id === i.id) && !i.evidence_refs.includes(medRef));
if (priv) {
  const before = priv.user_reshaped;
  const tog = await patch(priv.id, { isPrivate: true }, A.pin);
  ok(tog.body.is_private === 1 && tog.body.user_reshaped === before, 'private toggle on insight does not count as a reshape');
  await post('/story', aScope, A.pin);
  ok(!rec.story.at(-1).insights.some((i: any) => i.id === priv.id), 'insight marked private excluded from story input');
}

// ---- paraphrase leak: conclusion cites only PUBLIC records but its wording comes from a private one ----
{
  const publicRef = rec.story.at(-1).entries[0].refCode;
  const bad = await post('/insights', { ...aScope, category: 'pattern', title: 'Wording leak check', summary: 'Mentoring Isha paid off while out on medical leave.', confidence: 'strong', evidenceRefs: [publicRef] }, A.pin);
  ok(bad.status === 201, 'setup: a conclusion that cites only a public ref but says "medical leave"');
  const before = rec.story.length;
  const s5 = await post('/story', aScope, A.pin);
  ok(s5.status === 200 && !rec.story.at(-1).insights.some((i: any) => i.title === 'Wording leak check'), 'story input excludes a conclusion whose wording exists only in private records');
  ok(!JSON.stringify(rec.story.at(-1)).includes('medical leave'), 'the phrase "medical leave" is absent from everything sent to generateStory');
  ok(s5.body.audit.excludedInsights >= 1, 'audit counts the wording-excluded conclusion');

  // fail closed: even if the model itself reuses private-only wording, nothing is published
  const tokenBefore = s5.body.shareToken;
  const pubBefore = (await api('GET', `/share/${tokenBefore}`)).text;
  flags.leakInStory = true;
  const s6 = await post('/story', aScope, A.pin);
  flags.leakInStory = false;
  ok(s6.status === 422 && !JSON.stringify(s6.body).includes('surgery'), 'story whose text reuses private-only wording is refused (422) without echoing the phrase');
  ok(rec.story.length - before === 3, 'the refused story was retried once before giving up');
  ok((await api('GET', `/share/${tokenBefore}`)).text === pubBefore, 'the previously published story is left untouched');
}

// ---- team story + team views ----
const ts = await post('/story', { scope: 'team' });
const tin = rec.story.at(-1);
ok(ts.status === 200 && !tin.entries.some((e: E) => leaks(e.content)) && tin.entries.every((e: E) => e.memberName), 'team story input: shared, non-private entries only');
const tpub = await api('GET', `/share/${ts.body.shareToken}`);
ok(tpub.status === 200 && !leaks(tpub.text) && tpub.body.title.includes('Team Year in Review'), 'public team share has no canaries');
let ov = await api('GET', `/workspaces/${ws}`);
ok(ov.status === 200 && !leaks(ov.text) && ov.body.insights.length > 0, 'team overview (rollup) has no canaries');
// taint a team insight after the fact
const tIns = ov.body.insights[0];
const ownerEntry = [(await member(A)).body, (await member(B)).body].flatMap((m, i) => m.entries.map((e: any) => ({ ...e, who: [A, B][i] }))).find((e: any) => e.ref_code === tIns.evidence_refs[0]);
await api('PATCH', `/workspaces/${ws}/members/${ownerEntry.who.id}/privacy`, { pin: ownerEntry.who.pin, json: { targetType: 'entry', targetId: ownerEntry.id, isPrivate: true } });
ov = await api('GET', `/workspaces/${ws}`);
ok(!ov.body.insights.some((i: any) => i.id === tIns.id), 'team rollup hides an insight once a cited entry turns private');
await post('/chat', { scope: 'team', message: 'q' });
ok(!rec.chat.at(-1).insights.some((i: any) => i.id === tIns.id), 'team chat no longer receives the tainted insight');

// ---- errors ----
const count = async () => (await member(A)).body.insights.length;
const n0 = await count();
for (const [code, status] of [['AI_RATE_LIMITED', 429], ['AI_TIMEOUT', 504], ['AI_PARSE_ERROR', 502], ['AI_UPSTREAM_ERROR', 502]] as const) {
  flags.failWith = new AIError(code, 'boom');
  const e = await post('/analyze', aScope, A.pin);
  ok(e.status === status && e.body.code === code, `AI failure ${code} -> HTTP ${status} with code`);
}
flags.failWith = null;
ok((await count()) === n0, 'failed AI calls leave existing insights untouched');
flags.emptyAnalysis = true;
ok((await post('/analyze', aScope, A.pin)).status === 502 && (await count()) === n0, 'AI returning zero valid insights -> 502, old insights kept');
flags.emptyAnalysis = false;

// ---- overwrite ----
r = await post('/analyze', { ...aScope, overwriteReshaped: true }, A.pin);
ok(r.body.insights.length === 3 && !r.body.insights.some((i: any) => i.user_reshaped), 'overwriteReshaped: true replaces reshaped insights too');

server.close();
console.log(failed ? `\n${failed} FAILED` : '\nALL PASSED');
process.exit(failed ? 1 : 0);
