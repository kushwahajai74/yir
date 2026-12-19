import { lazy, Suspense, useEffect, useState } from 'react';
import ErrorBoundary from './components/ErrorBoundary';

// Each screen is its own chunk: the landing page never downloads the app's code, and a shared story never downloads either.
const Landing = lazy(() => import('./components/Landing'));
const Picker = lazy(() => import('./components/Picker'));
const ShareView = lazy(() => import('./components/ShareView'));
const Workspace = lazy(() => import('./components/Workspace'));

export default function App() {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const sync = () => setPath(location.pathname);
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, []);
  useEffect(() => { window.scrollTo(0, 0); }, [path]); // each screen opens at the top
  const go = (to: string) => { history.pushState(null, '', to); setPath(to); };

  const share = path.match(/^\/share\/([^/]+)/);
  const inApp = path.startsWith('/app');
  return (
    <ErrorBoundary>
      {/* the landing page is dark, so its loading state is too: no white flash */}
      <Suspense fallback={<div role="status" className={`min-h-screen ${share || inApp ? '' : 'bg-ink'}`}><span className="sr-only">Loading…</span></div>}>
        {share ? <ShareView token={share[1]} /> : inApp ? <Main home={() => go('/')} /> : <Landing onStart={() => go('/app')} />}
      </Suspense>
    </ErrorBoundary>
  );
}

function Main({ home }: { home: () => void }) {
  const [wsId, setWsId] = useState(() => sessionStorage.getItem('yir.ws'));
  const open = (id: string | null) => {
    if (id) sessionStorage.setItem('yir.ws', id);
    else sessionStorage.removeItem('yir.ws');
    setWsId(id);
  };
  return wsId ? <Workspace key={wsId} wsId={wsId} onExit={() => open(null)} /> : <Picker onOpen={open} onHome={home} />;
}
