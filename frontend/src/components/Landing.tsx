import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Heart } from 'lucide-react';
import { StaticRef } from './ui';
import YearStrip from './YearStrip';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// How many records land in each month of a typical year: heavy in a couple of stretches, thin elsewhere.
const COUNTS = [4, 9, 5, 3, 5, 7, 3, 2, 3, 9, 8, 5];

/** A year of records as dots, one column per month. A few turn marker-yellow: the ones a conclusion would cite. */
function YearField() {
  return (
    <svg viewBox="0 0 1200 270" className="h-auto w-full" aria-hidden preserveAspectRatio="xMidYMax meet">
      <line x1="40" y1="236" x2="1160" y2="236" stroke="white" strokeOpacity="0.2" />
      {COUNTS.map((n, i) => {
        const x = 100 * i + 50;
        return (
          <g key={i}>
            <line x1={x} y1="236" x2={x} y2="244" stroke="white" strokeOpacity="0.25" />
            <g className="hidden sm:block"><text x={x} y="266" textAnchor="middle" fontSize="15" fill="white" fillOpacity="0.45">{MONTHS[i]}</text></g>
            {Array.from({ length: n }, (_, j) => {
              const hot = (i * 7 + j * 3) % 11 === 0;
              return (
                <circle
                  key={j} cx={x} cy={222 - j * 23} r="7.5"
                  className={hot ? 'hero-dot hot' : 'hero-dot'}
                  style={{ '--d': `${0.5 + i * 0.07 + j * 0.04}s` } as React.CSSProperties}
                  fill={hot ? '#ffe066' : 'white'} fillOpacity={hot ? 1 : 0.8}
                />
              );
            })}
          </g>
        );
      })}
    </svg>
  );
}

/** Fades its children in once, the first time they scroll into view. */
function Reveal({ children, delay = 0, className = '' }: { children: ReactNode; delay?: number; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [on, setOn] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || !('IntersectionObserver' in window)) { setOn(true); return; }
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setOn(true); io.disconnect(); } }, { threshold: 0.2 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return <div ref={ref} style={{ '--d': `${delay}s` } as React.CSSProperties} className={`reveal ${on ? 'in' : ''} ${className}`}>{children}</div>;
}

const STEPS = [
  ['Bring your records', 'Upload journals, calendar exports and spreadsheets, or paste notes. Mark anything private and it stays that way.'],
  ['See what they say', 'Patterns, turning points and blind spots, each citing the records it rests on, with a plain note where evidence is thin.'],
  ['Push back', 'Ask questions, or disagree with a conclusion. What you correct becomes the new baseline.'],
  ['Plan and share', 'A realistic plan for next year, and a story whose public link leaves out everything private.'],
];

/** Starts the app. Hovering or focusing it fetches the app's code so the next screen opens instantly. */
function StartButton({ onStart, big }: { onStart: () => void; big?: boolean }) {
  const prefetch = () => { void import('./Picker'); void import('./Workspace'); };
  return (
    <a
      href="/app"
      onClick={(e) => { e.preventDefault(); onStart(); }}
      onPointerEnter={prefetch}
      onFocus={prefetch}
      className={`start-pill inline-flex items-center justify-center rounded-full bg-white font-semibold text-ink ${big ? 'min-h-14 px-12 text-lg' : 'min-h-11 px-8'} focus-visible:outline-offset-4 focus-visible:outline-white`}
    >
      Start
    </a>
  );
}

export default function Landing({ onStart }: { onStart: () => void }) {
  useEffect(() => { document.title = 'Year-in-Review Analyst: what did your year actually say?'; }, []);

  return (
    <div className="bg-ink text-white">
      <a href="#how" className="sr-only rounded-md bg-white px-4 py-2 font-semibold text-ink focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-30">Skip to how it works</a>

      <main>
      <section className="relative flex min-h-screen flex-col overflow-hidden">
        <nav aria-label="Main" className="mx-auto flex w-full max-w-6xl items-center justify-between px-5 py-5">
          <span className="font-semibold tracking-tight">Year in Review</span>
          <a href="#how" className="rounded-full border border-white/25 px-4 py-2 text-sm text-white/80 hover:bg-white/10 hover:text-white">How it works</a>
        </nav>

        <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col items-center justify-center px-5 pb-6 pt-8 text-center">
          <h1 className="enter text-5xl font-semibold leading-[1.02] tracking-tight sm:text-7xl" style={{ '--d': '0.1s' } as React.CSSProperties}>What did your year actually say?</h1>
          <p className="read enter mt-6 max-w-xl text-lg text-white/70" style={{ '--d': '0.35s' } as React.CSSProperties}>
            Bring your notes, calendar and spreadsheets. Get conclusions that point back to your own words, a plan for next year, and a story you can share without exposing anything private.
          </p>
          <div className="enter mt-9" style={{ '--d': '0.6s' } as React.CSSProperties}><StartButton onStart={onStart} big /></div>
        </div>

        <div className="mx-auto w-full max-w-6xl px-3 pb-4 [mask-image:linear-gradient(to_top,black_60%,transparent)]"><YearField /></div>
      </section>

        <section id="how" aria-labelledby="how-h" className="mx-auto max-w-6xl px-5 py-24">
          <Reveal><h2 id="how-h" className="max-w-xl text-3xl font-semibold tracking-tight sm:text-4xl">From a year of scattered notes to a plan you believe in</h2></Reveal>
          <ol className="mt-12 grid gap-x-8 gap-y-10 sm:grid-cols-2 lg:grid-cols-4">
            {STEPS.map(([t, d], i) => (
              <li key={t}>
                <Reveal delay={i * 0.1} className="border-t border-white/20 pt-4">
                  <p className="text-sm text-white/50">{i + 1}</p>
                  <h3 className="mt-1 text-lg font-semibold">{t}</h3>
                  <p className="mt-2 text-white/65">{d}</p>
                </Reveal>
              </li>
            ))}
          </ol>
        </section>

        <section aria-labelledby="proof-h" className="mx-auto max-w-6xl px-5 pb-24">
          <Reveal><h2 id="proof-h" className="max-w-xl text-3xl font-semibold tracking-tight sm:text-4xl">Every conclusion shows its evidence</h2></Reveal>
          <Reveal delay={0.1}><p className="read mt-3 max-w-xl text-white/65">The strip shows which months the cited records fall in. Broad evidence spreads across the year. Thin evidence is a single mark, and the line goes dashed.</p></Reveal>
          <div className="mt-12 grid gap-12 md:grid-cols-2">
            <Reveal>
              <article className="border-l-4 border-white pl-5">
                <h3 className="text-lg font-semibold leading-snug">You take on more than you hand off</h3>
                <p className="read mt-1 text-base text-white/80">In January you set out to ship the billing revamp <StaticRef code="S1-E1" />. By July you wrote that delegating "feels slower than just doing it" <StaticRef code="S1-E10" />, and in November you called the same habit over-owning.</p>
                <div className="mt-3"><YearStrip dark animate dates={['2026-01-05', '2026-03-15', '2026-07-20', '2026-11-18']} /></div>
              </article>
            </Reveal>
            <Reveal delay={0.15}>
              <article className="border-l-4 border-dashed border-white/50 pl-5">
                <h3 className="text-lg font-semibold leading-snug">Family may be getting less of your time</h3>
                <p className="read mt-1 text-base text-white/80">A single note mentions a missed birthday call <StaticRef code="S1-E7" />.</p>
                <p className="mt-2 max-w-[64ch] border-l-2 border-dashed border-white/40 pl-3 text-sm text-white/65"><b className="text-white">What's missing:</b> nothing else in the year mentions family, so this is a question to look into, not a finding.</p>
                <div className="mt-3"><YearStrip dark animate dates={['2026-05-12']} /></div>
              </article>
            </Reveal>
          </div>
        </section>

        <section aria-labelledby="priv-h" className="mx-auto max-w-6xl px-5 pb-24">
          <Reveal><h2 id="priv-h" className="text-3xl font-semibold tracking-tight sm:text-4xl">What stays private</h2></Reveal>
          <dl className="mt-10 grid gap-8 sm:grid-cols-3">
            {[
              ['Private means private', 'Anything you mark private is never sent to the AI for the shareable story, never shown to your team, and never published.'],
              ['Teams see only what you share', 'Each person unlocks their own space with a PIN. The team rollup uses only records their owner chose to share.'],
              ['The public link is a filtered copy', 'A conclusion that leans on a private record is left out of the story, even if you marked that record private after the analysis.'],
            ].map(([t, d], i) => (
              <Reveal key={t} delay={i * 0.1}>
                <dt className="font-semibold">{t}</dt>
                <dd className="mt-1 text-white/65">{d}</dd>
              </Reveal>
            ))}
          </dl>
          <Reveal className="mt-14 flex justify-center"><StartButton onStart={onStart} /></Reveal>
        </section>
      </main>

      <footer className="border-t border-white/10 px-5 py-8 text-center text-sm text-white/60">
        <p className="inline-flex items-center gap-1.5">
          Made with <Heart className="size-4 fill-[#ff6b87] text-[#ff6b87]" role="img" aria-label="love" /> by Jai for H2S
        </p>
      </footer>
    </div>
  );
}
