import type { ChatChallenge, ShareableStory, YearAheadPlan, YearAnalysis } from './schemas.js';

export type AIErrorCode = 'AI_RATE_LIMITED' | 'AI_TIMEOUT' | 'AI_PARSE_ERROR' | 'AI_UPSTREAM_ERROR';

export class AIError extends Error {
  constructor(public code: AIErrorCode, message: string) {
    super(message);
  }
}

/** One addressable entry handed to the model. memberName is set for team-scope calls. */
export type EntryInput = { refCode: string; date: string | null; content: string; memberName?: string; isPrivate?: boolean };

export type InsightInput = {
  id: number;
  category: 'pattern' | 'turning_point' | 'blind_spot';
  title: string;
  summary: string;
  evidenceRefs: string[];
  confidence: 'strong' | 'thin';
  thinEvidenceNote: string | null;
  userReshaped: boolean;
};

export interface AIProvider {
  analyzeYear(input: { scopeLabel: string; entries: EntryInput[] }): Promise<YearAnalysis>;
  askAndChallenge(input: { scopeLabel: string; message: string; entries: EntryInput[]; insights: InsightInput[] }): Promise<ChatChallenge>;
  generatePlan(input: { scopeLabel: string; insights: InsightInput[] }): Promise<YearAheadPlan>;
  generateStory(input: { scopeLabel: string; entries: EntryInput[]; insights: InsightInput[] }): Promise<ShareableStory>;
}
