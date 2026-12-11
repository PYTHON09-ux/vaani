import { useRef, useState } from 'react';
import { useDispatch } from 'react-redux';
import { bootstrap } from '../../features/auth/authSlice.js';
import { uploadFile } from '../../services/media.js';
import { Avatar } from './ui.jsx';

export default function AvatarUploader({ user }) {
  const input = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const dispatch = useDispatch();
  const pick = async (file) => {
    if (!file) return;
    if (file.size > 5 * 1048576) return setError('Photos can be up to 5 MB.');
    setBusy(true); setError('');
    try { await uploadFile(file, { purpose: 'avatar', avatarFor: 'user' }); await dispatch(bootstrap()); } catch (e) { setError(e.message); }
    setBusy(false);
    return undefined;
  };
  return (
    <div className="flex items-center gap-4">
      <Avatar name={user.displayName} mediaId={user.avatarId} size="h-16 w-16 text-2xl" />
      <div>
        <button onClick={() => input.current.click()} disabled={busy} className="text-sm font-semibold text-brand">{busy ? 'Uploading…' : user.avatarId ? 'Change photo' : 'Add a photo'}</button>
        <input ref={input} type="file" hidden accept="image/jpeg,image/png,image/webp" onChange={(e) => { pick(e.target.files[0]); e.target.value = ''; }} />
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      </div>
    </div>
  );
}
