import { useEffect, useState } from 'react';
import { useSelector } from 'react-redux';
import { api, toPlainError } from '../services/api.js';
import { callManager } from '../features/calls/callManager.js';
import { useCall } from '../features/calls/useCall.js';
import { Avatar, Spinner } from '../components/common/ui.jsx';
import Icon from '../components/common/Icon.jsx';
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
      <ul className="mt-6 divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
        {calls?.map((c) => {
          const missed = ['missed', 'declined', 'busy', 'failed'].includes(c.status) && c.direction === 'incoming';
          const icon = missed ? 'phoneMissed' : c.direction === 'outgoing' ? 'phoneOut' : 'phoneIn';
          const detail = c.status === 'ended' && c.durationSec ? formatDuration(c.durationSec * 1000) : LABEL[c.status] ?? c.status;
          return (
            <li key={c.id} className="flex items-center gap-3 p-3">
              <Avatar name={c.peer?.displayName} mediaId={c.peer?.avatarId} size="h-12 w-12" />
              <div className="min-w-0 flex-1">
                <p className={`truncate font-semibold ${missed ? 'text-danger' : ''}`}>{c.peer?.displayName ?? 'Unknown'}</p>
                <p className="flex items-center gap-1.5 text-sm text-muted">
                  <span className={missed ? 'text-danger' : c.direction === 'outgoing' ? 'text-emerald-600' : 'text-brand'}><Icon name={icon} className="h-4 w-4" /></span>
                  <span className="sr-only">{missed ? 'Missed' : c.direction === 'outgoing' ? 'Outgoing' : 'Incoming'}</span>
                  {c.video ? 'Video' : 'Voice'} · {detail} · {formatListTime(c.createdAt)}
                </p>
              </div>
              {c.peer && (
                <span className="flex gap-1">
                  {[false, true].map((video) => (
                    <button key={String(video)} disabled={!connected || current.phase !== 'idle'} onClick={() => callManager.startCall({ conversationId: c.conversationId, peer: c.peer, video })}
                      aria-label={`${video ? 'Video' : 'Voice'} call ${c.peer.displayName}`} title={`${video ? 'Video' : 'Voice'} call`} className="grid h-10 w-10 place-items-center rounded-full text-brand hover:bg-bg disabled:opacity-40"><Icon name={video ? 'video' : 'phone'} className="h-5 w-5" /></button>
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
