import { useEffect, useState } from 'react';
import { api } from '../services/api.js';

// Debounced username-prefix search. Returns null until the query is valid (>= 2 chars).
export function useUserSearch(raw) {
  const term = raw.trim().toLowerCase().replace(/^@/, '');
  const [state, setState] = useState({ users: null, loading: false, error: '' });
  useEffect(() => {
    if (!/^[a-z0-9_]{2,24}$/.test(term)) { setState({ users: null, loading: false, error: '' }); return undefined; }
    let live = true;
    setState((s) => ({ ...s, loading: true, error: '' }));
    const id = setTimeout(() => {
      api(`/users/search?q=${encodeURIComponent(term)}`)
        .then((d) => live && setState({ users: d.users, loading: false, error: '' }))
        .catch((e) => live && setState({ users: null, loading: false, error: e.message }));
    }, 300);
    return () => { live = false; clearTimeout(id); };
  }, [term]);
  return { ...state, term };
}
