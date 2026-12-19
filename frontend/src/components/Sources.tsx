import { useState } from 'react';
import { ChevronDown, ChevronRight, Lock, Unlock, Users } from 'lucide-react';
import { api, type Ctx, type Entry, type Source } from '../api';
import { Button, cx, Field, inputCls, Panel, Ref } from './ui';

export default function Sources({ c }: { c: Ctx }) {
  return c.isTeam ? <TeamSources c={c} /> : (
    <div className="space-y-8">
      <AddSource c={c} />
      <SourceList c={c} />
    </div>
  );
}

function TeamSources({ c }: { c: Ctx }) {
  return (
    <section className="max-w-2xl">
      <h2 className="text-xl font-semibold">What each employee has shared</h2>
      <p className="mt-1 text-pencil">Only sources an employee marks shared (and not private) feed the team rollup. To add or change sources, open that employee's tab and unlock it with their PIN.</p>
      <table className="mt-4 w-full text-left">
        <caption className="sr-only">Sources per employee and how many are shared with the team</caption>
        <thead><tr className="border-b border-ink text-sm"><th scope="col" className="py-2 font-semibold">Employee</th><th scope="col" className="font-semibold">Sources</th><th scope="col" className="font-semibold">Shared with team</th></tr></thead>
        <tbody>
          {c.members.map((m) => (
            <tr key={m.id} className="border-b border-rule">
              <th scope="row" className="py-2.5 font-normal">{m.name}{m.role_label && <span className="text-pencil">, {m.role_label}</span>}</th>
              <td className="tabular-nums">{m.total_sources}</td>
              <td className="tabular-nums">{m.team_shared_sources}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function AddSource({ c }: { c: Ctx }) {
  const [mode, setMode] = useState<'file' | 'paste'>('file');
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [type, setType] = useState('journal');
  const [text, setText] = useState('');
  const [priv, setPriv] = useState(false);
  const [share, setShare] = useState(true);
  const team = c.wsMode === 'team';

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    void c.run('add-source', async () => {
      const path = `/workspaces/${c.wsId}/members/${c.memberId}/sources`;
      const flags = { isPrivate: priv, shareWithTeam: share && !priv };
      if (mode === 'file') {
        if (!file) throw new Error('Choose a .txt, .md, .csv or .ics file first.');
        const form = new FormData();
        form.set('file', file);
        if (title) form.set('title', title);
        form.set('isPrivate', String(flags.isPrivate));
        form.set('shareWithTeam', String(flags.shareWithTeam));
        await api(path, { method: 'POST', form, pin: c.pin });
      } else {
        await api(path, { method: 'POST', body: { title: title || undefined, sourceType: type, rawText: text, ...flags }, pin: c.pin });
      }
      setFile(null); setTitle(''); setText('');
      await c.reload();
    }, 'Source added');
  };

  return (
    <Panel className="max-w-2xl">
      <form onSubmit={submit} className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">Add a source</h2>
          <div className="flex rounded-md border border-ink/30 p-0.5 text-sm" role="group" aria-label="How to add">
            {(['file', 'paste'] as const).map((m) => (
              <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)} className={cx('min-h-8 rounded-[5px] px-3 font-semibold', mode === m ? 'bg-ink text-white' : 'hover:bg-ink/5')}>{m === 'file' ? 'Upload file' : 'Paste text'}</button>
            ))}
          </div>
        </div>
        {mode === 'file' ? (
          <Field label="File (.txt, .md, .csv or .ics, up to 5 MB)"><input type="file" accept=".txt,.md,.csv,.ics" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className={inputCls} /></Field>
        ) : (
          <>
            <Field label="What is it?">
              <select className={inputCls} value={type} onChange={(e) => setType(e.target.value)}>
                <option value="journal">Journal or notes</option><option value="retro">Retro or project log</option>
                <option value="csv">Expenses or activity (CSV)</option><option value="calendar">Calendar (ICS)</option>
              </select>
            </Field>
            <Field label="Text"><textarea required rows={6} className={inputCls} value={text} onChange={(e) => setText(e.target.value)} placeholder="Separate entries with a blank line, or use dated headings like ## 2026-03-04." /></Field>
          </>
        )}
        <Field label="Title (optional)"><input className={inputCls} value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
        <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
          <label className="flex items-center gap-2"><input type="checkbox" checked={priv} onChange={(e) => setPriv(e.target.checked)} />Private: never shared or published</label>
          {team && <label className={cx('flex items-center gap-2', priv && 'opacity-50')}><input type="checkbox" disabled={priv} checked={share && !priv} onChange={(e) => setShare(e.target.checked)} />Share with the team rollup</label>}
        </div>
        <Button type="submit" busy={c.busy === 'add-source'}>Add source</Button>
      </form>
    </Panel>
  );
}

function Toggle({ on, label, icon, onClick, disabled }: { on: boolean; label: string; icon: React.ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick} aria-pressed={on} className={cx('flex min-h-9 items-center gap-1.5 rounded-md border px-2.5 text-xs font-semibold disabled:opacity-40', on ? 'border-ink bg-ink text-white' : 'border-ink/30 hover:bg-ink/5')}>
      {icon}{label}
    </button>
  );
}

function SourceList({ c }: { c: Ctx }) {
  const [open, setOpen] = useState<Set<number>>(new Set());
  const patch = (targetType: 'source' | 'entry', targetId: number, body: { isPrivate?: boolean; shareWithTeam?: boolean }) =>
    c.run('privacy', async () => {
      await api(`/workspaces/${c.wsId}/members/${c.memberId}/privacy`, { method: 'PATCH', body: { targetType, targetId, ...body }, pin: c.pin });
      await c.reload();
    }, 'Privacy setting saved');
  const team = c.wsMode === 'team';

  if (!c.sources.length) return <p className="text-pencil">No sources yet. Add notes, a CSV or a calendar export above.</p>;
  return (
    <section aria-labelledby="src-h">
      <h2 id="src-h" className="text-xl font-semibold">Your sources</h2>
      <p className="mt-1 max-w-2xl text-pencil">Open a source to see the records it was split into. Each has a reference code that conclusions cite.</p>
      <ul className="mt-4 divide-y divide-rule border-y border-rule">
        {c.sources.map((s: Source) => {
          const rows = c.entries.filter((e) => e.source_id === s.id);
          const isOpen = open.has(s.id);
          return (
            <li key={s.id}>
              <div className="flex flex-wrap items-center gap-3 py-3">
                <button type="button" aria-expanded={isOpen} onClick={() => setOpen((o) => { const n = new Set(o); if (isOpen) n.delete(s.id); else n.add(s.id); return n; })} className="flex min-w-0 flex-1 items-baseline gap-2 text-left">
                  {isOpen ? <ChevronDown className="size-4 shrink-0 self-center" aria-hidden /> : <ChevronRight className="size-4 shrink-0 self-center" aria-hidden />}
                  <span className="truncate font-semibold">{s.title}</span>
                  <span className="shrink-0 text-sm text-pencil">{s.source_type}, {rows.length} records</span>
                </button>
                <Toggle on={!!s.is_private} label="Private" icon={s.is_private ? <Lock className="size-3.5" aria-hidden /> : <Unlock className="size-3.5" aria-hidden />} onClick={() => patch('source', s.id, { isPrivate: !s.is_private })} />
                {team && <Toggle on={!!s.share_with_team} disabled={!!s.is_private} label="Share with team" icon={<Users className="size-3.5" aria-hidden />} onClick={() => patch('source', s.id, { shareWithTeam: !s.share_with_team })} />}
              </div>
              {isOpen && (
                <ul className="mb-3 max-h-[28rem] divide-y divide-rule overflow-y-auto rounded-lg bg-surface text-sm">
                  {rows.map((e: Entry) => (
                    <li key={e.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 px-4 py-2.5">
                      <span className="w-20 shrink-0 pt-0.5"><Ref code={e.ref_code} onCite={c.onCite} /></span>
                      <span className="w-24 shrink-0 pt-0.5 text-xs tabular-nums text-pencil">{e.entry_date ?? 'no date'}</span>
                      <span className="min-w-0 flex-1 basis-60 break-words">{e.content.length > 220 ? e.content.slice(0, 220) + '…' : e.content}</span>
                      <span className="flex gap-1">
                        <Toggle on={!!e.is_private} label="Private" icon={<Lock className="size-3.5" aria-hidden />} onClick={() => patch('entry', e.id, { isPrivate: !e.is_private })} disabled={!!s.is_private && !!e.is_private} />
                        {team && <Toggle on={!!e.share_with_team} disabled={!!e.is_private} label="Team" icon={<Users className="size-3.5" aria-hidden />} onClick={() => patch('entry', e.id, { shareWithTeam: !e.share_with_team })} />}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
