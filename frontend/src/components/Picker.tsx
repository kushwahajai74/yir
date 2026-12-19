import { useEffect, useState } from 'react';
import { api, pins, toUiError, type UiError, type WorkspaceMeta } from '../api';
import { Button, cx, ErrorBanner, Field, inputCls, Panel, StaticRef } from './ui';
import YearStrip from './YearStrip';

type Seed = { workspace: WorkspaceMeta; members: { id: string; pin: string }[] };

export default function Picker({ onOpen }: { onOpen: (id: string) => void }) {
  const [list, setList] = useState<WorkspaceMeta[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<UiError | null>(null);
  const [f, setF] = useState({ name: '', mode: 'personal' as 'personal' | 'team', member: '', role: '', pin: '' });

  useEffect(() => {
    api<WorkspaceMeta[]>('/workspaces').then(setList).catch((e) => setError(toUiError(e)));
  }, []);

  const act = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    try { await fn(); } catch (e) { setError(toUiError(e)); } finally { setBusy(null); }
  };

  const seed = (type: 'personal' | 'team') =>
    act(type, async () => {
      const s = await api<Seed>('/workspaces/seed', { method: 'POST', body: { type } });
      s.members.forEach((m) => sessionStorage.setItem('yir.demo.' + m.id, m.pin)); // shown only as a hint in the unlock dialog
      onOpen(s.workspace.id);
    });

  const create = (e: React.FormEvent) => {
    e.preventDefault();
    return act('create', async () => {
      const r = await api<{ workspace: WorkspaceMeta; memberId: string }>('/workspaces', {
        method: 'POST',
        body: { name: f.name, mode: f.mode, member: { name: f.member, roleLabel: f.role || undefined, accessPin: f.pin } },
      });
      pins.set(r.memberId, f.pin);
      onOpen(r.workspace.id);
    });
  };

  return (
    <div>
      <a href="#main" className="sr-only rounded-md bg-surface px-4 py-2 font-semibold focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-30">Skip to content</a>
      <main id="main" className="mx-auto max-w-5xl px-4 pb-20 pt-12 sm:pt-16">
        <div className="grid gap-12 lg:grid-cols-[1.05fr_1fr] lg:gap-16">
          <div>
            <h1 className="text-4xl font-semibold leading-[1.08] tracking-tight sm:text-5xl">What did your year actually say?</h1>
            <p className="read mt-5 text-pencil">
              Bring your journals, calendar and spreadsheets. You get conclusions that point back to your own words, a plain note wherever the evidence is thin, a realistic plan for next year, and a story you can share without exposing anything private.
            </p>
            <div className="mt-7 flex flex-wrap gap-3">
              <Button busy={busy === 'personal'} onClick={() => seed('personal')}>Load demo personal year</Button>
              <Button variant="secondary" busy={busy === 'team'} onClick={() => seed('team')}>Load demo team year (2 employees)</Button>
            </div>
            <p className="mt-3 max-w-md text-sm text-pencil">The demos come with journals, expenses, activity logs, calendars and a few private notes, so you can watch the privacy rules work.</p>
          </div>

          <figure aria-label="Example conclusions" className="space-y-6 lg:pt-2">
            <Sample strong title="You take on more than you hand off" refs={['S1-E1', 'S1-E10']} dates={['2026-01-05', '2026-03-15', '2026-07-20', '2026-11-18']}>
              In January you set out to ship the billing revamp <StaticRef code="S1-E1" />. By July you wrote that delegating "feels slower than just doing it" <StaticRef code="S1-E10" />, and in November you called the same habit over-owning.
            </Sample>
            <Sample title="Family may be getting less of your time" dates={['2026-05-12']}>
              A single note mentions a missed birthday call <StaticRef code="S1-E7" />.
              <span className="mt-2 block border-l-2 border-dashed border-pencil pl-3 text-sm text-pencil"><b className="text-ink">What's missing:</b> nothing else in the year mentions family, so this is a question to look into, not a finding.</span>
            </Sample>
            <figcaption className="text-xs text-pencil">Example conclusions. Yours are built from your own records.</figcaption>
          </figure>
        </div>

        {error && <div className="mt-10"><ErrorBanner error={error} onDismiss={() => setError(null)} /></div>}

        <section aria-labelledby="privacy" className="mt-16 border-t border-rule pt-8">
          <h2 id="privacy" className="text-xl font-semibold">What stays private</h2>
          <dl className="mt-4 grid gap-6 sm:grid-cols-3">
            <div><dt className="font-semibold">Private means private</dt><dd className="mt-1 text-pencil">Anything you mark private is never sent to the AI for the shareable story, never shown to your team, and never published.</dd></div>
            <div><dt className="font-semibold">Teams see only what you share</dt><dd className="mt-1 text-pencil">Each person unlocks their own space with a PIN. The team rollup uses only records their owner chose to share.</dd></div>
            <div><dt className="font-semibold">The public link is a filtered copy</dt><dd className="mt-1 text-pencil">A conclusion that leans on a private record is left out of the story, even if you marked that record private after the analysis.</dd></div>
          </dl>
        </section>

        <div className="mt-14 grid gap-10 md:grid-cols-2">
          <Panel>
            <form onSubmit={create} className="space-y-3">
              <h2 className="text-lg font-semibold">Start with your own records</h2>
              <Field label="Workspace name"><input required className={inputCls} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
              <div className="flex gap-5 text-sm">
                {(['personal', 'team'] as const).map((m) => (
                  <label key={m} className="flex items-center gap-2"><input type="radio" name="mode" checked={f.mode === m} onChange={() => setF({ ...f, mode: m })} />{m === 'personal' ? 'Just me' : 'A team of 2–3'}</label>
                ))}
              </div>
              <Field label="Your name"><input required className={inputCls} value={f.member} onChange={(e) => setF({ ...f, member: e.target.value })} /></Field>
              <Field label="Role (optional)"><input className={inputCls} value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })} /></Field>
              <Field label="Access PIN (4–12 characters)"><input required minLength={4} maxLength={12} type="password" autoComplete="off" className={inputCls} value={f.pin} onChange={(e) => setF({ ...f, pin: e.target.value })} /></Field>
              <Button type="submit" busy={busy === 'create'}>Create workspace</Button>
            </form>
          </Panel>

          <section aria-labelledby="existing">
            <h2 id="existing" className="text-lg font-semibold">Open a workspace</h2>
            {list && list.length > 0 ? (
              <ul className="mt-3 divide-y divide-rule border-y border-rule">
                {list.map((w) => (
                  <li key={w.id}>
                    <button type="button" onClick={() => onOpen(w.id)} className="flex min-h-12 w-full items-baseline justify-between gap-3 py-2 text-left hover:bg-ink/5">
                      <span className="font-semibold">{w.name}</span>
                      <span className="text-sm text-pencil">{w.mode === 'team' ? 'Team' : 'Personal'}, created {w.created_at.slice(0, 10)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-pencil">{list ? 'Nothing here yet. Load a demo or create a workspace to begin.' : 'Loading…'}</p>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}

function Sample({ title, dates, strong, children }: { title: string; dates: string[]; strong?: boolean; refs?: string[]; children: React.ReactNode }) {
  return (
    <article className={cx('border-l-4 pl-5', strong ? 'border-ink' : 'border-dashed border-pencil')}>
      <h3 className="text-lg font-semibold leading-snug">{title}</h3>
      <p className="read mt-1 text-base">{children}</p>
      <div className="mt-3"><YearStrip dates={dates} animate /></div>
    </article>
  );
}
