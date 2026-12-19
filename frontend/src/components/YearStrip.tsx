const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const STEP = 12;
const W = STEP * 12;
const H = 30;

/** Where in the year a conclusion's evidence sits. Broad evidence spreads across months; thin evidence is one lonely mark. */
export default function YearStrip({ dates, animate, dark }: { dates: (string | null)[]; animate?: boolean; dark?: boolean }) {
  const counts = Array<number>(12).fill(0);
  let undated = 0;
  for (const d of dates) {
    const m = d ? /^\d{4}-(\d{2})/.exec(d) : null;
    if (m) counts[+m[1] - 1]++;
    else undated++;
  }
  const used = MONTHS.filter((_, i) => counts[i]);
  const n = dates.length;
  const label = used.length
    ? `${n} record${n === 1 ? '' : 's'} in ${used.length} month${used.length === 1 ? '' : 's'}`
    : `${n} undated record${n === 1 ? '' : 's'}`;
  let idx = 0;
  return (
    <span className="inline-flex items-center gap-2.5">
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden className="shrink-0">
        <line x1="0" y1={H - 1} x2={W} y2={H - 1} stroke="currentColor" strokeOpacity="0.35" />
        {MONTHS.map((_, i) => <line key={i} x1={i * STEP + STEP / 2} y1={H - 1} x2={i * STEP + STEP / 2} y2={H - 4} stroke="currentColor" strokeOpacity="0.35" />)}
        {counts.map((c, i) =>
          Array.from({ length: Math.min(c, 4) }, (_, j) => (
            <circle key={`${i}-${j}`} className={animate ? 'strip-dot' : undefined} style={animate ? ({ '--i': idx++ } as React.CSSProperties) : undefined} cx={i * STEP + STEP / 2} cy={H - 9 - j * 7} r="3" fill="currentColor" />
          )),
        )}
      </svg>
      <span className={dark ? 'text-xs text-white/60' : 'text-xs text-pencil'}>{label}</span>
      <span className="sr-only">{used.length ? `: ${used.join(', ')}` : ''}{undated && used.length ? `, plus ${undated} undated` : ''}</span>
    </span>
  );
}
