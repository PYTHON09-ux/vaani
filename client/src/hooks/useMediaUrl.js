import { useEffect, useState } from 'react';
import { getMediaUrl } from '../services/media.js';

export function useMediaUrl(id) {
  const [state, setState] = useState({ url: null, error: false });
  useEffect(() => {
    if (!id) { setState({ url: null, error: false }); return undefined; }
    let live = true;
    getMediaUrl(id).then((d) => live && setState({ url: d.url, error: false })).catch(() => live && setState({ url: null, error: true }));
    return () => { live = false; };
  }, [id]);
  return state;
}
