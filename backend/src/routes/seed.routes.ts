import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { db } from '../db/sqlite.js';
import { hashPin } from '../pin.js';
import { rateLimit } from '../rateLimit.js';
import { createSource, type SourceType } from '../ingest.js';
import type { Format } from '../parsers/index.js';

// ---------- demo data (year 2026) ----------

const pad = (n: number) => String(n).padStart(2, '0');
const weekDate = (w: number) => new Date(Date.UTC(2026, 0, 5 + 7 * w)).toISOString().slice(0, 10); // Mondays
function rng(seed: number) {
  let s = seed;
  return () => (s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296;
}

/** Expenses: food delivery spikes in stressful months (Feb/Oct/Nov); the gym charge silently stops after July. */
function expensesCsv() {
  const r = rng(7);
  const rows = ['Date,Category,Merchant,Amount'];
  for (let w = 0; w < 52; w++) {
    const d = weekDate(w);
    const m = +d.slice(5, 7);
    const day = +d.slice(8, 10);
    rows.push(`${d},Groceries,FreshMart,${(60 + r() * 50).toFixed(2)}`);
    const delivery = [2, 10, 11].includes(m) ? 2 : r() < 0.4 ? 1 : 0;
    for (let i = 0; i < delivery; i++) rows.push(`${d},Food Delivery,Swiggy,${(18 + r() * 17).toFixed(2)}`);
    if (m <= 7 && day <= 7) rows.push(`${d},Fitness,Cult Gym,45.00`);
    if (r() < 0.1) rows.push(`${d},Books,Bookshop,${(12 + r() * 20).toFixed(2)}`);
  }
  rows.push('2026-08-10,Travel,Flights Goa,320.00', '2026-08-12,Travel,Resort Goa,540.00');
  return rows.join('\n');
}

/** Weekly activity log: on-call spike in Feb, overtime Oct-Nov, no rows during the Oct 12-23 leave. */
function activityCsv() {
  const r = rng(21);
  const rows = ['Date,Project,Activity,Hours'];
  for (let w = 0; w < 52; w++) {
    if (w === 40 || w === 41) continue;
    const d = weekDate(w);
    const project = w <= 15 ? 'Billing Revamp' : w <= 21 ? 'Platform Maintenance' : 'Payments Migration';
    const crunch = w >= 43 && w <= 46;
    rows.push(`${d},${project},Engineering,${(crunch ? 40 + r() * 8 : 28 + r() * 10).toFixed(1)}`);
    const onCall = w >= 5 && w <= 8 ? 12 + r() * 8 : r() < 0.4 ? r() * 4 : 0;
    if (onCall > 0.5) rows.push(`${d},On-call,Incident response,${onCall.toFixed(1)}`);
    if (w >= 18 && w % 2 === 0) rows.push(`${d},Mentoring,1:1 with Isha,2.0`);
  }
  return rows.join('\n');
}

type Ev = [string, string | null, string, string | null, string, string?]; // startDate, startTime, endDate, endTime, summary, description
function ics(events: Ev[]) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0'];
  events.forEach(([sd, st, ed, et, summary, desc], i) => {
    lines.push('BEGIN:VEVENT', `UID:${i}@demo`);
    lines.push(st ? `DTSTART:${sd}T${st}00` : `DTSTART;VALUE=DATE:${sd}`);
    lines.push(et ? `DTEND:${ed}T${et}00` : `DTEND;VALUE=DATE:${ed}`);
    lines.push(`SUMMARY:${summary}`);
    if (desc) lines.push(`DESCRIPTION:${desc}`);
    lines.push('END:VEVENT');
  });
  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

const AARAV_JOURNAL = `# Work journal 2026

## 2026-01-05
New year. Goals: ship the billing revamp, run three times a week, read more. Feeling ambitious.

## 2026-01-19
Gym three times this week and energy is great. Billing revamp kickoff went well.

## 2026-02-10
Rough month. Three on-call incidents, slept badly, skipped the gym all week. Ordering dinner most nights because I can't face cooking.

## 2026-02-24
Feeling flat. Haven't told anyone. The billing revamp slipped by two weeks and I keep thinking it's my fault.

## 2026-03-15
Recovering. Swapped on-call rotations with Rohan and restarted the gym.

## 2026-04-08
Billing revamp beta shipped. Genuinely proud. The team celebrated with lunch.

## 2026-05-12
Started mentoring Isha, the new junior engineer. Enjoyed it much more than expected. Missed Dad's birthday call, again.

## 2026-06-03
Turning point: the director asked me to lead the payments migration. Said yes even though I'm nervous. Started morning runs the same day.

## 2026-06-28
Half marathon training, week 4. Feeling the strongest I have all year.

## 2026-07-20
The migration is moving but I'm doing nearly everything myself. Delegating feels slower than just doing it.

## 2026-08-16
A week offline in Goa. A proper reset. Didn't open my laptop once.

## 2026-09-09
Back to a huge backlog. Noticed my gym membership has not been charged for a while, so I must have lapsed without noticing.

## 2026-10-06
PRIVATE_MEDICAL_LEAVE_OCT: starting two weeks of medical leave on the 12th for a surgery. I haven't told the team the reason; the calendar will just say out of office.

## 2026-10-27
Back from leave. Energy is low but the migration kept moving thanks to Isha stepping up.

## 2026-11-18
Migration cutover done. Pretty burned out. Lesson: I over-own things and then resent it.

## 2026-12-10
Year reflection: proud of the migration and the running. Next year I want to protect my sleep and actually hand work off.
`;

const AARAV_COMP = `2026-03-31 PRIVATE_SALARY_BONUS: annual bonus landed at 12% of base, lower than the 20% I was hoping for.

2026-09-30 Asked for a band change tied to leading the migration. Manager said to revisit in Q1.`;

const AARAV_CAL: Ev[] = [
  ['20260119', '0900', '20260119', '1000', 'Billing Revamp kickoff'],
  ['20260210', '1400', '20260210', '1500', 'Incident review: payment gateway'],
  ['20260213', '1000', '20260213', '1100', 'Postmortem: gateway outage'],
  ['20260224', '1500', '20260224', '1600', 'Stakeholder check-in: revamp slip'],
  ['20260408', '1100', '20260408', '1200', 'Billing Revamp beta launch'],
  ['20260512', '1000', '20260512', '1100', '1:1 mentoring with Isha'],
  ['20260603', '1500', '20260603', '1600', 'Payments migration planning with director'],
  ['20260628', '0700', '20260628', '0900', 'Long run (half marathon prep)'],
  ['20260814', null, '20260822', null, 'Goa vacation'],
  ['20260915', '1000', '20260915', '1100', 'Migration status review'],
  ['20260920', '0600', '20260920', '0900', 'Half marathon race day'],
  ['20261012', null, '20261024', null, 'Out of office'],
  ['20261027', '1000', '20261027', '1100', 'Return sync with Isha'],
  ['20261110', '1400', '20261110', '1600', 'Cutover rehearsal'],
  ['20261117', '2200', '20261118', '0200', 'Payments migration cutover night'],
  ['20261210', '1100', '20261210', '1200', 'Year-end review with manager', 'Discuss promotion timeline'],
];

const MEERA_JOURNAL = `## 2026-01-12
Goal for the year: rebuild the design system. I'm excited and a bit scared of the scope.

## 2026-03-09
Research sprint finished: twelve user interviews. This was the best work I did all year.

## 2026-04-22
Friction with the PM over scope. I said yes to everything again rather than push back.

## 2026-06-15
The redesign shipped and the feedback was great. Felt seen.

## 2026-07-27
Tired. Creative block for weeks; I scroll instead of sketching.

## 2026-09-14
Took on two extra projects to help out and now I'm overcommitted.

## 2026-11-03
Handoff docs were late and engineering waited on me twice. Embarrassing. Aarav was kind about it.

## 2026-12-08
Year reflection: proud of the research. I want to learn to say no.
`;

const MEERA_RETRO = `Team Retro, 9 July 2026: Q2 payments work and design.

## What went well
Research findings changed the roadmap, and the redesign shipped on time. Engineering and design paired weekly.

## What did not go well
Scope kept growing after kickoff. Handoff docs arrived late, and on-call load was uneven across the team.

## Actions
Freeze scope two weeks before ship. Design handoff template by August. Rotate on-call fairly.`;

const MEERA_PRIVATE = `2026-05-20 PRIVATE_JOB_SEARCH_MEERA: updated my portfolio and talked to two recruiters this month.

2026-08-30 Turned down one offer call. Not ready to leave yet.`;

const MEERA_SIDE = `2026-02-14 UNSHARED_SIDE_PROJECT: sketching a small illustration app on weekends, nothing to do with work.

2026-10-18 Side project got 40 beta signups. Not telling the team yet.`;

const MEERA_CAL: Ev[] = [
  ['20260309', '1000', '20260313', '1700', 'User research sprint'],
  ['20260422', '1400', '20260422', '1500', 'Scope discussion with PM'],
  ['20260615', '1100', '20260615', '1200', 'Redesign launch'],
  ['20260709', '1500', '20260709', '1600', 'Team retro'],
  ['20260914', '1000', '20260914', '1100', 'Kickoff: two extra projects'],
  ['20261103', '1500', '20261103', '1600', 'Handoff review with engineering'],
  ['20261208', '1100', '20261208', '1200', 'Year-end review'],
];

type SeedSource = {
  title: string;
  sourceType: SourceType;
  format: Format;
  text: string;
  isPrivate?: boolean;
  shareWithTeam?: boolean;
  privateEntryMarker?: string; // entries containing this text are marked private individually
};

const AARAV: SeedSource[] = [
  { title: 'Work journal 2026', sourceType: 'journal', format: 'text', text: AARAV_JOURNAL, privateEntryMarker: 'PRIVATE_MEDICAL_LEAVE_OCT' },
  { title: 'Expenses 2026', sourceType: 'csv', format: 'csv', text: expensesCsv() },
  { title: 'Work activity log 2026', sourceType: 'csv', format: 'csv', text: activityCsv() },
  { title: 'Calendar 2026', sourceType: 'calendar', format: 'ics', text: ics(AARAV_CAL) },
  { title: 'Compensation notes (private)', sourceType: 'journal', format: 'text', text: AARAV_COMP, isPrivate: true },
];

const MEERA: SeedSource[] = [
  { title: 'Design journal 2026', sourceType: 'journal', format: 'text', text: MEERA_JOURNAL },
  { title: 'Team retro Q2', sourceType: 'retro', format: 'text', text: MEERA_RETRO },
  { title: 'Calendar 2026', sourceType: 'calendar', format: 'ics', text: ics(MEERA_CAL) },
  { title: 'Career thoughts (private)', sourceType: 'journal', format: 'text', text: MEERA_PRIVATE, isPrivate: true },
  { title: 'Side project notes (not shared with team)', sourceType: 'journal', format: 'text', text: MEERA_SIDE, shareWithTeam: false },
];

// ---------- seeding ----------

function addMember(wsId: string, name: string, roleLabel: string, pin: string, sources: SeedSource[]) {
  const id = randomUUID();
  db.prepare('INSERT INTO members (id, workspace_id, name, role_label, access_pin) VALUES (?, ?, ?, ?, ?)').run(id, wsId, name, roleLabel, hashPin(pin));
  for (const s of sources) {
    const { sourceId } = createSource({
      wsId, memberId: id, title: s.title, sourceType: s.sourceType, format: s.format, rawText: s.text,
      isPrivate: !!s.isPrivate, shareWithTeam: s.shareWithTeam ?? true,
    });
    if (s.privateEntryMarker) {
      db.prepare('UPDATE source_entries SET is_private = 1, share_with_team = 0 WHERE source_id = ? AND content LIKE ?').run(
        sourceId, `%${s.privateEntryMarker}%`,
      );
    }
  }
  return { id, name, roleLabel, pin };
}

function seedWorkspace(type: 'personal' | 'team') {
  return db.transaction(() => {
    const wsId = randomUUID();
    const name = type === 'personal' ? 'Demo Personal Year' : 'Demo Team Year';
    db.prepare('INSERT INTO workspaces (id, name, mode) VALUES (?, ?, ?)').run(wsId, name, type);
    // Demo PINs are fixed and returned so evaluators can unlock the demo members.
    const members =
      type === 'personal'
        ? [addMember(wsId, 'Demo User', 'Software engineer', '1111', AARAV)]
        : [addMember(wsId, 'Aarav', 'Software engineer', '1111', AARAV), addMember(wsId, 'Meera', 'Product designer', '2222', MEERA)];
    return { workspace: { id: wsId, name, mode: type }, members };
  })();
}

export const seedRouter = Router();

seedRouter.post('/workspaces/seed', rateLimit('create'), (req, res) => {
  const { type } = z.object({ type: z.enum(['personal', 'team']) }).parse(req.body);
  res.status(201).json(seedWorkspace(type));
});
