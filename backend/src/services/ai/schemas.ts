import { Type, type Schema } from '@google/genai';
import { z } from 'zod';

// ---------- Zod (validation of what the model returned) ----------

const category = z.enum(['pattern', 'turning_point', 'blind_spot']);
const confidence = z.enum(['strong', 'thin']);
const note = z.string().nullish().transform((v) => v ?? null);
const nonEmpty = z.string().trim().min(1);

const insight = z.object({
  category,
  title: nonEmpty,
  summary: nonEmpty,
  evidenceRefs: z.array(z.string()),
  confidence,
  thinEvidenceNote: note,
});

export const yearAnalysisSchema = z.object({ insights: z.array(insight) });

export const chatChallengeSchema = z.object({
  answer: nonEmpty,
  citedRefs: z.array(z.string()),
  honestyNote: note,
  proposedInsightUpdates: z.array(
    insight.extend({ action: z.enum(['update', 'create']), targetInsightId: z.number().int().nullish().transform((v) => v ?? null) }),
  ),
});

export const yearAheadPlanSchema = z.object({
  theme: nonEmpty,
  executiveSummary: nonEmpty,
  focusAreas: z.array(
    z.object({
      title: nonEmpty,
      linkedInsightTitles: z.array(z.string()),
      whyItMatters: nonEmpty,
      realisticHabits: z.array(z.string()),
      quarterlyMilestones: z.array(z.object({ quarter: z.enum(['Q1', 'Q2', 'Q3', 'Q4']), milestone: nonEmpty })),
      blindSpotGuardrail: nonEmpty,
    }),
  ),
});

export const shareableStorySchema = z.object({
  headline: nonEmpty,
  subtitle: nonEmpty,
  sections: z.array(z.object({ heading: nonEmpty, narrative: nonEmpty })),
  keyHighlights: z.array(z.string()),
  yearAheadPledge: nonEmpty,
});

export type YearAnalysis = z.infer<typeof yearAnalysisSchema>;
export type ChatChallenge = z.infer<typeof chatChallengeSchema>;
export type YearAheadPlan = z.infer<typeof yearAheadPlanSchema>;
export type ShareableStory = z.infer<typeof shareableStorySchema>;

// ---------- Gemini responseSchema (what the model is asked to produce) ----------

const str: Schema = { type: Type.STRING };
const strNullable: Schema = { type: Type.STRING, nullable: true };
const strList: Schema = { type: Type.ARRAY, items: str };
const obj = (properties: Record<string, Schema>): Schema => ({
  type: Type.OBJECT,
  properties,
  required: Object.keys(properties),
});
const arrayOf = (items: Schema): Schema => ({ type: Type.ARRAY, items });

const insightProps: Record<string, Schema> = {
  category: { type: Type.STRING, enum: ['pattern', 'turning_point', 'blind_spot'] },
  title: str,
  summary: str,
  evidenceRefs: strList,
  confidence: { type: Type.STRING, enum: ['strong', 'thin'] },
  thinEvidenceNote: strNullable,
};

export const yearAnalysisResponseSchema = obj({ insights: arrayOf(obj(insightProps)) });

export const chatChallengeResponseSchema = obj({
  answer: str,
  citedRefs: strList,
  honestyNote: strNullable,
  proposedInsightUpdates: arrayOf(
    obj({
      action: { type: Type.STRING, enum: ['update', 'create'] },
      targetInsightId: { type: Type.INTEGER, nullable: true },
      ...insightProps,
    }),
  ),
});

export const yearAheadPlanResponseSchema = obj({
  theme: str,
  executiveSummary: str,
  focusAreas: arrayOf(
    obj({
      title: str,
      linkedInsightTitles: strList,
      whyItMatters: str,
      realisticHabits: strList,
      quarterlyMilestones: arrayOf(obj({ quarter: { type: Type.STRING, enum: ['Q1', 'Q2', 'Q3', 'Q4'] }, milestone: str })),
      blindSpotGuardrail: str,
    }),
  ),
});

export const shareableStoryResponseSchema = obj({
  headline: str,
  subtitle: str,
  sections: arrayOf(obj({ heading: str, narrative: str })),
  keyHighlights: strList,
  yearAheadPledge: str,
});
