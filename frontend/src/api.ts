export type Cat = 'pattern' | 'turning_point' | 'blind_spot';
export type Confidence = 'strong' | 'thin';
export type WorkspaceMeta = { id: string; name: string; mode: 'personal' | 'team'; created_at: string };
export type MemberInfo = { id: string; name: string; role_label: string | null; total_sources: number; team_shared_sources: number };
export type Insight = {
  id: number; scope: 'member' | 'team'; member_id: string | null; category: Cat; title: string; summary: string;
  evidence_refs: string[]; confidence: Confidence; thin_evidence_note: string | null; is_private: number; user_reshaped: number; updated_at: string;
};
export type Source = { id: number; title: string; source_type: string; is_private: number; share_with_team: number; created_at: string };
export type Entry = { id: number; source_id: number; ref_code: string; entry_date: string | null; content: string; is_private: number; share_with_team: number };
export type Artifact = { id: number; kind: 'chat_turn' | 'year_plan' | 'share_story'; payload: string; share_token: string | null; updated_at: string };
export type Proposal = {
  action: 'update' | 'create'; targetInsightId: number | null; category: Cat; title: string; summary: string;
  evidenceRefs: string[]; confidence: Confidence; thinEvidenceNote: string | null;
};
export type ChatOut = { answer: string; citedRefs: string[]; honestyNote: string | null; proposedInsightUpdates: Proposal[] };
export type Plan = {
  theme: string; executiveSummary: string; reshapedInsightsUsed?: number;
  focusAreas: { title: string; linkedInsightTitles: string[]; whyItMatters: string; realisticHabits: string[]; quarterlyMilestones: { quarter: string; milestone: string }[]; blindSpotGuardrail: string }[];
};
export type Story = { headline: string; subtitle: string; sections: { heading: string; narrative: string }[]; keyHighlights: string[]; yearAheadPledge: string };
export type Audit = { excludedPrivateEntries: number; excludedUnsharedEntries: number; excludedInsights: number; entriesSent: number; insightsSent: number; usedInsightIds?: number[] };
export type Overview = { workspace: WorkspaceMeta; members: MemberInfo[]; insights: Insight[]; artifacts: Artifact[]; refDates: Record<string, string | null> };
export type MemberData = {
  member: { id: string; name: string; role_label: string | null }; sources: Source[]; entries: Entry[]; insights: Insight[]; artifacts: Artifact[];
};

export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}
export type UiError = { message: string; code?: string };
export const toUiError = (e: unknown): UiError => (e instanceof ApiError ? { message: e.message, code: e.code } : { message: String((e as Error)?.message ?? e) });

export async function api<T>(path: string, o: { method?: string; body?: unknown; form?: FormData; pin?: string | null } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (o.pin) headers['x-member-pin'] = o.pin;
  if (o.body) headers['content-type'] = 'application/json';
  let res: Response;
  try {
    res = await fetch('/api' + path, { method: o.method ?? 'GET', headers, body: o.form ?? (o.body ? JSON.stringify(o.body) : undefined) });
  } catch {
    throw new ApiError(0, 'Cannot reach the server. Is the backend running?');
  }
  const text = await res.text();
  let data: unknown = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* non-JSON error page */ }
  if (!res.ok) {
    const body = (data ?? {}) as { error?: string; code?: string };
    throw new ApiError(res.status, body.error ?? res.statusText, body.code);
  }
  return data as T;
}

// PINs live in sessionStorage so two browser tabs stay isolated from each other.
export const pins = {
  get: (id: string) => sessionStorage.getItem('yir.pin.' + id),
  set: (id: string, pin: string) => sessionStorage.setItem('yir.pin.' + id, pin),
  clear: (id: string) => sessionStorage.removeItem('yir.pin.' + id),
  demoHint: (id: string) => sessionStorage.getItem('yir.demo.' + id),
};

export const parse = <T,>(a: Artifact) => JSON.parse(a.payload) as T;

export type Ctx = {
  wsId: string; wsMode: 'personal' | 'team'; isTeam: boolean; memberId: string | null; pin: string | null;
  scopeBody: { scope: 'team' } | { scope: 'member'; memberId: string };
  insights: Insight[]; artifacts: Artifact[]; sources: Source[]; entries: Entry[]; members: MemberInfo[]; refDates: Record<string, string | null>;
  busy: string | null;
  run: (key: string, fn: () => Promise<unknown>, done?: string) => Promise<void>;
  reload: () => Promise<void>;
  onCite: (ref: string) => void;
};
