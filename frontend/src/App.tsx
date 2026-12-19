import { useState } from 'react';
import Picker from './components/Picker';
import ShareView from './components/ShareView';
import Workspace from './components/Workspace';

export default function App() {
  const share = location.pathname.match(/^\/share\/([^/]+)/);
  return share ? <ShareView token={share[1]} /> : <Main />;
}

function Main() {
  const [wsId, setWsId] = useState(() => sessionStorage.getItem('yir.ws'));
  const open = (id: string | null) => {
    if (id) sessionStorage.setItem('yir.ws', id);
    else sessionStorage.removeItem('yir.ws');
    setWsId(id);
  };
  return wsId ? <Workspace key={wsId} wsId={wsId} onExit={() => open(null)} /> : <Picker onOpen={open} />;
}
