import { useEffect, useState } from 'react';
import { useDispatch } from 'react-redux';
import { useNavigate } from 'react-router-dom';
import { api } from '../../services/api.js';
import { openDirect } from '../../features/chat/chatSlice.js';
import { Avatar, Spinner } from '../common/ui.jsx';

export default function NewChatPanel({ onClose }) {
  const [q, setQ] = useState('');
  const [users, setUsers] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const term = q.trim().toLowerCase().replace(/^@/, '');

  useEffect(() => {
    setError('');
    if (!/^[a-z0-9_]{2,24}$/.test(term)) { setUsers(null); return undefined; }
    setLoading(true);
    let live = true;
    const id = setTimeout(() => {
      api(`/users/search?q=${encodeURIComponent(term)}`)
        .then((d) => live && setUsers(d.users))
        .catch((e) => live && setError(e.message))
        .finally(() => live && setLoading(false));
    }, 300);
    return () => { live = false; clearTimeout(id); };
  }, [term]);

  const start = async (u) => {
    const r = await dispatch(openDirect(u.id));
    if (openDirect.fulfilled.match(r)) { onClose(); navigate(`/app/c/${r.payload.id}`); }
    else setError(r.payload?.message || 'Could not start the chat.');
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-line p-3">
        <button onClick={onClose} aria-label="Back to chats" className="rounded-lg px-2 py-1.5 text-sm hover:bg-bg">←</button>
        <label htmlFor="user-search" className="sr-only">Search by username</label>
        <input id="user-search" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by username" autoCapitalize="none" autoComplete="off" spellCheck={false}
          className="min-h-10 flex-1 rounded-xl border border-line bg-bg px-3 text-sm outline-none focus:border-brand" />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2" aria-live="polite">
        {loading && <div className="p-4 text-brand"><Spinner /></div>}
        {error && <p role="alert" className="p-3 text-sm text-danger">{error}</p>}
        {!loading && users === null && !error && <p className="p-4 text-sm text-muted">Type at least 2 characters of a username. People can only be found by username, never by email.</p>}
        {!loading && users?.length === 0 && <p className="p-4 text-sm text-muted">No one found for “{term}”.</p>}
        <ul>
          {users?.map((u) => (
            <li key={u.id}>
              <button onClick={() => start(u)} className="flex w-full items-center gap-3 rounded-xl p-3 text-left hover:bg-bg">
                <Avatar name={u.displayName || u.username} mediaId={u.avatarId} />
                <span className="min-w-0"><span className="block truncate font-semibold">{u.displayName}</span><span className="block truncate text-sm text-muted">@{u.username}</span></span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
