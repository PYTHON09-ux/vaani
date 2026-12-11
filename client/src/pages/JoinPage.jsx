import { useEffect, useState } from 'react';
import { useDispatch } from 'react-redux';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, toPlainError } from '../services/api.js';
import { loadDetails } from '../features/chat/chatSlice.js';
import { Avatar, Button, Spinner } from '../components/common/ui.jsx';

export default function JoinPage() {
  const { token } = useParams();
  const [invite, setInvite] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const dispatch = useDispatch();

  useEffect(() => { api(`/invites/${token}`).then((d) => setInvite(d.invite)).catch((e) => setError(toPlainError(e).message)); }, [token]);

  const join = async () => {
    setBusy(true);
    try {
      const r = await api(`/invites/${token}/join`, { method: 'POST' });
      await dispatch(loadDetails(r.conversationId));
      navigate(`/app/c/${r.conversationId}`, { replace: true });
    } catch (e) { setError(toPlainError(e).message); setBusy(false); }
  };

  return (
    <div className="mx-auto grid min-h-full max-w-sm place-items-center p-6 text-center">
      {error ? <div><p role="alert" className="font-semibold">{error}</p><Link to="/app" className="mt-4 inline-block text-brand underline">Back to chats</Link></div>
        : !invite ? <div className="text-brand"><Spinner className="h-6 w-6" /></div>
        : (
          <div className="w-full rounded-2xl border border-line bg-surface p-6">
            <div className="flex justify-center"><Avatar name={invite.name} mediaId={invite.avatarId} size="h-20 w-20 text-2xl" /></div>
            <h1 className="mt-3 font-display text-2xl font-semibold">{invite.name}</h1>
            <p className="mt-1 text-sm text-muted">{invite.memberCount} members</p>
            {invite.description && <p className="mt-3 text-sm">{invite.description}</p>}
            {invite.alreadyMember
              ? <Button onClick={() => navigate(`/app/c/${invite.conversationId}`)} className="mt-5 w-full">You're in this group. Open it</Button>
              : <Button onClick={join} loading={busy} className="mt-5 w-full">Join group</Button>}
          </div>
        )}
    </div>
  );
}
