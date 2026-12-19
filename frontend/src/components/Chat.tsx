import { useState } from 'react';
import { Send } from 'lucide-react';
import { api, parse, type ChatOut, type Ctx, type Proposal } from '../api';
import { Button, cx, Cited, Flag, RefList } from './ui';

type Turn = { message: string; answer: string; citedRefs: string[]; honestyNote: string | null; proposals: Proposal[] };
const CHIPS = ['Which months drained me most, and why?', 'Where is the evidence thinnest?', 'What am I not noticing about my year?', "I disagree with the biggest blind spot. Can you reshape it?"];

export default function Chat({ c }: { c: Ctx }) {
  // history comes from stored chat turns; proposals are only offered for turns made in this visit
  const [turns, setTurns] = useState<Turn[]>(() =>
    c.artifacts.filter((a) => a.kind === 'chat_turn').map((a) => ({ ...parse<ChatOut & { message: string }>(a), proposals: [] })),
  );
  const [text, setText] = useState('');
  const [applied, setApplied] = useState<Set<string>>(new Set());

  const ask = (message: string) => {
    if (!message.trim()) return;
    void c.run('chat', async () => {
      const out = await api<ChatOut>(`/workspaces/${c.wsId}/chat`, { method: 'POST', body: { ...c.scopeBody, message }, pin: c.pin });
      setTurns((t) => [...t, { message, answer: out.answer, citedRefs: out.citedRefs, honestyNote: out.honestyNote, proposals: out.proposedInsightUpdates }]);
      setText('');
    }, 'Answer ready');
  };

  const apply = (key: string, p: Proposal) =>
    c.run('apply', async () => {
      const body = { category: p.category, title: p.title, summary: p.summary, confidence: p.confidence, thinEvidenceNote: p.thinEvidenceNote, evidenceRefs: p.evidenceRefs };
      if (p.action === 'update' && p.targetInsightId != null) await api(`/workspaces/${c.wsId}/insights/${p.targetInsightId}`, { method: 'PATCH', body, pin: c.pin });
      else await api(`/workspaces/${c.wsId}/insights`, { method: 'POST', body: { ...c.scopeBody, ...body }, pin: c.pin });
      setApplied((s) => new Set(s).add(key));
      await c.reload();
    }, 'Conclusion applied');

  return (
    <div className="grid gap-10 lg:grid-cols-[18rem_1fr] lg:gap-14">
      <aside aria-labelledby="now-h">
        <h2 id="now-h" className="text-lg font-semibold">Where things stand</h2>
        {!c.insights.length ? (
          <p className="mt-2 text-sm text-pencil">No conclusions yet. Analyze the year first, or just ask a question.</p>
        ) : (
          <ul className="mt-2 divide-y divide-rule border-y border-rule">
            {c.insights.map((i) => (
              <li key={i.id} className={cx('border-l-4 py-2.5 pl-3', i.confidence === 'thin' ? 'border-dashed border-pencil' : 'border-ink')}>
                <p className="font-semibold leading-snug">{i.title}</p>
                {(i.confidence === 'thin' || i.user_reshaped) ? <p className="mt-1 flex flex-wrap gap-3">{i.confidence === 'thin' && <Flag kind="thin" />}{i.user_reshaped ? <Flag kind="reshaped" /> : null}</p> : null}
              </li>
            ))}
          </ul>
        )}
      </aside>

      <section aria-labelledby="ask-h" className="min-w-0">
        <h2 id="ask-h" className="text-2xl font-semibold tracking-tight">Ask or push back</h2>
        <p className="mt-1 text-pencil">Ask anything about your year. If you disagree with a conclusion, say so and you can apply the reshaped version in one click.</p>
        <div className="mt-4 flex flex-wrap gap-2">
          {CHIPS.map((q) => <button key={q} type="button" disabled={!!c.busy} onClick={() => ask(q)} className="min-h-9 rounded-md border border-ink/30 px-3 text-left text-sm hover:bg-ink/5 disabled:opacity-50">{q}</button>)}
        </div>

        <div className="mt-8 space-y-9" aria-live="polite">
          {turns.map((t, ti) => (
            <article key={ti}>
              <h3 className="font-semibold">{t.message}</h3>
              <p className="read mt-1 whitespace-pre-line"><Cited text={t.answer} onCite={c.onCite} /></p>
              {t.honestyNote && <p className="mt-2 max-w-[64ch] border-l-2 border-dashed border-pencil pl-3 text-sm text-pencil"><b className="text-ink">Worth knowing:</b> {t.honestyNote}</p>}
              {t.citedRefs.length > 0 && <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-pencil">Cited <RefList refs={t.citedRefs} onCite={c.onCite} /></div>}
              {t.proposals.map((p, pi) => {
                const key = `${ti}-${pi}`;
                return (
                  <div key={key} className="mt-4 max-w-[64ch] rounded-lg border-l-4 border-action bg-surface p-4">
                    <p className="text-sm font-semibold text-action">{p.action === 'update' ? 'Suggested change to a conclusion' : 'Suggested new conclusion'}</p>
                    <p className="mt-0.5 font-semibold">{p.title}</p>
                    <p className="read mt-1 text-base"><Cited text={p.summary} onCite={c.onCite} /></p>
                    {p.confidence === 'thin' && p.thinEvidenceNote && <p className="mt-1 text-sm text-pencil"><b className="text-ink">What's missing:</b> {p.thinEvidenceNote}</p>}
                    <Button className="mt-3" disabled={applied.has(key)} busy={c.busy === 'apply'} onClick={() => apply(key, p)}>{applied.has(key) ? 'Applied' : 'Apply this conclusion'}</Button>
                  </div>
                );
              })}
            </article>
          ))}
          {c.busy === 'chat' && <p className="text-pencil" role="status">Reading back through your records…</p>}
        </div>

        <form onSubmit={(e) => { e.preventDefault(); ask(text); }} className="mt-8 flex gap-2">
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Ask about your year, or push back on a conclusion" className="min-h-10 min-w-0 flex-1 rounded-md border border-ink/30 bg-surface px-3 text-sm placeholder:text-pencil/70" aria-label="Your question" />
          <Button type="submit" disabled={!text.trim() || !!c.busy}><Send className="size-4" aria-hidden />Ask</Button>
        </form>
      </section>
    </div>
  );
}
