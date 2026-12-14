import { useState } from 'react';
import { useSelector } from 'react-redux';
import { Link, NavLink } from 'react-router-dom';
import { Avatar, Spinner } from '../common/ui.jsx';
import { formatListTime } from '../../utils/format.js';
import NewChatPanel from './NewChatPanel.jsx';
import NewGroupPanel from '../groups/NewGroupPanel.jsx';

function Row({ c, meId, typing }) {
  const lm = c.lastMessage;
  const sender = c.type === 'group' && lm && lm.kind !== 'system' && !lm.deleted ? `${lm.senderId === meId ? 'You' : lm.senderName ?? 'Someone'}: ` : lm?.senderId === meId && lm.kind !== 'system' ? 'You: ' : '';
  const preview = typing ? 'typing…' : !lm ? 'Say hello' : lm.deleted ? 'Message deleted' : `${sender}${lm.text}`;
  return (
    <NavLink to={`/app/c/${c.id}`} className={({ isActive }) => `flex items-center gap-3 rounded-xl p-3 ${isActive ? 'bg-bg' : 'hover:bg-bg'}`}>
      <span className="relative">
        <Avatar name={c.title} mediaId={c.avatarId} size="h-12 w-12" />
        {c.peer?.online && <span aria-label="Online" className="absolute bottom-0 right-0 h-3 w-3 rounded-full border-2 border-surface bg-emerald-500" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-2">
          <span className="truncate font-semibold">{c.type === 'group' && <span aria-label="Group" className="mr-1 text-muted">👥</span>}{c.title}{c.mutedUntil && <span aria-label="Muted" title="Muted" className="ml-1 text-muted">🔕</span>}</span>
          <span className="shrink-0 text-xs text-muted">{formatListTime(c.lastMessageAt)}</span>
        </span>
        <span className="flex items-center justify-between gap-2">
          <span className={`truncate text-sm ${typing ? 'text-brand' : 'text-muted'}`}>{c.disappearingSeconds ? '⏳ ' : ''}{preview}</span>
          {c.unreadCount > 0 && <span aria-label={`${c.unreadCount} unread`} className="min-w-5 shrink-0 rounded-full bg-marigold px-1.5 text-center text-xs font-bold text-[#14142b]">{c.unreadCount > 99 ? '99+' : c.unreadCount}</span>}
        </span>
      </span>
    </NavLink>
  );
}

export default function ConversationList() {
  const { conversations, order, listLoaded, listError, connected, connectionError, typing, meId } = useSelector((s) => s.chat);
  const [panel, setPanel] = useState(null); // 'chat' | 'group'
  const [filter, setFilter] = useState('');
  if (panel === 'chat') return <NewChatPanel onClose={() => setPanel(null)} />;
  if (panel === 'group') return <NewGroupPanel onClose={() => setPanel(null)} />;

  const f = filter.trim().toLowerCase();
  const shown = order.filter((id) => !f || conversations[id].title.toLowerCase().includes(f));
  const isTyping = (id) => Object.values(typing[id] ?? {}).some((u) => u > Date.now());

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between gap-2 p-4 pb-2">
        <h1 className="font-display text-2xl font-semibold">Chats</h1>
        <div className="flex gap-1.5">
          <button onClick={() => setPanel('group')} className="rounded-xl border border-line px-3 py-2 text-sm font-semibold hover:bg-bg">New group</button>
          <button onClick={() => setPanel('chat')} className="rounded-xl bg-brand px-3 py-2 text-sm font-semibold text-brand-ink">New chat</button>
        </div>
      </div>
      {order.length > 4 && (
        <div className="px-4 pb-2">
          <label htmlFor="chat-filter" className="sr-only">Search your chats and groups</label>
          <input id="chat-filter" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Search chats and groups" className="min-h-9 w-full rounded-lg border border-line bg-bg px-3 text-sm outline-none focus:border-brand" />
        </div>
      )}
      {!connected && (
        <p role="status" className="mx-4 mb-2 rounded-lg bg-bg px-3 py-2 text-xs text-muted">
          Live updates are connecting… Messages still send and new ones appear every few seconds.
          {connectionError && <> Problem: <b>{connectionError}</b>.</>} <Link to="/app/settings/diagnostics" className="font-semibold text-brand underline">Run connection check</Link>
        </p>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {!listLoaded && <div className="p-6 text-brand"><Spinner className="h-5 w-5" /></div>}
        {listError && <p role="alert" className="p-4 text-sm text-danger">{listError}</p>}
        {listLoaded && !order.length && !listError && <div className="p-6 text-center"><p className="font-semibold">No conversations yet</p><p className="mt-1 text-sm text-muted">Start one by searching for a friend's username, or create a group.</p></div>}
        {listLoaded && order.length > 0 && !shown.length && <p className="p-4 text-center text-sm text-muted">No chats match “{filter}”.</p>}
        {shown.map((id) => <Row key={id} c={conversations[id]} meId={meId} typing={isTyping(id)} />)}
      </div>
    </div>
  );
}
