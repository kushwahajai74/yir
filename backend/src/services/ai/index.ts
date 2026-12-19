import { env } from '../../env.js';
import { GeminiProvider } from './gemini.provider.js';
import type { AIProvider } from './types.js';

let provider: AIProvider | undefined;

/** Route handlers call this; they never import the SDK or know the provider. */
export function getAIProvider(): AIProvider {
  provider ??= createProvider();
  return provider;
}

/** Test seam only: lets scripts inject a fake provider. Not used by the app. */
export function setAIProvider(p: AIProvider | undefined) {
  provider = p;
}

function createProvider(): AIProvider {
  switch (env.AI_PROVIDER) {
    case 'gemini':
      return new GeminiProvider();
  }
}

export { AIError } from './types.js';
export type { AddressAs, AIErrorCode, AIProvider, EntryInput, InsightInput } from './types.js';
export type { ChatChallenge, ShareableStory, YearAheadPlan, YearAnalysis } from './schemas.js';
