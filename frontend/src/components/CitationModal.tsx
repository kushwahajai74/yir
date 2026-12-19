import { useEffect, useState } from 'react';
import { api, toUiError } from '../api';
import { Flag, Modal } from './ui';

type EntryView = { ref_code: string; entry_date: string | null; content: string; member_name: string; source_title: string; source_type: string; is_private: number };

export default function CitationModal({ wsId, refCode, pin, onClose }: { wsId: string; refCode: string; pin: string | null; onClose: () => void }) {
  const [e, setE] = useState<EntryView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    api<EntryView>(`/workspaces/${wsId}/entries/${refCode}`, { pin }).then(setE).catch((x) => setErr(toUiError(x).message));
  }, [wsId, refCode, pin]);

  return (
    <Modal title={`Record ${refCode}`} onClose={onClose}>
      {err && <p role="alert" className="font-semibold text-alert">{err}</p>}
      {!e && !err && <p role="status" className="text-pencil">Loading…</p>}
      {e && (
        <div className="space-y-3">
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-pencil">
            <span>{e.member_name}, {e.source_title}</span>
            {e.entry_date && <span className="tabular-nums">{e.entry_date}</span>}
            {e.is_private ? <Flag kind="private" /> : null}
          </p>
          <p className="read max-h-[50vh] overflow-auto whitespace-pre-wrap rounded-md bg-ground p-4 text-base">{e.content}</p>
        </div>
      )}
    </Modal>
  );
}
