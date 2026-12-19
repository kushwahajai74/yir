import { useEffect, useState } from 'react';
import { api, toUiError, type Story } from '../api';

export default function ShareView({ token }: { token: string }) {
  const [data, setData] = useState<{ title: string; story: Story; generatedAt: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    api<{ title: string; story: Story; generatedAt: string }>(`/share/${encodeURIComponent(token)}`)
      .then((d) => { setData(d); document.title = d.story.headline; })
      .catch((e) => { setErr(toUiError(e).message); document.title = 'Story not found'; });
  }, [token]);

  if (err) return <main className="mx-auto max-w-2xl px-4 py-20"><h1 className="text-2xl font-semibold">We couldn't find that story</h1><p className="read mt-2 text-pencil">The link may be mistyped, or the story may have been replaced with a newer one. ({err})</p></main>;
  if (!data) return <main className="mx-auto max-w-2xl px-4 py-20 text-pencil" role="status">Loading…</main>;
  const { story } = data;
  return (
    <main className="mx-auto max-w-2xl px-5 py-14 sm:py-20">
      <p className="text-sm text-pencil">{data.title}</p>
      <h1 className="mt-3 text-4xl font-semibold leading-[1.08] tracking-tight sm:text-5xl">{story.headline}</h1>
      <p className="read mt-4 text-xl text-pencil">{story.subtitle}</p>

      <div className="mt-12 space-y-10">
        {story.sections.map((s) => (
          <section key={s.heading}>
            <h2 className="text-xl font-semibold">{s.heading}</h2>
            <p className="read mt-2 whitespace-pre-line">{s.narrative}</p>
          </section>
        ))}
      </div>

      {story.keyHighlights.length > 0 && (
        <section className="mt-12">
          <h2 className="text-xl font-semibold">Highlights</h2>
          <ul className="read mt-2 list-disc space-y-1 pl-5">{story.keyHighlights.map((h) => <li key={h}>{h}</li>)}</ul>
        </section>
      )}

      <section className="mt-12 border-l-4 border-ink pl-5">
        <h2 className="text-xl font-semibold">The year ahead</h2>
        <p className="read mt-1">{story.yearAheadPledge}</p>
      </section>

      <footer className="mt-16 text-sm text-pencil">Read-only. Built only from records and conclusions their owner did not mark private. Written {data.generatedAt.slice(0, 10)}.</footer>
    </main>
  );
}
