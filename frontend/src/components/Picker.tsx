import { useEffect, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { api, pins, toUiError, type UiError, type WorkspaceMeta } from '../api';
import { Button, ErrorBanner, Field, inputCls, Panel } from './ui';

type Seed = { workspace: WorkspaceMeta; members: { id: string; pin: string }[] };

export default function Picker({ onOpen, onHome }: { onOpen: (id: string) => void; onHome: () => void }) {
  const [list, setList] = useState<WorkspaceMeta[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<UiError | null>(null);
  const [f, setF] = useState({ name: '', mode: 'personal' as 'personal' | 'team', member: '', role: '', pin: '' });

  useEffect(() => {
    document.title = 'Choose a workspace · Year-in-Review Analyst';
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
      <main id="main" className="mx-auto max-w-5xl px-4 pb-20 pt-6">
        <button type="button" onClick={onHome} className="-ml-1 flex min-h-8 items-center gap-1 rounded px-1 text-sm text-pencil hover:text-ink"><ArrowLeft className="size-4" aria-hidden />Home</button>
        <h1 className="mt-4 text-3xl font-semibold tracking-tight">Choose a workspace</h1>
        <p className="mt-1 max-w-xl text-pencil">Try a demo year, open one you already have, or start with your own records.</p>

        {error && <div className="mt-6"><ErrorBanner error={error} onDismiss={() => setError(null)} /></div>}

        <div className="mt-8 grid gap-10 md:grid-cols-2">
          <div className="space-y-8">
            <section aria-labelledby="demo-h">
              <h2 id="demo-h" className="text-lg font-semibold">Try a demo year</h2>
              <p className="mt-1 text-pencil">Journals, expenses, activity logs, calendars and a few private notes, so you can watch the privacy rules work.</p>
              <div className="mt-3 flex flex-wrap gap-3">
                <Button busy={busy === 'personal'} onClick={() => seed('personal')}>Load demo personal year</Button>
                <Button variant="secondary" busy={busy === 'team'} onClick={() => seed('team')}>Load demo team year (2 employees)</Button>
              </div>
            </section>

            <Panel>
              <form onSubmit={create} className="space-y-3">
                <h2 className="text-lg font-semibold">Start with your own records</h2>
                <Field label="Workspace name"><input required className={inputCls} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
                <div className="flex gap-5 text-sm">
                  {(['personal', 'team'] as const).map((m) => (
                    <label key={m} className="flex items-center gap-2"><input type="radio" name="mode" checked={f.mode === m} onChange={() => setF({ ...f, mode: m })} />{m === 'personal' ? 'Just me' : 'A team of 2–3'}</label>
                  ))}
                </div>
                <Field label="Your name"><input required autoComplete="name" className={inputCls} value={f.member} onChange={(e) => setF({ ...f, member: e.target.value })} /></Field>
                <Field label="Role (optional)"><input className={inputCls} value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })} /></Field>
                <Field label="Access PIN (4–12 characters)"><input required minLength={4} maxLength={12} type="password" autoComplete="off" className={inputCls} value={f.pin} onChange={(e) => setF({ ...f, pin: e.target.value })} /></Field>
                <Button type="submit" busy={busy === 'create'}>Create workspace</Button>
              </form>
            </Panel>
          </div>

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
