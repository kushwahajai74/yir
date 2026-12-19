import { useState } from 'react';
import { Check, Copy, ExternalLink, ShieldCheck } from 'lucide-react';
import { api, parse, type Audit, type Ctx, type Plan, type Story } from '../api';
import { Button, Panel } from './ui';

type StoredStory = { title: string; story: Story; audit: Audit; generatedAt: string };

export default function PlanStory({ c }: { c: Ctx }) {
  const planA = c.artifacts.find((a) => a.kind === 'year_plan');
  const storyA = c.artifacts.find((a) => a.kind === 'share_story');
  const plan = planA ? parse<Plan>(planA) : null;
  const stored = storyA ? parse<StoredStory>(storyA) : null;
  const [copied, setCopied] = useState(false);

  const post = (key: string, path: string) => c.run(key, async () => { await api(`/workspaces/${c.wsId}/${path}`, { method: 'POST', body: c.scopeBody, pin: c.pin }); await c.reload(); });
  const link = storyA?.share_token ? `${location.origin}/share/${storyA.share_token}` : null;
  const reshaped = c.insights.filter((i) => i.user_reshaped).length;

  return (
    <div className="grid gap-12 lg:grid-cols-2 lg:gap-16">
      <section aria-labelledby="plan-h" className="min-w-0">
        <h2 id="plan-h" className="text-2xl font-semibold tracking-tight">Plan for next year</h2>
        <p className="mt-1 text-pencil">Built from your current conclusions{reshaped ? `, including the ${reshaped} you reshaped` : ''}.</p>
        <div className="mt-4">
          <Button busy={c.busy === 'plan'} disabled={!c.insights.length} onClick={() => post('plan', 'plan')}>{plan ? 'Regenerate plan' : 'Generate plan'}</Button>
          {!c.insights.length && <p className="mt-2 text-sm text-pencil">Analyze the year first, so there is something to plan from.</p>}
          {c.busy === 'plan' && <p className="mt-2 text-pencil" role="status">Drafting the plan. This can take up to a minute.</p>}
        </div>

        {plan && (
          <div className="mt-8">
            <h3 className="text-xl font-semibold leading-snug">{plan.theme}</h3>
            <p className="read mt-2">{plan.executiveSummary}</p>
            <div className="mt-8 space-y-10">
              {plan.focusAreas.map((f) => (
                <article key={f.title}>
                  <h4 className="text-lg font-semibold leading-snug">{f.title}</h4>
                  <p className="read mt-1 text-base">{f.whyItMatters}</p>
                  {f.linkedInsightTitles.length > 0 && <p className="mt-1 text-sm text-pencil">Comes from: {f.linkedInsightTitles.join('; ')}</p>}
                  <ul className="mt-3 list-disc space-y-1 pl-5">{f.realisticHabits.map((h) => <li key={h}>{h}</li>)}</ul>
                  <ol className="mt-4 grid gap-x-4 gap-y-3 sm:grid-cols-4" aria-label="Milestones by quarter">
                    {f.quarterlyMilestones.map((m) => (
                      <li key={m.quarter} className="border-t-2 border-ink pt-1.5"><span className="block text-sm font-semibold">{m.quarter}</span><span className="text-sm text-pencil">{m.milestone}</span></li>
                    ))}
                  </ol>
                  <p className="mt-4 max-w-[64ch] border-l-2 border-dashed border-pencil pl-3 text-sm"><b>Guardrail:</b> {f.blindSpotGuardrail}</p>
                </article>
              ))}
            </div>
          </div>
        )}
      </section>

      <section aria-labelledby="story-h" className="min-w-0">
        <h2 id="story-h" className="text-2xl font-semibold tracking-tight">A story you can share</h2>
        <p className="mt-1 text-pencil">Only records and conclusions you have not marked private are sent to the AI. A conclusion that cites a private record is left out too.</p>
        <div className="mt-4">
          <Button busy={c.busy === 'story'} onClick={() => post('story', 'story')}>{stored ? 'Regenerate story' : 'Generate story'}</Button>
          {c.busy === 'story' && <p className="mt-2 text-pencil" role="status">Writing the story…</p>}
        </div>

        {stored && (
          <div className="mt-6 space-y-5">
            <div className="flex gap-3 rounded-lg bg-surface p-4 text-sm">
              <ShieldCheck className="mt-0.5 size-5 shrink-0 text-action" aria-hidden />
              <div>
                <p className="font-semibold">Excluded {stored.audit.excludedPrivateEntries} private entries and {stored.audit.excludedInsights} private or tainted insights{stored.audit.excludedUnsharedEntries > 0 ? `, plus ${stored.audit.excludedUnsharedEntries} entries not shared with the team` : ''}.</p>
                <p className="text-pencil">Sent to the AI: {stored.audit.entriesSent} entries and {stored.audit.insightsSent} insights.</p>
              </div>
            </div>

            {link && (
              <div className="flex flex-wrap items-center gap-2">
                <input readOnly value={link} aria-label="Public share link" onFocus={(e) => e.currentTarget.select()} className="min-h-10 min-w-0 flex-1 rounded-md border border-ink/30 bg-surface px-3 font-mono text-xs" />
                <Button variant="secondary" onClick={() => { void navigator.clipboard?.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>{copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}{copied ? 'Copied' : 'Copy link'}</Button>
                <a href={link} target="_blank" rel="noreferrer" className="inline-flex min-h-10 items-center gap-2 rounded-md border border-ink/30 px-4 text-sm font-semibold hover:bg-ink/5"><ExternalLink className="size-4" aria-hidden />Open public page</a>
              </div>
            )}

            <Panel className="p-6 sm:p-8">
              <p className="text-sm text-pencil">Preview of the public page</p>
              <h3 className="mt-2 text-2xl font-semibold leading-tight">{stored.story.headline}</h3>
              <p className="read mt-2 text-pencil">{stored.story.subtitle}</p>
              <div className="mt-5 space-y-5">
                {stored.story.sections.map((s) => <div key={s.heading}><h4 className="font-semibold">{s.heading}</h4><p className="read mt-1 whitespace-pre-line text-base">{s.narrative}</p></div>)}
              </div>
              {stored.story.keyHighlights.length > 0 && <ul className="mt-5 list-disc space-y-0.5 pl-5">{stored.story.keyHighlights.map((h) => <li key={h}>{h}</li>)}</ul>}
              <p className="read mt-5 border-l-4 border-ink pl-4 text-base"><b className="font-sans">Next year:</b> {stored.story.yearAheadPledge}</p>
            </Panel>
          </div>
        )}
      </section>
    </div>
  );
}
