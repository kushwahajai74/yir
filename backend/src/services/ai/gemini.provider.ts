import { GoogleGenAI, type Schema } from '@google/genai';
import fs from 'node:fs';
import path from 'node:path';
import type { z } from 'zod';
import { env } from '../../env.js';
import {
  chatChallengeResponseSchema, chatChallengeSchema,
  shareableStoryResponseSchema, shareableStorySchema,
  yearAheadPlanResponseSchema, yearAheadPlanSchema,
  yearAnalysisResponseSchema, yearAnalysisSchema,
  type ChatChallenge, type ShareableStory, type YearAheadPlan, type YearAnalysis,
} from './schemas.js';
import { AIError, type AddressAs, type AIProvider, type EntryInput, type InsightInput } from './types.js';

/** The only part of the SDK this file uses; lets tests inject a fake. */
export type GenAIClient = {
  models: {
    generateContent(args: { model: string; contents: string; config: Record<string, unknown> }): Promise<{
      text?: string;
      candidates?: { finishReason?: string }[];
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number; totalTokenCount?: number };
    }>;
  };
};

const BASE_RULES = `You are the Year-in-Review Analyst. Work ONLY from the records provided below; never use outside knowledge and never invent facts.
Each record has a reference code like [S1-E4]. Cite evidence using those exact codes, copied verbatim. Never invent a code.
Be honest about evidence. Use confidence "strong" only when at least three records from different dates support the conclusion. If a theme appears in only one or two records, or is only hinted at, it can still be worth raising: mark it "thin" and say in thinEvidenceNote what is missing. Never invent a theme just to have a thin one, and do not overclaim.
Insights the user has reshaped are authoritative: never contradict them.
Records tagged [PRIVATE] belong to the user alone. You may use them to understand the person, but never quote or reveal their contents in any title, summary or answer text unless you also cite them in evidenceRefs/citedRefs. Never let a conclusion rest on a [PRIVATE] record without citing it.`;

const VOICE: Record<AddressAs, string> = {
  you: 'Write to the person directly, as "you". Never say "the user".',
  names: 'Refer to people by their names. Never say "the user".',
};

const fmtEntries = (entries: EntryInput[]) =>
  entries.map((e) => `${e.isPrivate ? '[PRIVATE] ' : ''}${e.memberName ? `[Member: ${e.memberName}] ` : ''}[${e.refCode}]${e.date ? ` (${e.date})` : ''} ${e.content}`).join('\n');

const fmtInsights = (insights: InsightInput[]) =>
  insights.length
    ? insights
        .map(
          (i) =>
            `#${i.id} [${i.category}] ${i.title}${i.userReshaped ? ' (USER-RESHAPED)' : ''}: ${i.summary} | confidence: ${i.confidence}${
              i.thinEvidenceNote ? ` (${i.thinEvidenceNote})` : ''
            } | evidence: ${i.evidenceRefs.join(', ') || 'none'}`,
        )
        .join('\n')
    : '(none yet)';

const transientStatus = (e: unknown) => {
  const s = (e as { status?: number })?.status;
  return s === 503 || s === 500 || s === 502 || s === 504;
};
const isRateLimit = (e: unknown) =>
  (e as { status?: number })?.status === 429 || /RESOURCE_EXHAUSTED|\b429\b/.test(String((e as Error)?.message ?? ''));

function toAIError(e: unknown): AIError {
  if (e instanceof AIError) return e;
  if (isRateLimit(e)) return new AIError('AI_RATE_LIMITED', 'The AI model is rate limited. Please retry shortly.');
  return new AIError('AI_UPSTREAM_ERROR', `AI provider error: ${(e as Error)?.message ?? 'unknown'}`.slice(0, 300), (e as { status?: number })?.status);
}

const DEBUG_FILE = path.join(path.dirname(path.resolve(env.DB_PATH)), 'ai-debug.log');

/** One metadata line to the console always; with AI_DEBUG=1 also the full detail (prompt / raw response) to ai-debug.log. */
function log(line: string, detail?: string) {
  console.log(`[ai] ${line}`);
  if (env.AI_DEBUG === '1' && detail !== undefined) fs.appendFileSync(DEBUG_FILE, `\n=== ${new Date().toISOString()} ${line}\n${detail}\n`);
}

export class GeminiProvider implements AIProvider {
  private client: GenAIClient;

  constructor(client?: GenAIClient, private timeoutMs = 90_000) {
    this.client = client ?? (new GoogleGenAI({ apiKey: env.GEMINI_API_KEY }) as unknown as GenAIClient);
  }

  // ---- public API ----

  async analyzeYear(input: { scopeLabel: string; entries: EntryInput[]; addressAs?: AddressAs }): Promise<YearAnalysis> {
    const prompt = `Analyze the year for: ${input.scopeLabel}.
Find Patterns (recurring behaviours/themes), Turning Points (moments the year changed direction) and Blind Spots (things the records suggest but the person does not notice or never mention, e.g. quiet gaps, contradictions between notes and numbers).
Every insight needs at least one valid evidence reference.
If the records genuinely contain themes that are sparse (mentioned once or twice, or only hinted at), include one or two of them as "thin" conclusions so the person can see where the evidence runs out.
${VOICE[input.addressAs ?? 'you']}

RECORDS:
${fmtEntries(input.entries)}`;
    const out = await this.generate('reasoning', prompt, yearAnalysisResponseSchema, yearAnalysisSchema);
    const kept = this.cleanInsights(out.insights, input.entries);
    log(`analyzeYear: model returned ${out.insights.length} insights, ${kept.length} kept after ref validation`, `RETURNED REFS: ${JSON.stringify(out.insights.map((i) => i.evidenceRefs))}`);
    return { insights: kept };
  }

  async askAndChallenge(input: { scopeLabel: string; message: string; entries: EntryInput[]; insights: InsightInput[]; addressAs?: AddressAs }): Promise<ChatChallenge> {
    const prompt = `Answer the user's question about their year (${input.scopeLabel}) using only the records. Cite refs in citedRefs. If the records cannot answer, say so in honestyNote instead of guessing.
If the user challenges or wants to reshape a conclusion, return proposedInsightUpdates: use action "update" with targetInsightId set to the existing insight's number, or "create" with targetInsightId null for a new one. Otherwise return an empty proposedInsightUpdates array. Never propose changes the user did not ask for.
${VOICE[input.addressAs ?? 'you']}

CURRENT INSIGHTS:
${fmtInsights(input.insights)}

RECORDS:
${fmtEntries(input.entries)}

USER MESSAGE:
${input.message}`;
    const out = await this.generate('fast', prompt, chatChallengeResponseSchema, chatChallengeSchema);
    const valid = new Set(input.entries.map((e) => e.refCode));
    const known = new Set(input.insights.map((i) => i.id));
    return {
      ...out,
      citedRefs: this.refs(out.citedRefs, valid),
      proposedInsightUpdates: this.cleanInsights(out.proposedInsightUpdates, input.entries).map((u) =>
        u.action === 'update' && !(u.targetInsightId !== null && known.has(u.targetInsightId)) ? { ...u, action: 'create' as const, targetInsightId: null } : u,
      ),
    };
  }

  async generatePlan(input: { scopeLabel: string; insights: InsightInput[]; addressAs?: AddressAs }): Promise<YearAheadPlan> {
    const prompt = `Create a realistic year-ahead plan for: ${input.scopeLabel}, grounded ONLY in the insights below. Small, achievable habits, one milestone per quarter per focus area, and for each focus area a guardrail against a blind spot. Link each focus area to insights by their exact titles (linkedInsightTitles). Where an insight is thin, plan to gather evidence rather than assume. Honour USER-RESHAPED insights exactly.
${VOICE[input.addressAs ?? 'you']}

INSIGHTS:
${fmtInsights(input.insights)}`;
    return this.generate('reasoning', prompt, yearAheadPlanResponseSchema, yearAheadPlanSchema);
  }

  async generateStory(input: { scopeLabel: string; entries: EntryInput[]; insights: InsightInput[] }): Promise<ShareableStory> {
    const prompt = `Write a warm, polished, shareable Year-in-Review story for: ${input.scopeLabel}. It will be published on a public link, so use only the material below, be truthful (mention thin evidence modestly rather than overclaiming), and do not add personal details beyond it. Do not put reference codes like [S1-E4] in the text. The conclusions below may be written as "you"; in the story always refer to the person by name, never as "you" or "the user", because strangers will read it. 3-5 sections.

INSIGHTS:
${fmtInsights(input.insights)}

RECORDS:
${fmtEntries(input.entries)}`;
    const story = await this.generate('fast', prompt, shareableStoryResponseSchema, shareableStorySchema);
    // codes mean nothing to a public reader (and the model sometimes echoes them anyway)
    const clean = (t: string) => t.replace(/\s*\[\s*S\d+-E\d+(?:\s*,\s*S\d+-E\d+)*\s*\]/g, '').replace(/\s+([.,;:])/g, '$1');
    return {
      headline: clean(story.headline), subtitle: clean(story.subtitle), yearAheadPledge: clean(story.yearAheadPledge),
      keyHighlights: story.keyHighlights.map(clean),
      sections: story.sections.map((x) => ({ heading: clean(x.heading), narrative: clean(x.narrative) })),
    };
  }

  // ---- internals ----

  /** Models often echo refs as "[S1-E4]" or "S1-E4 (2026-02-10)": pull out the bare codes. */
  private refs(list: string[], valid: Set<string>): string[] {
    return [...new Set(list.flatMap((r) => r.match(/S\d+-E\d+/g) ?? []).filter((r) => valid.has(r)))];
  }

  /** Strips hallucinated ref codes; drops insights left with no valid evidence; forces a note on thin insights. */
  private cleanInsights<T extends { evidenceRefs: string[]; confidence: 'strong' | 'thin'; thinEvidenceNote: string | null }>(items: T[], entries: EntryInput[]): T[] {
    const valid = new Set(entries.map((e) => e.refCode));
    return items
      .map((i) => ({ ...i, evidenceRefs: this.refs(i.evidenceRefs, valid) }))
      .filter((i) => i.evidenceRefs.length > 0)
      // "strong" needs at least three cited records; fewer means thin, whatever the model said
      .map((i) => (i.confidence === 'strong' && i.evidenceRefs.length < 3 ? { ...i, confidence: 'thin' as const, thinEvidenceNote: i.thinEvidenceNote?.trim() || `Only ${i.evidenceRefs.length} record${i.evidenceRefs.length === 1 ? '' : 's'} support this, so treat it as a hunch until there is more.` } : i))
      .map((i) => (i.confidence === 'thin' && !i.thinEvidenceNote?.trim() ? { ...i, thinEvidenceNote: 'Evidence for this is limited; more records would be needed to be sure.' } : i));
  }

  /** reasoning calls fall back to AI_MODEL once on 429; every call gets a 90s timeout and one retry on 503 / bad JSON. */
  private async generate<S extends z.ZodTypeAny>(kind: 'reasoning' | 'fast', prompt: string, responseSchema: Schema, zodSchema: S): Promise<z.infer<S>> {
    const primary = kind === 'reasoning' ? (env.AI_REASONING_MODEL ?? env.AI_MODEL) : env.AI_MODEL;
    try {
      return await this.withRetry(primary, prompt, responseSchema, zodSchema);
    } catch (e) {
      // quota (429) or a model that stays overloaded after its retry (503): try the lighter model once
      if (e instanceof AIError && (e.code === 'AI_RATE_LIMITED' || e.status === 503) && primary !== env.AI_MODEL) {
        return this.withRetry(env.AI_MODEL, prompt, responseSchema, zodSchema);
      }
      throw e;
    }
  }

  private async withRetry<S extends z.ZodTypeAny>(model: string, prompt: string, responseSchema: Schema, zodSchema: S): Promise<z.infer<S>> {
    let last: unknown;
    for (let attempt = 1; attempt <= 2; attempt++) {
      const t0 = Date.now();
      const tag = `model=${model} attempt=${attempt} promptChars=${prompt.length}`;
      if (attempt === 1) log(`request ${tag}`, `PROMPT:\n${prompt}`);
      try {
        const res = await this.call(model, prompt, responseSchema);
        const text = res.text ?? '';
        const u = res.usageMetadata;
        const meta = `${Date.now() - t0}ms finish=${res.candidates?.[0]?.finishReason ?? '?'} tokens(in/out/thinking)=${u?.promptTokenCount ?? '?'}/${u?.candidatesTokenCount ?? '?'}/${u?.thoughtsTokenCount ?? 0} responseChars=${text.length}`;
        log(`response ${tag} ${meta}`, `RAW RESPONSE:\n${text}`);
        return this.parse(text, zodSchema);
      } catch (e) {
        last = e;
        const why = e instanceof AIError ? e.code : `status=${(e as { status?: number })?.status ?? '?'}`;
        const retryable = (e instanceof AIError && e.code === 'AI_PARSE_ERROR') || transientStatus(e);
        log(`FAILED ${tag} after ${Date.now() - t0}ms: ${why} ${(e as Error).message}${retryable && attempt === 1 ? ' -> retrying' : ''}`);
        if (!retryable) break;
      }
    }
    throw toAIError(last);
  }

  private async call(model: string, prompt: string, responseSchema: Schema) {
    const ac = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        ac.abort();
        reject(new AIError('AI_TIMEOUT', `The AI model did not respond within ${this.timeoutMs / 1000}s.`));
      }, this.timeoutMs);
    });
    try {
      // No tools are attached on purpose: no Google Search grounding, analysis is strictly from user data.
      const res = await Promise.race([
        this.client.models.generateContent({
          model,
          contents: prompt,
          config: {
            systemInstruction: BASE_RULES,
            responseMimeType: 'application/json',
            responseSchema,
            abortSignal: ac.signal,
          },
        }),
        timeout,
      ]);
      return res;
    } finally {
      clearTimeout(timer);
    }
  }

  private parse<S extends z.ZodTypeAny>(text: string, zodSchema: S): z.infer<S> {
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new AIError('AI_PARSE_ERROR', 'The AI returned malformed JSON.');
    }
    const r = zodSchema.safeParse(json);
    if (!r.success) throw new AIError('AI_PARSE_ERROR', 'The AI response did not match the expected structure.');
    return r.data;
  }
}
