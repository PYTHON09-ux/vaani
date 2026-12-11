import { useState } from 'react';
import { useUserSearch } from '../../hooks/useUserSearch.js';
import { Avatar, Spinner } from '../common/ui.jsx';

// Search by username and pick several people. `exclude` hides people already selected/in the group.
export default function UserPicker({ selected, onToggle, exclude = [] }) {
  const [q, setQ] = useState('');
  const { users, loading, error, term } = useUserSearch(q);
  const hidden = new Set(exclude);
  return (
    <div>
      <label htmlFor="picker-search" className="sr-only">Search people by username</label>
      <input id="picker-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by username" autoCapitalize="none" autoComplete="off" spellCheck={false}
        className="min-h-10 w-full rounded-xl border border-line bg-bg px-3 text-sm outline-none focus:border-brand" />
      {selected.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Selected people">
          {selected.map((u) => <li key={u.id}><button onClick={() => onToggle(u)} aria-label={`Remove ${u.displayName}`} className="rounded-full bg-brand px-2.5 py-1 text-xs font-medium text-brand-ink">{u.displayName} ✕</button></li>)}
        </ul>
      )}
      <div className="mt-2 max-h-56 overflow-y-auto" aria-live="polite">
        {loading && <div className="p-3 text-brand"><Spinner /></div>}
        {error && <p role="alert" className="p-2 text-sm text-danger">{error}</p>}
        {users === null && !loading && !error && <p className="p-2 text-xs text-muted">Type at least 2 characters of a username.</p>}
        {users?.length === 0 && <p className="p-2 text-sm text-muted">No one found for “{term}”.</p>}
        <ul>
          {users?.filter((u) => !hidden.has(u.id)).map((u) => {
            const on = selected.some((s) => s.id === u.id);
            return (
              <li key={u.id}>
                <button onClick={() => onToggle(u)} aria-pressed={on} className="flex w-full items-center gap-3 rounded-xl p-2 text-left hover:bg-bg">
                  <Avatar name={u.displayName} mediaId={u.avatarId} />
                  <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{u.displayName}</span><span className="block truncate text-sm text-muted">@{u.username}</span></span>
                  <span aria-hidden className={`grid h-5 w-5 place-items-center rounded-full border text-xs ${on ? 'border-brand bg-brand text-brand-ink' : 'border-line'}`}>{on ? '✓' : ''}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
