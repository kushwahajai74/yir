import { useEffect, useState } from 'react';
import Landing from './components/Landing';
import Picker from './components/Picker';
import ShareView from './components/ShareView';
import Workspace from './components/Workspace';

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
  if (share) return <ShareView token={share[1]} />;
  if (path.startsWith('/app')) return <Main home={() => go('/')} />;
  return <Landing onStart={() => go('/app')} />;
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
