import type { ChatChallenge, ShareableStory, YearAheadPlan, YearAnalysis } from './schemas.js';

export type AIErrorCode = 'AI_RATE_LIMITED' | 'AI_TIMEOUT' | 'AI_PARSE_ERROR' | 'AI_UPSTREAM_ERROR';

export class AIError extends Error {
  constructor(public code: AIErrorCode, message: string, public status?: number) {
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

/** 'you' = private views (written to the person); 'names' = team views (refer to people by name). The public story always uses names. */
export type AddressAs = 'you' | 'names';

export interface AIProvider {
  analyzeYear(input: { scopeLabel: string; entries: EntryInput[]; addressAs?: AddressAs }): Promise<YearAnalysis>;
  askAndChallenge(input: { scopeLabel: string; message: string; entries: EntryInput[]; insights: InsightInput[]; addressAs?: AddressAs }): Promise<ChatChallenge>;
  generatePlan(input: { scopeLabel: string; insights: InsightInput[]; addressAs?: AddressAs }): Promise<YearAheadPlan>;
  generateStory(input: { scopeLabel: string; entries: EntryInput[]; insights: InsightInput[] }): Promise<ShareableStory>;
}
