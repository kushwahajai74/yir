import { AlertTriangle, CircleDashed, Loader2, Lock, Pencil, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import type { UiError } from '../api';

export const cx = (...a: (string | false | null | undefined)[]) => a.filter(Boolean).join(' ');

export function Button({ variant = 'primary', busy, className, children, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'ghost'; busy?: boolean }) {
  const styles = {
    primary: 'bg-action text-white hover:bg-action-hover',
    secondary: 'border border-ink/30 hover:bg-ink/5',
    ghost: 'text-pencil hover:text-ink hover:underline underline-offset-4',
  }[variant];
  return (
    <button {...p} disabled={p.disabled || busy} className={cx('inline-flex min-h-10 items-center justify-center gap-2 rounded-md px-4 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50', styles, className)}>
      {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

/** White sheet: used only where you type or read raw material (forms, records, the story). Conclusions sit on the page itself. */
export const Panel = ({ children, className }: { children: ReactNode; className?: string }) => (
  <div className={cx('rounded-lg bg-surface p-5', className)}>{children}</div>
);

export function Flag({ kind }: { kind: 'thin' | 'reshaped' | 'private' }) {
  if (kind === 'thin') return <span className="inline-flex items-center gap-1 rounded-sm border border-dashed border-pencil px-1.5 py-px text-xs font-semibold"><CircleDashed className="size-3" aria-hidden />Thin evidence</span>;
  if (kind === 'reshaped') return <span className="inline-flex items-center gap-1 text-xs font-semibold text-action"><Pencil className="size-3" aria-hidden />Reshaped by you</span>;
  return <span className="inline-flex items-center gap-1 text-xs font-semibold text-pencil"><Lock className="size-3" aria-hidden />Private</span>;
}

/** A citation: marker-highlighted, because a cited record is evidence you can point at. */
export const Ref = ({ code, onCite }: { code: string; onCite: (c: string) => void }) => (
  <button type="button" onClick={() => onCite(code)} aria-label={`Open record ${code}`} title="Show the original record" className="whitespace-nowrap rounded-sm bg-marker/70 px-1 font-mono text-[0.78em] text-ink hover:bg-marker">
    {code}
  </button>
);
/** A row of citations that shows the first few and folds the rest behind "+N more". */
export function RefList({ refs, onCite, limit = 6 }: { refs: string[]; onCite: (c: string) => void; limit?: number }) {
  const [all, setAll] = useState(false);
  const shown = all ? refs : refs.slice(0, limit);
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      {shown.map((r) => <Ref key={r} code={r} onCite={onCite} />)}
      {refs.length > limit && (
        <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className="rounded-sm px-1 text-xs font-semibold text-action underline underline-offset-2 hover:text-action-hover">
          {all ? 'Show fewer' : `+${refs.length - limit} more`}
        </button>
      )}
    </span>
  );
}
export const StaticRef = ({ code }: { code: string }) => <span className="whitespace-nowrap rounded-sm bg-marker/70 px-1 font-mono text-[0.78em] text-ink">{code}</span>;

/** Text with [S1-E4]-style codes turned into clickable citations. */
export function Cited({ text, onCite }: { text: string; onCite: (c: string) => void }) {
  return <>{text.split(/\[?(S\d+-E\d+)\]?/g).map((p, i) => (i % 2 ? <Ref key={i} code={p} onCite={onCite} /> : p))}</>;
}

export function Modal({ title, onClose, children }: { title: string; onClose?: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; }); // latest handler, without writing the ref during render
  const titleId = useId();

  // Focus moves into the dialog, Tab stays inside it, Escape closes it, and focus returns to where it was.
  useEffect(() => {
    const el = ref.current!;
    const before = document.activeElement as HTMLElement | null;
    const focusables = () => [...el.querySelectorAll<HTMLElement>('button, [href], input, select, textarea')].filter((x) => !x.hasAttribute('disabled'));
    if (!el.contains(document.activeElement)) (focusables()[0] ?? el).focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && close.current) { e.stopPropagation(); close.current(); }
      if (e.key !== 'Tab') return;
      const f = focusables();
      if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); before?.focus?.(); };
  }, []);

  return (
    <div className="fixed inset-0 z-20 flex items-start justify-center overflow-y-auto bg-ink/45 p-4 pt-[10vh]">
      <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={titleId} className="w-full max-w-lg rounded-xl bg-surface p-6 shadow-xl outline-none">
        <div className="mb-3 flex items-start justify-between gap-3">
          <h2 id={titleId} className="text-lg font-semibold">{title}</h2>
          {onClose && <button type="button" onClick={onClose} aria-label="Close dialog" className="rounded p-1 text-pencil hover:text-ink"><X className="size-5" /></button>}
        </div>
        {children}
      </div>
    </div>
  );
}

const AI_HELP: Record<string, string> = {
  AI_RATE_LIMITED: 'The AI model has hit its usage limit (free-tier quota). Wait a minute, then retry.',
  AI_TIMEOUT: 'The AI model took too long to answer. Retrying usually works.',
  AI_PARSE_ERROR: 'The AI sent back something the app could not read. Retrying usually fixes it.',
  AI_UPSTREAM_ERROR: 'The AI service had a problem, often a short overload. Retry in a moment.',
};

export function ErrorBanner({ error, onRetry, onDismiss }: { error: UiError; onRetry?: () => void; onDismiss: () => void }) {
  const help = error.code ? AI_HELP[error.code] : undefined;
  return (
    <div role="alert" className="flex items-start gap-3 border-l-4 border-alert bg-alert-soft p-3 text-sm text-alert">
      <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{help ?? error.message}</p>
        {help && <p className="mt-0.5 break-words text-xs opacity-80">{error.message.slice(0, 200)}</p>}
      </div>
      {onRetry && error.code?.startsWith('AI_') && <button type="button" onClick={onRetry} className="min-h-8 rounded-md border border-alert/50 bg-surface px-3 font-semibold hover:bg-alert-soft">Retry</button>}
      <button type="button" onClick={onDismiss} aria-label="Dismiss message" className="p-0.5"><X className="size-4" /></button>
    </div>
  );
}

export const Field = ({ label, children }: { label: string; children: ReactNode }) => (
  <label className="block text-sm"><span className="mb-1 block font-semibold">{label}</span>{children}</label>
);
export const inputCls = 'block min-h-10 w-full rounded-md border border-ink/30 bg-surface px-3 py-2 text-sm placeholder:text-pencil/70';
