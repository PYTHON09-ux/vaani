import { useEffect, useState } from 'react';
import { useSelector } from 'react-redux';
import { api, toPlainError } from '../services/api.js';
import { callManager } from '../features/calls/callManager.js';
import { useCall } from '../features/calls/useCall.js';
import { Avatar, Spinner } from '../components/common/ui.jsx';
import { formatListTime } from '../utils/format.js';
import { formatDuration } from '../utils/files.js';

const LABEL = { ended: 'Ended', missed: 'Missed', declined: 'Declined', busy: 'Busy', failed: 'Failed' };

export default function CallsPage() {
  const [calls, setCalls] = useState(null);
  const [error, setError] = useState('');
  const connected = useSelector((s) => s.chat.connected);
  const current = useCall();
  useEffect(() => { api('/calls').then((d) => setCalls(d.calls)).catch((e) => setError(toPlainError(e).message)); }, [current.phase === 'idle']);

  return (
    <div className="mx-auto max-w-2xl p-6">
      <h1 className="font-display text-2xl font-semibold">Calls</h1>
      <p className="mt-1 text-muted">Your recent voice and video calls.</p>
      {error && <p role="alert" className="mt-4 text-sm text-danger">{error}</p>}
      {!calls && !error && <div className="mt-8 text-brand"><Spinner className="h-5 w-5" /></div>}
      {calls?.length === 0 && <p className="mt-8 text-muted">No calls yet. Open a chat and tap the phone or camera icon.</p>}
      <ul className="mt-6 space-y-2">
        {calls?.map((c) => {
          const bad = ['missed', 'declined', 'busy', 'failed'].includes(c.status) && c.direction === 'incoming';
          return (
            <li key={c.id} className="flex items-center gap-3 rounded-2xl border border-line bg-surface p-3">
              <Avatar name={c.peer?.displayName} mediaId={c.peer?.avatarId} />
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold">{c.peer?.displayName ?? 'Unknown'}</p>
                <p className={`text-sm ${bad ? 'text-danger' : 'text-muted'}`}>
                  {c.direction === 'outgoing' ? '↗ Outgoing' : '↙ Incoming'} · {c.video ? 'Video' : 'Voice'} · {c.status === 'ended' && c.durationSec ? formatDuration(c.durationSec * 1000) : LABEL[c.status] ?? c.status} · {formatListTime(c.createdAt)}
                </p>
              </div>
              {c.peer && (
                <span className="flex gap-1">
                  {[false, true].map((video) => (
                    <button key={String(video)} disabled={!connected || current.phase !== 'idle'} onClick={() => callManager.startCall({ conversationId: c.conversationId, peer: c.peer, video })}
                      aria-label={`${video ? 'Video' : 'Voice'} call ${c.peer.displayName}`} className="rounded-xl border border-line px-3 py-2 hover:bg-bg disabled:opacity-50">{video ? '🎥' : '📞'}</button>
                  ))}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
