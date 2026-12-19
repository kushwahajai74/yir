// Run against a live server: BASE=http://localhost:3111/api node scripts/smoke.mjs
const BASE = process.env.BASE ?? 'http://localhost:3000/api';
let failed = 0;
const ok = (cond, label) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}`); if (!cond) failed++; };
const call = async (method, path, { pin, json, form } = {}) => {
  const headers = {};
  if (pin) headers['x-member-pin'] = pin;
  if (json) headers['content-type'] = 'application/json';
  const r = await fetch(BASE + path, { method, headers, body: json ? JSON.stringify(json) : form });
  const text = await r.text();
  let body; try { body = JSON.parse(text); } catch { body = text; }
  return { status: r.status, body, text };
};

// ---- seed team ----
const seed = (await call('POST', '/workspaces/seed', { json: { type: 'team' } })).body;
const ws = seed.workspace.id;
const [A, B] = seed.members; // Aarav, Meera
ok(seed.members.length === 2, 'team seed creates 2 members');

const aView = await call('GET', `/workspaces/${ws}/members/${A.id}`, { pin: A.pin });
const bView = await call('GET', `/workspaces/${ws}/members/${B.id}`, { pin: B.pin });
ok(aView.status === 200 && bView.status === 200, 'each employee can open own space with own PIN');
ok((await call('GET', `/workspaces/${ws}/members/${A.id}`, { pin: B.pin })).status === 403, "B's PIN cannot open A's space");
ok((await call('GET', `/workspaces/${ws}/members/${B.id}`, { pin: A.pin })).status === 403, "A's PIN cannot open B's space");

const entries = (v) => v.body.entries;
const find = (v, text) => entries(v).find((e) => e.content.includes(text));
const medical = find(aView, 'PRIVATE_MEDICAL_LEAVE_OCT');
const salary = find(aView, 'PRIVATE_SALARY_BONUS');
const job = find(bView, 'PRIVATE_JOB_SEARCH_MEERA');
const side = find(bView, 'UNSHARED_SIDE_PROJECT');
ok(medical && salary && job && side, 'canary entries exist in their owners\' own views');
ok(medical.is_private === 1 && medical.share_with_team === 0, 'entry-level private canary flagged private');
ok(salary.is_private === 1, 'source-level private canary flagged private (cascade at ingest)');
ok(side.is_private === 0 && side.share_with_team === 0, 'unshared note is not private but not team-shared');

const get = (ref, pin) => call('GET', `/workspaces/${ws}/entries/${ref}`, { pin });
for (const [label, e, owner, other] of [['medical', medical, A, B], ['salary', salary, A, B], ['job-search', job, B, A], ['unshared side project', side, B, A]]) {
  ok((await get(e.ref_code, other.pin)).status === 403, `${label}: other employee's PIN -> 403`);
  ok((await get(e.ref_code)).status === 403, `${label}: team scope (no PIN) -> 403`);
  ok((await get(e.ref_code, owner.pin)).status === 200, `${label}: owner PIN -> 200`);
}
const shared = entries(aView).find((e) => e.is_private === 0 && e.share_with_team === 1);
ok((await get(shared.ref_code)).status === 200, 'shared entry readable in team scope');
ok((await get('S999999-E1')).status === 404, 'unknown ref -> 404');

// overview leaks nothing
const ov = await call('GET', `/workspaces/${ws}`);
ok(ov.status === 200 && !/PRIVATE_|UNSHARED_/.test(ov.text), 'workspace overview contains no canary text');
const counts = Object.fromEntries(ov.body.members.map((m) => [m.name, [m.total_sources, m.team_shared_sources]]));
ok(counts.Aarav?.join() === '5,4' && counts.Meera?.join() === '5,3', `source counts total/shared = ${JSON.stringify(counts)}`);

// ---- ingestion: paste, cascade ----
const paste = await call('POST', `/workspaces/${ws}/members/${A.id}/sources`, {
  pin: A.pin,
  json: { title: 'Pasted', sourceType: 'journal', rawText: 'First thought on 2026-05-01.\n\nSecond thought.\n\nThird.' },
});
ok(paste.status === 201 && paste.body.entryCount === 3, 'pasted text -> 3 entries');
ok((await call('POST', `/workspaces/${ws}/members/${A.id}/sources`, { json: { sourceType: 'journal', rawText: 'x' } })).status === 403, 'upload without PIN -> 403');
const pid = paste.body.source.id;
const refOf = async () => (await call('GET', `/workspaces/${ws}/members/${A.id}`, { pin: A.pin })).body.entries.filter((e) => e.source_id === pid);
let pe = await refOf();
ok(pe[0].entry_date === '2026-05-01' && pe[0].ref_code === `S${pid}-E1`, 'date extracted and ref code S{id}-E{n} assigned');
ok((await get(pe[0].ref_code)).status === 200, 'new shared entry visible to team');
const patch = (pin, body, member = A) => call('PATCH', `/workspaces/${ws}/members/${member.id}/privacy`, { pin, json: body });
ok((await patch(B.pin, { targetType: 'source', targetId: pid, isPrivate: true })).status === 403, "B's PIN cannot change A's privacy");
ok((await patch(A.pin, { targetType: 'source', targetId: pid, isPrivate: true })).status === 200, 'mark source private');
pe = await refOf();
ok(pe.every((e) => e.is_private === 1 && e.share_with_team === 0), 'private source cascades to all entries');
ok((await get(pe[0].ref_code)).status === 403, 'cascaded entry hidden from team scope');
ok((await patch(A.pin, { targetType: 'entry', targetId: pe[0].id, isPrivate: false })).status === 400, 'cannot un-private an entry inside a private source');
ok((await patch(A.pin, { targetType: 'source', targetId: pid, isPrivate: false })).status === 200, 'un-private source');
pe = await refOf();
ok(pe.every((e) => e.is_private === 0 && e.share_with_team === 0), 'un-private does not auto-share with team');
ok((await patch(A.pin, { targetType: 'source', targetId: pid, shareWithTeam: true })).status === 200 && (await refOf()).every((e) => e.share_with_team === 1), 'shareWithTeam cascades to entries');
ok((await patch(A.pin, { targetType: 'entry', targetId: pe[1].id, isPrivate: true })).status === 200 && (await get(pe[1].ref_code)).status === 403, 'single entry marked private');
ok((await patch(A.pin, { targetType: 'entry', targetId: bView.body.entries[0].id, isPrivate: true })).status === 404, "cannot target another member's entry");
ok((await patch(A.pin, { targetType: 'source', targetId: pid })).status === 400, 'empty privacy patch -> 400');

// ---- file uploads ----
const upload = (name, content, extra = {}) => {
  const form = new FormData();
  form.set('file', new Blob([content]), name);
  for (const [k, v] of Object.entries(extra)) form.set(k, v);
  return call('POST', `/workspaces/${ws}/members/${A.id}/sources`, { pin: A.pin, form });
};
const big = ['Date,Category,Amount', ...Array.from({ length: 400 }, (_, i) => `2026-${String(1 + (i % 12)).padStart(2, '0')}-15,${i % 2 ? 'Food' : 'Rent'},10.00`)].join('\n');
const bigRes = await upload('big.csv', big);
const bigEntries = (await call('GET', `/workspaces/${ws}/members/${A.id}`, { pin: A.pin })).body.entries.filter((e) => e.source_id === bigRes.body.source?.id);
ok(bigRes.status === 201 && bigEntries.length > 300 && bigEntries.length < 340, `400-row CSV -> 300 rows + summaries (${bigEntries.length} entries)`);
ok(bigEntries.some((e) => e.content.startsWith('Summary of all 400 rows - month 2026-01')) && bigEntries.some((e) => e.content.includes('Category Food')), 'monthly and category summary rows present');
ok(bigEntries[0].content === 'Date: 2026-01-15 | Category: Rent | Amount: 10.00' && bigEntries[0].entry_date === '2026-01-15', 'csv row format and date column');
const icsRes = await upload('cal.ics', 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nDTSTART:20260304T093000Z\r\nDTEND:20260304T103000Z\r\nSUMMARY:Planning\\, Q1\r\nDESCRIPTION:Long desc\r\n continued\r\nEND:VEVENT\r\nEND:VCALENDAR');
ok(icsRes.status === 201 && icsRes.body.entryCount === 1, '.ics upload -> 1 event');
const md = await upload('notes.md', '# Notes\n\n## March 4, 2026\nDid a thing.\n\n## 12 April 2026\nDid another.', { isPrivate: 'true' });
ok(md.status === 201 && md.body.entryCount === 2 && md.body.source.is_private === 1 && md.body.source.share_with_team === 0, '.md with human-date headings, multipart isPrivate=true forces share=0');
ok((await upload('x.pdf', 'nope')).status === 400, 'unsupported extension -> 400');
ok((await upload('empty.csv', 'a,b\n')).status === 400, 'unparseable/empty source -> 400');

// ---- personal seed ----
const p = (await call('POST', '/workspaces/seed', { json: { type: 'personal' } })).body;
ok(p.workspace.mode === 'personal' && p.members.length === 1, 'personal seed -> 1 member');

console.log(failed ? `\n${failed} FAILED` : '\nALL PASSED');
process.exit(failed ? 1 : 0);
