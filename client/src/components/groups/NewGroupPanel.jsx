import { useRef, useState } from 'react';
import { useDispatch } from 'react-redux';
import { useNavigate } from 'react-router-dom';
import { api, toPlainError } from '../../services/api.js';
import { uploadFile } from '../../services/media.js';
import { loadDetails } from '../../features/chat/chatSlice.js';
import { Button } from '../common/ui.jsx';
import UserPicker from './UserPicker.jsx';

export default function NewGroupPanel({ onClose }) {
  const [step, setStep] = useState(1);
  const [members, setMembers] = useState([]);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [photo, setPhoto] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const file = useRef(null);
  const dispatch = useDispatch();
  const navigate = useNavigate();

  const toggle = (u) => setMembers((m) => (m.some((x) => x.id === u.id) ? m.filter((x) => x.id !== u.id) : [...m, u]));

  const create = async () => {
    setBusy(true); setError('');
    try {
      const avatarId = photo ? (await uploadFile(photo, { purpose: 'avatar', avatarFor: 'group' })).id : undefined;
      const { conversation } = await api('/groups', { method: 'POST', body: { name: name.trim(), description: description.trim() || undefined, memberIds: members.map((m) => m.id), avatarId } });
      await dispatch(loadDetails(conversation.id));
      onClose();
      navigate(`/app/c/${conversation.id}`);
    } catch (e) { setError(toPlainError(e).message); setBusy(false); }
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-line p-3">
        <button onClick={step === 1 ? onClose : () => setStep(1)} aria-label="Back" className="rounded-lg px-2 py-1.5 text-sm hover:bg-bg">←</button>
        <h2 className="font-semibold">{step === 1 ? 'Add people' : 'New group'}</h2>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {step === 1 ? <UserPicker selected={members} onToggle={toggle} /> : (
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              <button onClick={() => file.current.click()} aria-label="Choose group photo" className="grid h-16 w-16 place-items-center overflow-hidden rounded-full bg-bg text-2xl">
                {photo ? <img src={URL.createObjectURL(photo)} alt="" className="h-full w-full object-cover" /> : '📷'}
              </button>
              <input ref={file} type="file" hidden accept="image/jpeg,image/png,image/webp" onChange={(e) => { setPhoto(e.target.files[0] ?? null); e.target.value = ''; }} />
              <div className="min-w-0 flex-1">
                <label htmlFor="group-name" className="sr-only">Group name</label>
                <input id="group-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="Group name" className="min-h-11 w-full rounded-xl border border-line bg-surface px-3 outline-none focus:border-brand" />
              </div>
            </div>
            <div>
              <label htmlFor="group-desc" className="mb-1 block text-sm font-medium">Description (optional)</label>
              <textarea id="group-desc" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} rows={3} className="w-full rounded-xl border border-line bg-surface px-3 py-2 text-sm outline-none focus:border-brand" />
            </div>
            <p className="text-sm text-muted">{members.length} member{members.length === 1 ? '' : 's'} plus you: {members.map((m) => m.displayName).join(', ')}</p>
            {error && <p role="alert" className="text-sm text-danger">{error}</p>}
          </div>
        )}
      </div>
      <div className="border-t border-line p-3">
        {step === 1
          ? <Button onClick={() => setStep(2)} disabled={!members.length} className="w-full">Next{members.length ? ` (${members.length})` : ''}</Button>
          : <Button onClick={create} loading={busy} disabled={!name.trim()} className="w-full">Create group</Button>}
      </div>
    </div>
  );
}
