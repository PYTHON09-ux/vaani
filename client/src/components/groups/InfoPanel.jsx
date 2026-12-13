import { useRef, useState } from 'react';
import { useDispatch } from 'react-redux';
import { useNavigate } from 'react-router-dom';
import { api, toPlainError } from '../../services/api.js';
import { uploadFile } from '../../services/media.js';
import { loadDetails } from '../../features/chat/chatSlice.js';
import { DURATIONS } from '../../utils/preview.js';
import { Avatar, Button } from '../common/ui.jsx';
import UserPicker from './UserPicker.jsx';

const isAdmin = (r) => r === 'owner' || r === 'admin';
const SETTINGS = [
  ['announcementOnly', 'Only admins can send messages'],
  ['membersCanAddMembers', 'Members can add people'],
  ['membersCanEditInfo', 'Members can edit group info'],
  ['membersCanPin', 'Members can pin messages'],
];
const MUTES = [['off', 'Unmuted'], ['8h', '8 hours'], ['1w', '1 week'], ['forever', 'Always']];
const OPTIONS = [[0, 'Off'], [86400, '24 hours'], [604800, '7 days'], [2592000, '30 days']];

function Section({ title, children }) {
  return <section className="border-t border-line px-4 py-4"><h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">{title}</h3>{children}</section>;
}

export default function InfoPanel({ conversation: c, members, meId, onClose }) {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const isGroup = c.type === 'group';
  const role = c.group?.myRole ?? 'member';
  const admin = isAdmin(role);
  const canEditInfo = isGroup && (admin || c.group.settings.membersCanEditInfo);
  const canAdd = isGroup && (admin || c.group.settings.membersCanAddMembers);
  const canDisappear = !isGroup || admin;

  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [name, setName] = useState(c.title);
  const [desc, setDesc] = useState(c.group?.description ?? '');
  const [adding, setAdding] = useState(false);
  const [picked, setPicked] = useState([]);
  const [filter, setFilter] = useState('');
  const [invites, setInvites] = useState(null);
  const [fresh, setFresh] = useState(null);
  const [copied, setCopied] = useState(false);
  const photo = useRef(null);

  const refresh = () => dispatch(loadDetails(c.id));
  const run = async (key, fn) => {
    setBusy(key); setError('');
    try { await fn(); await refresh(); } catch (e) { setError(toPlainError(e).message); }
    setBusy('');
  };

  const saveInfo = () => run('info', () => api(`/groups/${c.id}`, { method: 'PATCH', body: { name: name.trim(), description: desc.trim() } }));
  const changePhoto = (f) => run('photo', async () => { const a = await uploadFile(f, { purpose: 'avatar', conversationId: c.id }); await api(`/groups/${c.id}`, { method: 'PATCH', body: { avatarId: a.id } }); });
  const mute = (duration) => run('mute', () => api(`/conversations/${c.id}/mute`, { method: 'PUT', body: { duration } }));
  const setDisappearing = (seconds) => run('dis', () => api(`/conversations/${c.id}/disappearing`, { method: 'PUT', body: { seconds } }));
  const setting = (key, value) => run(key, () => api(`/groups/${c.id}`, { method: 'PATCH', body: { settings: { [key]: value } } }));
  const addMembers = () => run('add', async () => { await api(`/groups/${c.id}/members`, { method: 'POST', body: { userIds: picked.map((p) => p.id) } }); setAdding(false); setPicked([]); });
  const setRole = (m, r) => run(`role${m.id}`, () => api(`/groups/${c.id}/members/${m.id}/role`, { method: 'PUT', body: { role: r } }));
  const remove = (m) => window.confirm(`Remove ${m.displayName} from the group?`) && run(`rm${m.id}`, () => api(`/groups/${c.id}/members/${m.id}`, { method: 'DELETE' }));
  const leave = async () => {
    if (!window.confirm('Leave this group? You will stop receiving its messages.')) return;
    setBusy('leave');
    try { await api(`/groups/${c.id}/leave`, { method: 'POST' }); navigate('/app', { replace: true }); } catch (e) { setError(toPlainError(e).message); setBusy(''); }
  };

  const loadInvites = () => run('inv', async () => setInvites((await api(`/groups/${c.id}/invites`)).invites));
  const createInvite = (hours) => run('inv', async () => { const { invite } = await api(`/groups/${c.id}/invites`, { method: 'POST', body: { expiresInHours: hours } }); setFresh({ ...invite, url: `${window.location.origin}${invite.path}` }); setCopied(false); setInvites((await api(`/groups/${c.id}/invites`)).invites); });
  const revoke = (id) => run('inv', async () => { await api(`/groups/${c.id}/invites/${id}`, { method: 'DELETE' }); setFresh(null); setInvites((await api(`/groups/${c.id}/invites`)).invites); });
  const copy = async () => { await navigator.clipboard?.writeText(fresh.url); setCopied(true); };

  const canAct = (m) => m.id !== meId && ((role === 'owner' && m.role !== 'owner') || (role === 'admin' && m.role === 'member'));
  const visible = members.filter((m) => !filter || m.displayName.toLowerCase().includes(filter.toLowerCase()) || m.username.includes(filter.toLowerCase()));
  const roleBadge = { owner: 'Owner', admin: 'Admin' };

  return (
    <aside aria-label={isGroup ? 'Group info' : 'Contact info'} className="absolute inset-0 z-20 flex flex-col overflow-y-auto bg-bg md:left-auto md:w-96 md:border-l md:border-line">
      <div className="flex items-center gap-2 border-b border-line bg-surface p-3">
        <button onClick={onClose} aria-label="Close info" className="rounded-lg px-2 py-1.5 hover:bg-bg">✕</button>
        <h2 className="font-semibold">{isGroup ? 'Group info' : 'Contact info'}</h2>
      </div>
      {error && <p role="alert" className="bg-surface px-4 py-2 text-sm text-danger">{error}</p>}

      <div className="flex flex-col items-center gap-2 bg-surface px-4 py-5 text-center">
        <Avatar name={c.title} mediaId={c.avatarId} size="h-24 w-24 text-3xl" />
        {canEditInfo && (
          <>
            <button onClick={() => photo.current.click()} disabled={busy === 'photo'} className="text-sm font-medium text-brand">{busy === 'photo' ? 'Uploading…' : 'Change photo'}</button>
            <input ref={photo} type="file" hidden accept="image/jpeg,image/png,image/webp" onChange={(e) => { if (e.target.files[0]) changePhoto(e.target.files[0]); e.target.value = ''; }} />
          </>
        )}
        {canEditInfo ? (
          <div className="w-full space-y-2 text-left">
            <label htmlFor="g-name" className="sr-only">Group name</label>
            <input id="g-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} className="min-h-10 w-full rounded-xl border border-line bg-bg px-3 text-center font-semibold outline-none focus:border-brand" />
            <label htmlFor="g-desc" className="sr-only">Description</label>
            <textarea id="g-desc" value={desc} onChange={(e) => setDesc(e.target.value)} maxLength={500} rows={2} placeholder="Add a description" className="w-full rounded-xl border border-line bg-bg px-3 py-2 text-sm outline-none focus:border-brand" />
            <Button onClick={saveInfo} loading={busy === 'info'} disabled={!name.trim() || (name.trim() === c.title && desc.trim() === (c.group.description ?? ''))} className="w-full">Save</Button>
          </div>
        ) : (
          <>
            <h3 className="text-xl font-semibold">{c.title}</h3>
            {isGroup && <p className="text-sm text-muted">{c.group.description || 'No description'}</p>}
            {!isGroup && <p className="text-sm text-muted">@{c.peer.username}{c.peer.about ? ` · ${c.peer.about}` : ''}</p>}
          </>
        )}
        {isGroup && <p className="text-xs text-muted">{c.group.memberCount} members</p>}
      </div>

      <Section title="Notifications">
        <div role="radiogroup" aria-label="Mute notifications" className="flex flex-wrap gap-1.5">
          {MUTES.map(([val, label]) => {
            const on = val === 'off' ? !c.mutedUntil : false;
            return <button key={val} role="radio" aria-checked={on} disabled={busy === 'mute'} onClick={() => mute(val)} className={`rounded-full border px-3 py-1.5 text-sm ${on ? 'border-brand bg-brand text-brand-ink' : 'border-line bg-surface'} disabled:opacity-60`}>{label}</button>;
          })}
        </div>
        <p className="mt-2 text-xs text-muted">{c.mutedUntil ? `Muted until ${new Date(c.mutedUntil).getFullYear() > new Date().getFullYear() + 50 ? 'you unmute it' : new Date(c.mutedUntil).toLocaleString()}. You won't get push notifications from this chat.` : 'Mute stops push notifications from this chat.'}</p>
      </Section>

      <Section title="Disappearing messages">
        <div role="radiogroup" aria-label="Disappearing messages" className="flex flex-wrap gap-1.5">
          {OPTIONS.map(([sec, label]) => (
            <button key={sec} role="radio" aria-checked={c.disappearingSeconds === sec} disabled={!canDisappear || busy === 'dis'} onClick={() => setDisappearing(sec)}
              className={`rounded-full border px-3 py-1.5 text-sm ${c.disappearingSeconds === sec ? 'border-brand bg-brand text-brand-ink' : 'border-line bg-surface'} disabled:opacity-60`}>{label}</button>
          ))}
        </div>
        <p className="mt-2 text-xs text-muted">{c.disappearingSeconds ? `New messages disappear after ${DURATIONS[c.disappearingSeconds]}.` : 'New messages stay until deleted.'}{!canDisappear && ' Only admins can change this.'} Disappearing messages don't stop screenshots or copies.</p>
      </Section>

      {isGroup && admin && (
        <Section title="Group settings">
          <ul className="space-y-2">
            {SETTINGS.map(([key, label]) => (
              <li key={key} className="flex items-center justify-between gap-3 text-sm">
                <label htmlFor={`s-${key}`}>{label}</label>
                <input id={`s-${key}`} type="checkbox" checked={!!c.group.settings[key]} disabled={busy === key} onChange={(e) => setting(key, e.target.checked)} className="h-5 w-5 accent-[var(--brand)]" />
              </li>
            ))}
          </ul>
        </Section>
      )}

      {isGroup && (
        <Section title={`Members (${members.length})`}>
          {canAdd && !adding && <Button variant="ghost" onClick={() => setAdding(true)} className="mb-3 w-full">Add members</Button>}
          {adding && (
            <div className="mb-3 rounded-xl border border-line bg-surface p-3">
              <UserPicker selected={picked} exclude={members.map((m) => m.id)} onToggle={(u) => setPicked((p) => (p.some((x) => x.id === u.id) ? p.filter((x) => x.id !== u.id) : [...p, u]))} />
              <div className="mt-3 flex gap-2"><Button variant="ghost" onClick={() => { setAdding(false); setPicked([]); }}>Cancel</Button><Button onClick={addMembers} loading={busy === 'add'} disabled={!picked.length} className="flex-1">Add {picked.length || ''}</Button></div>
            </div>
          )}
          {members.length > 8 && <input value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Search members" placeholder="Search members" className="mb-2 min-h-9 w-full rounded-lg border border-line bg-surface px-3 text-sm outline-none focus:border-brand" />}
          <ul className="divide-y divide-line">
            {visible.map((m) => (
              <li key={m.id} className="flex items-center gap-3 py-2">
                <Avatar name={m.displayName} mediaId={m.avatarId} />
                <div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold">{m.displayName}{m.id === meId ? ' (you)' : ''}</p><p className="truncate text-xs text-muted">@{m.username}</p></div>
                {roleBadge[m.role] && <span className="rounded-full bg-marigold px-2 py-0.5 text-[11px] font-semibold text-[#14142b]">{roleBadge[m.role]}</span>}
                {canAct(m) && (
                  <span className="flex gap-1 text-xs">
                    {role === 'owner' && m.role === 'admin' && <button onClick={() => setRole(m, 'member')} disabled={busy === `role${m.id}`} className="rounded-lg border border-line px-2 py-1">Demote</button>}
                    {m.role === 'member' && <button onClick={() => setRole(m, 'admin')} disabled={busy === `role${m.id}`} className="rounded-lg border border-line px-2 py-1">Make admin</button>}
                    <button onClick={() => remove(m)} disabled={busy === `rm${m.id}`} aria-label={`Remove ${m.displayName}`} className="rounded-lg border border-danger px-2 py-1 text-danger">Remove</button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </Section>
      )}

      {isGroup && admin && (
        <Section title="Invite links">
          {invites === null ? <Button variant="ghost" onClick={loadInvites} loading={busy === 'inv'} className="w-full">Manage invite links</Button> : (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-1.5">
                {[[24, '1 day'], [168, '7 days'], [720, '30 days']].map(([h, l]) => <button key={h} onClick={() => createInvite(h)} disabled={busy === 'inv'} className="rounded-full border border-line bg-surface px-3 py-1.5 text-sm">New link · {l}</button>)}
              </div>
              {fresh && (
                <div className="rounded-xl border border-brand bg-surface p-3 text-sm">
                  <p className="break-all font-mono text-xs">{fresh.url}</p>
                  <p className="mt-1 text-xs text-muted">Shown once. Anyone with the link can join until it expires or you revoke it.</p>
                  <Button onClick={copy} className="mt-2 w-full">{copied ? 'Copied' : 'Copy link'}</Button>
                </div>
              )}
              <ul className="space-y-1.5">
                {invites.length === 0 && <li className="text-sm text-muted">No active links.</li>}
                {invites.map((i) => (
                  <li key={i.id} className="flex items-center justify-between rounded-lg bg-surface px-3 py-2 text-sm">
                    <span>Expires {new Date(i.expiresAt).toLocaleDateString()} · {i.uses} joined</span>
                    <button onClick={() => revoke(i.id)} className="font-semibold text-danger">Revoke</button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Section>
      )}

      {isGroup && <div className="border-t border-line px-4 py-4"><Button variant="danger" onClick={leave} loading={busy === 'leave'} className="w-full">Leave group</Button></div>}
    </aside>
  );
}
