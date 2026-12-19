// Recording fake AI provider shared by scripts/e2e.ts and scripts/serve-fake.ts. Uses no network and no tokens.
import { AIError } from '../src/services/ai/index.js';
import type { AIProvider as P, EntryInput as E } from '../src/services/ai/index.js';

export const rec = { analyze: [] as any[], chat: [] as any[], plan: [] as any[], story: [] as any[] };
export const flags: { failWith: InstanceType<typeof AIError> | null; emptyAnalysis: boolean; leakInStory: boolean } = { failWith: null, emptyAnalysis: false, leakInStory: false };
export const fake: P = {
  async analyzeYear(input) {
    rec.analyze.push(input);
    if (flags.failWith) throw flags.failWith;
    if (flags.emptyAnalysis) return { insights: [] };
    const e = input.entries;
    const priv = e.find((x: E) => x.content.includes('PRIVATE_MEDICAL_LEAVE_OCT'));
    return {
      insights: [
        { category: 'pattern', title: 'Pattern A', summary: `The same habit shows up all year: you take work on and rarely hand it off. In the early notes it reads as drive [${e[0].refCode}], but by the middle of the year it has become doing everything yourself because delegating "feels slower" [${e[1].refCode}].`, evidenceRefs: [e[0].refCode, e[1].refCode], confidence: 'strong', thinEvidenceNote: null },
        { category: 'blind_spot', title: 'Hidden strain', summary: `Your notes describe how busy you were, but not how tired. The calendar and the activity log both show the load rising before you wrote anything about it [${e[3].refCode}].`, evidenceRefs: [(priv ?? e[2]).refCode, e[3].refCode], confidence: 'strong', thinEvidenceNote: null },
        { category: 'turning_point', title: 'Turning X', summary: `Something changes here, but there is only one record to go on [${e[4].refCode}]. It may be a real turning point or just a good week.`, evidenceRefs: [e[4].refCode], confidence: 'thin', thinEvidenceNote: 'Only one note mentions this. A second journal entry or a calendar event around the same time would tell us whether it lasted.' },
      ],
    };
  },
  async askAndChallenge(input) {
    rec.chat.push(input);
    if (flags.failWith) throw flags.failWith;
    const target = input.insights[0];
    const base = { category: 'pattern' as const, summary: `Taking your correction on board: the stronger pattern is that you carry the load alone and recover last [${input.entries[0].refCode}]. I have kept the evidence but changed the emphasis.`, evidenceRefs: [input.entries[0].refCode, 'S999-E1'], confidence: 'strong' as const, thinEvidenceNote: null };
    return {
      answer: `Two stretches stand out. February was the heaviest, with repeated incident work and a quiet note about feeling flat [${input.entries[0].refCode}]. The autumn was the second, when the workload peaked [${input.entries[1].refCode}]. The records say what happened, but they say little about why, so treat the reasons as a reading, not a fact.`, citedRefs: [input.entries[0].refCode], honestyNote: 'Your records have no sleep or energy data, so any claim about being drained rests on what you wrote, not on measurements.',
      proposedInsightUpdates: [
        { action: 'update' as const, targetInsightId: target?.id ?? null, title: 'Reshaped: Pattern A', ...base },
        { action: 'create' as const, targetInsightId: null, title: 'Brand new insight', ...base },
      ],
    };
  },
  async generatePlan(input) {
    rec.plan.push(input);
    if (flags.failWith) throw flags.failWith;
    return {
      theme: 'Protect your energy and share the load', executiveSummary: 'Next year is about keeping the ambition and changing how the work gets done: hand more off earlier, notice strain sooner, and treat recovery as part of the plan, not a reward after it.',
      focusAreas: input.insights.map((i) => ({ title: `Focus on ${i.title}`, linkedInsightTitles: [i.title], whyItMatters: 'This came up in your own records more than once, and it is the part of the year you said you would change.', realisticHabits: ['Hand off one task each week before starting it yourself', 'Write two lines every Friday on how the week felt'], quarterlyMilestones: [{ quarter: 'Q1' as const, milestone: 'Weekly handoff habit in place' }, { quarter: 'Q2' as const, milestone: 'First project run with a named co-owner' }, { quarter: 'Q3' as const, milestone: 'Review the Friday notes for early warning signs' }, { quarter: 'Q4' as const, milestone: 'Year-end check against this plan' }], blindSpotGuardrail: 'If two Friday notes in a row mention exhaustion, drop one commitment that week.' })),
    };
  },
  async generateStory(input) {
    rec.story.push(input);
    if (flags.failWith) throw flags.failWith;
    return {
      headline: 'A year of building, and learning to share the load', subtitle: 'What the notes, numbers and calendar say about the year behind, and the one thing to change in the year ahead.', keyHighlights: input.insights.map((i) => i.title), yearAheadPledge: 'Keep the ambition, hand more off, and protect the recovery time.',
      sections: [{ heading: 'The shape of the year', narrative: `${flags.leakInStory ? 'After the surgery things slowed down. ' : ''}The year started with clear goals and a lot of momentum. Looking across ${input.entries.length} records, the strongest thread is a habit of taking things on, and doing them well.` }, { heading: 'Where it got hard', narrative: 'There was a stretch where the pace caught up. The records show the workload climbing before it shows up in the notes, which is worth noticing for next time.' }, { heading: 'What comes next', narrative: 'The plan for next year keeps what worked, and adds small habits to share the load and catch strain early.' }],
    };
  },
};
