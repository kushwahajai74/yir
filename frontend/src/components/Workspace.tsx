import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, Lock, Plus, Users } from 'lucide-react';
import { api, pins, toUiError, ApiError, type Ctx, type MemberData, type Overview, type UiError } from '../api';
import CitationModal from './CitationModal';
import Chat from './Chat';
import Insights from './Insights';
import PlanStory from './PlanStory';
import Sources from './Sources';
import { Button, cx, ErrorBanner, Field, inputCls, Modal } from './ui';

type View = { kind: 'team' } | { kind: 'member'; id: string };
const STEPS = ['Sources & privacy', 'Insights', 'Ask & challenge', 'Plan & story'];

export default function Workspace({ wsId, onExit }: { wsId: string; onExit: () => void }) {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [mem, setMem] = useState<MemberData | null>(null);
  const [view, setViewState] = useState<View | null>(() => JSON.parse(sessionStorage.getItem('yir.view.' + wsId) ?? 'null'));
  const [step, setStepState] = useState(() => Number(sessionStorage.getItem('yir.step') ?? 0));
  const [pv, setPv] = useState(0); // bumps when a PIN is stored or cleared
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ err: UiError; again?: { key: string; fn: () => Promise<unknown>; done?: string } } | null>(null);
  const [status, setStatus] = useState(''); // announced to screen readers when an action finishes
  const [cite, setCite] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const setView = (v: View) => { sessionStorage.setItem('yir.view.' + wsId, JSON.stringify(v)); setViewState(v); setMem(null); };
  const setStep = (n: number) => { sessionStorage.setItem('yir.step', String(n)); setStepState(n); };

  const onTabKey = (e: React.KeyboardEvent) => {
    const next = { ArrowRight: (step + 1) % STEPS.length, ArrowLeft: (step + STEPS.length - 1) % STEPS.length, Home: 0, End: STEPS.length - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    setStep(next);
    document.getElementById(`tab-${next}`)?.focus();
  };

  const memberId = view?.kind === 'member' ? view.id : null;
  const pin = memberId ? pins.get(memberId) : null;

  const exit = useRef(onExit); // latest onExit without making effects depend on it
  useEffect(() => { exit.current = onExit; });

  const reload = useCallback(async () => {
    const memberPin = view?.kind === 'member' ? pins.get(view.id) : null;
    // the overview and the member's own data are independent, so fetch them together
    const [ov, md] = await Promise.all([
      api<Overview>(`/workspaces/${wsId}`),
      view?.kind === 'member' && memberPin
        ? api<MemberData>(`/workspaces/${wsId}/members/${view.id}`, { pin: memberPin }).catch((e: unknown) => {
            if (e instanceof ApiError && e.status === 403) { pins.clear(view.id); setPv((n) => n + 1); return null; }
            throw e;
          })
        : null,
    ]);
    setOverview(ov);
    if (!view) setViewState(ov.workspace.mode === 'team' ? { kind: 'team' } : { kind: 'member', id: ov.members[0].id });
    else if (md) setMem(md);
  }, [wsId, view]);

  useEffect(() => {
    // fetch on mount and whenever the view or a PIN changes; state is set only after the request resolves
    // eslint-disable-next-line react-hooks/set-state-in-effect
    reload().catch((e) => {
      if (e instanceof ApiError && e.status === 404) exit.current(); // workspace no longer exists (e.g. database was reset)
      else setError({ err: toUiError(e) });
    });
  }, [reload, pv]);

  useEffect(() => { document.title = overview ? `${overview.workspace.name} · Year-in-Review Analyst` : 'Year-in-Review Analyst'; }, [overview]);

  const run = useCallback(async (key: string, fn: () => Promise<unknown>, done?: string) => {
    setBusy(key);
    setError(null);
    setStatus('');
    try { await fn(); if (done) setStatus(done); } catch (e) { setError({ err: toUiError(e), again: { key, fn, done } }); } finally { setBusy(null); }
  }, []);

  if (!overview || !view) {
    return (
      <main className="mx-auto max-w-xl space-y-3 p-10">
        {error ? <><ErrorBanner error={error.err} onDismiss={() => setError(null)} /><Button variant="secondary" onClick={onExit}>Back to workspaces</Button></> : <p role="status" className="text-pencil">Loading workspace…</p>}
      </main>
    );
  }

  const ws = overview.workspace;
  const isTeam = view.kind === 'team';
  const needsUnlock = view.kind === 'member' && !pin;
  const ready = isTeam || (!!mem && mem.member.id === memberId);
  const scopeKey = isTeam ? 'team' : memberId!;

  const ctx: Ctx = {
    wsId, wsMode: ws.mode, isTeam, memberId, pin,
    scopeBody: isTeam ? { scope: 'team' } : { scope: 'member', memberId: memberId! },
    insights: isTeam ? overview.insights : mem?.insights ?? [],
    artifacts: isTeam ? overview.artifacts : mem?.artifacts ?? [],
    sources: isTeam ? [] : mem?.sources ?? [],
    entries: isTeam ? [] : mem?.entries ?? [],
    members: overview.members,
    refDates: isTeam ? overview.refDates : Object.fromEntries((mem?.entries ?? []).map((e) => [e.ref_code, e.entry_date])),
    busy, run, reload, onCite: setCite,
  };

  return (
    <div className="min-h-screen">
      <a href="#main" className="sr-only rounded-md bg-surface px-4 py-2 font-semibold focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-30">Skip to content</a>
      <p className="sr-only" role="status">{busy ? 'Working…' : status}</p>

      <header className="mx-auto max-w-5xl px-4 pt-4">
        <button type="button" onClick={onExit} className="-ml-1 flex min-h-8 items-center gap-1 rounded px-1 text-sm text-pencil hover:text-ink"><ArrowLeft className="size-4" />All workspaces</button>
        <div className="mt-2 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">{ws.name}</h1>
            <p className="text-sm text-pencil">{ws.mode === 'team' ? 'Team workspace' : 'Personal workspace'}</p>
          </div>
          <nav className="flex flex-wrap items-center gap-2" aria-label="Whose records">
            <div className="inline-flex rounded-md border border-ink/30 bg-surface p-0.5">
              {overview.members.map((m) => {
                const active = view.kind === 'member' && view.id === m.id;
                return (
                  <button key={m.id} type="button" onClick={() => setView({ kind: 'member', id: m.id })} aria-current={active ? 'true' : undefined} className={cx('flex min-h-9 items-center gap-1.5 rounded-[5px] px-3 text-sm font-semibold', active ? 'bg-ink text-white' : 'hover:bg-ink/5')}>
                    {!pins.get(m.id) && <Lock className="size-3.5" aria-label="locked" />}{m.name}
                  </button>
                );
              })}
              {ws.mode === 'team' && (
                <button type="button" onClick={() => setView({ kind: 'team' })} aria-current={isTeam ? 'true' : undefined} className={cx('flex min-h-9 items-center gap-1.5 rounded-[5px] px-3 text-sm font-semibold', isTeam ? 'bg-ink text-white' : 'hover:bg-ink/5')}>
                  <Users className="size-3.5" aria-hidden />Team rollup
                </button>
              )}
            </div>
            {ws.mode === 'team' && overview.members.length < 3 && (
              <button type="button" onClick={() => setAdding(true)} className="flex min-h-9 items-center gap-1 rounded px-2 text-sm text-pencil hover:text-ink"><Plus className="size-4" />Add employee</button>
            )}
          </nav>
        </div>
      </header>

      <main id="main" tabIndex={-1} className="mx-auto max-w-5xl space-y-5 px-4 pb-16 pt-5 outline-none">
        {isTeam && <p className="border-l-4 border-ink bg-surface p-3 text-sm">The team rollup uses only records their owners marked <b>not private</b> and <b>shared with the team</b>. Nobody's raw files appear here.</p>}

        <div role="tablist" aria-label="Steps" className="flex flex-wrap gap-x-6 border-b border-rule" onKeyDown={onTabKey}>
          {STEPS.map((s, i) => (
            <button key={s} id={`tab-${i}`} role="tab" aria-selected={step === i} aria-controls="panel" tabIndex={step === i ? 0 : -1} type="button" onClick={() => setStep(i)} className={cx('-mb-px min-h-11 whitespace-nowrap border-b-2 text-[0.95rem] font-semibold', step === i ? 'border-action text-action' : 'border-transparent text-pencil hover:text-ink')}>{s}</button>
          ))}
        </div>

        {error && <ErrorBanner error={error.err} onRetry={error.again ? () => void run(error.again!.key, error.again!.fn, error.again!.done) : undefined} onDismiss={() => setError(null)} />}

        <div id="panel" role="tabpanel" aria-labelledby={`tab-${step}`}>
          {needsUnlock ? (
            <UnlockModal
              wsId={wsId} id={view.kind === 'member' ? view.id : ''} name={overview.members.find((m) => m.id === memberId)?.name ?? ''}
              onDone={() => setPv((n) => n + 1)}
              onCancel={() => (ws.mode === 'team' ? setView({ kind: 'team' }) : onExit())}
            />
          ) : !ready ? (
            <p className="py-10 text-center text-pencil" role="status">Loading…</p>
          ) : (
            <div key={scopeKey + step}>
              {step === 0 && <Sources c={ctx} />}
              {step === 1 && <Insights c={ctx} />}
              {step === 2 && <Chat c={ctx} />}
              {step === 3 && <PlanStory c={ctx} />}
            </div>
          )}
        </div>
      </main>

      {cite && <CitationModal wsId={wsId} refCode={cite} pin={pin} onClose={() => setCite(null)} />}
      {adding && <AddMember wsId={wsId} onClose={() => setAdding(false)} onAdded={() => { setAdding(false); void reload(); }} />}
    </div>
  );
}

function UnlockModal({ wsId, id, name, onDone, onCancel }: { wsId: string; id: string; name: string; onDone: () => void; onCancel: () => void }) {
  const [pin, setPin] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const hint = pins.demoHint(id);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api(`/workspaces/${wsId}/members/${id}`, { pin });
      pins.set(id, pin);
      onDone();
    } catch (x) {
      setErr(x instanceof ApiError && x.status === 403 ? 'That PIN is not correct.' : toUiError(x).message);
    }
  };
  return (
    <Modal title={`Unlock ${name}'s space`} onClose={onCancel}>
      <form onSubmit={submit} className="space-y-3">
        <p className="text-sm text-pencil">Each person's records are private to them. Enter {name}'s PIN to continue.</p>
        {hint && <p className="rounded-md bg-ground p-2 text-sm">Demo PIN: <b className="font-mono">{hint}</b></p>}
        <Field label="Access PIN"><input autoFocus type="password" autoComplete="off" aria-describedby={err ? 'pin-err' : undefined} className={inputCls} value={pin} onChange={(e) => setPin(e.target.value)} /></Field>
        {err && <p id="pin-err" role="alert" className="text-sm font-semibold text-alert">{err}</p>}
        <div className="flex gap-2"><Button type="submit">Unlock</Button><Button type="button" variant="secondary" onClick={onCancel}>Cancel</Button></div>
      </form>
    </Modal>
  );
}

function AddMember({ wsId, onClose, onAdded }: { wsId: string; onClose: () => void; onAdded: () => void }) {
  const [f, setF] = useState({ name: '', role: '', pin: '' });
  const [err, setErr] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api(`/workspaces/${wsId}/members`, { method: 'POST', body: { name: f.name, roleLabel: f.role || undefined, accessPin: f.pin } });
      onAdded();
    } catch (x) { setErr(toUiError(x).message); }
  };
  return (
    <Modal title="Add an employee" onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <Field label="Name"><input required autoComplete="name" className={inputCls} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Role (optional)"><input className={inputCls} value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })} /></Field>
        <Field label="Access PIN (4–12 characters)"><input required minLength={4} maxLength={12} type="password" autoComplete="off" className={inputCls} value={f.pin} onChange={(e) => setF({ ...f, pin: e.target.value })} /></Field>
        {err && <p role="alert" className="text-sm font-semibold text-alert">{err}</p>}
        <Button type="submit">Add employee</Button>
      </form>
    </Modal>
  );
}
