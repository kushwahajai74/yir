import { useState } from 'react';
import { Lock, Pencil, Sparkles } from 'lucide-react';
import { api, type Cat, type Ctx, type Insight } from '../api';
import { Button, cx, Cited, Field, Flag, inputCls, Ref } from './ui';
import YearStrip from './YearStrip';

const CATS: [Cat, string, string][] = [
  ['pattern', 'Patterns', 'Things that keep happening'],
  ['turning_point', 'Turning points', 'Moments the year changed direction'],
  ['blind_spot', 'Blind spots', 'What the records show but you may not have noticed'],
];

export default function Insights({ c }: { c: Ctx }) {
  const [overwrite, setOverwrite] = useState(false);
  const analyze = () =>
    c.run('analyze', async () => {
      await api(`/workspaces/${c.wsId}/analyze`, { method: 'POST', body: { ...c.scopeBody, overwriteReshaped: overwrite }, pin: c.pin });
      await c.reload();
    });
  const hasReshaped = c.insights.some((i) => i.user_reshaped);

  return (
    <div className="max-w-3xl space-y-10">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-xl">
          <h2 className="text-2xl font-semibold tracking-tight">{c.isTeam ? 'What the team records say' : 'What your records say'}</h2>
          <p className="mt-1 text-pencil">Each conclusion cites the records it rests on and shows where in the year they fall. A dashed line means the evidence is thin.</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {hasReshaped && <label className="flex items-center gap-2 text-sm text-pencil"><input type="checkbox" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} />Also replace conclusions I reshaped</label>}
          <Button busy={c.busy === 'analyze'} onClick={analyze}><Sparkles className="size-4" aria-hidden />{c.insights.length ? 'Analyze again' : 'Analyze year'}</Button>
        </div>
      </div>
      {c.busy === 'analyze' && <p className="text-pencil" role="status">Reading the whole year. This can take up to a minute.</p>}
      {!c.insights.length && c.busy !== 'analyze' && <p className="text-pencil">Nothing yet. Add sources, then choose Analyze year.</p>}

      {CATS.map(([cat, label, hint]) => {
        const items = c.insights.filter((i) => i.category === cat);
        return items.length ? (
          <section key={cat} aria-labelledby={`cat-${cat}`}>
            <h3 id={`cat-${cat}`} className="text-lg font-semibold">{label}</h3>
            <p className="mb-5 text-sm text-pencil">{hint}</p>
            <div className="space-y-8">{items.map((i) => <InsightEntry key={i.id} i={i} c={c} />)}</div>
          </section>
        ) : null;
      })}
    </div>
  );
}

function InsightEntry({ i, c }: { i: Insight; c: Ctx }) {
  const [edit, setEdit] = useState(false);
  const [f, setF] = useState({ title: i.title, summary: i.summary, category: i.category, confidence: i.confidence, note: i.thin_evidence_note ?? '' });
  const patch = (body: object) => c.run('insight', async () => { await api(`/workspaces/${c.wsId}/insights/${i.id}`, { method: 'PATCH', body, pin: c.pin }); await c.reload(); });
  const thin = i.confidence === 'thin';

  if (edit) {
    return (
      <form className="space-y-3 rounded-lg bg-surface p-5" onSubmit={(e) => e.preventDefault()}>
        <h4 className="font-semibold">Edit this conclusion</h4>
        <Field label="Title"><input className={inputCls} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
        <Field label="Summary"><textarea rows={4} className={inputCls} value={f.summary} onChange={(e) => setF({ ...f, summary: e.target.value })} /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Kind"><select className={inputCls} value={f.category} onChange={(e) => setF({ ...f, category: e.target.value as Cat })}>{CATS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
          <Field label="How strong is the evidence?"><select className={inputCls} value={f.confidence} onChange={(e) => setF({ ...f, confidence: e.target.value as 'strong' | 'thin' })}><option value="strong">Strong</option><option value="thin">Thin</option></select></Field>
        </div>
        {f.confidence === 'thin' && <Field label="What evidence is missing?"><input className={inputCls} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>}
        <div className="flex gap-2">
          <Button type="button" busy={c.busy === 'insight'} onClick={async () => { await patch({ title: f.title, summary: f.summary, category: f.category, confidence: f.confidence, thinEvidenceNote: f.confidence === 'thin' ? f.note || undefined : undefined }); setEdit(false); }}>Save as my conclusion</Button>
          <Button type="button" variant="secondary" onClick={() => setEdit(false)}>Cancel</Button>
        </div>
      </form>
    );
  }

  return (
    <article className={cx('border-l-4 pl-4 sm:pl-5', thin ? 'border-dashed border-pencil' : 'border-ink')}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h4 className="text-lg font-semibold leading-snug">{i.title}</h4>
        <div className="flex flex-wrap items-center gap-3">
          {thin && <Flag kind="thin" />}
          {i.user_reshaped ? <Flag kind="reshaped" /> : null}
          {i.is_private ? <Flag kind="private" /> : null}
        </div>
      </div>
      <p className="read mt-1"><Cited text={i.summary} onCite={c.onCite} /></p>
      {thin && i.thin_evidence_note && <p className="mt-2 max-w-[64ch] border-l-2 border-dashed border-pencil pl-3 text-sm text-pencil"><b className="text-ink">What's missing:</b> {i.thin_evidence_note}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2">
        <YearStrip dates={i.evidence_refs.map((r) => c.refDates[r] ?? null)} />
        <span className="flex flex-wrap items-center gap-1.5">{i.evidence_refs.map((r) => <Ref key={r} code={r} onCite={c.onCite} />)}</span>
        <span className="ml-auto flex gap-1">
          <Button variant="ghost" className="min-h-9 px-2" onClick={() => setEdit(true)}><Pencil className="size-3.5" aria-hidden />Edit or reshape</Button>
          <Button variant="ghost" className="min-h-9 px-2" aria-pressed={!!i.is_private} onClick={() => patch({ isPrivate: !i.is_private })}><Lock className="size-3.5" aria-hidden />{i.is_private ? 'Make shareable' : 'Mark private'}</Button>
        </span>
      </div>
    </article>
  );
}
