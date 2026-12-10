import { useState } from 'react';
import { useSelector } from 'react-redux';
import { NavLink } from 'react-router-dom';
import { Avatar, Spinner } from '../common/ui.jsx';
import { formatListTime } from '../../utils/format.js';
import NewChatPanel from './NewChatPanel.jsx';

function Row({ c, meId, typing }) {
  const lm = c.lastMessage;
  const preview = typing ? 'typing…' : !lm ? 'Say hello' : lm.deleted ? 'Message deleted' : `${lm.senderId === meId ? 'You: ' : ''}${lm.text}`;
  return (
    <NavLink to={`/app/c/${c.id}`} className={({ isActive }) => `flex items-center gap-3 rounded-xl p-3 ${isActive ? 'bg-bg' : 'hover:bg-bg'}`}>
      <span className="relative">
        <Avatar name={c.peer.displayName || c.peer.username} size="h-12 w-12" />
        {c.peer.online && <span aria-label="Online" className="absolute bottom-0 right-0 h-3 w-3 rounded-full border-2 border-surface bg-emerald-500" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-2">
          <span className="truncate font-semibold">{c.peer.displayName}</span>
          <span className="shrink-0 text-xs text-muted">{formatListTime(c.lastMessageAt)}</span>
        </span>
        <span className="flex items-center justify-between gap-2">
          <span className={`truncate text-sm ${typing ? 'text-brand' : 'text-muted'}`}>{preview}</span>
          {c.unreadCount > 0 && <span aria-label={`${c.unreadCount} unread`} className="min-w-5 shrink-0 rounded-full bg-marigold px-1.5 text-center text-xs font-bold text-[#14142b]">{c.unreadCount > 99 ? '99+' : c.unreadCount}</span>}
        </span>
      </span>
    </NavLink>
  );
}

export default function ConversationList() {
  const { conversations, order, listLoaded, listError, connected, typing, meId } = useSelector((s) => s.chat);
  const [newChat, setNewChat] = useState(false);
  if (newChat) return <NewChatPanel onClose={() => setNewChat(false)} />;

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between p-4">
        <h1 className="font-display text-2xl font-semibold">Chats</h1>
        <button onClick={() => setNewChat(true)} className="rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-brand-ink">New chat</button>
      </div>
      {!connected && <p role="status" className="mx-4 mb-2 rounded-lg bg-bg px-3 py-2 text-xs text-muted">Connecting… messages will send when you're back online.</p>}
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {!listLoaded && <div className="p-6 text-brand"><Spinner className="h-5 w-5" /></div>}
        {listError && <p role="alert" className="p-4 text-sm text-danger">{listError}</p>}
        {listLoaded && !order.length && !listError && (
          <div className="p-6 text-center"><p className="font-semibold">No conversations yet</p><p className="mt-1 text-sm text-muted">Start one by searching for a friend's username.</p></div>
        )}
        {order.map((id) => <Row key={id} c={conversations[id]} meId={meId} typing={typing[id] > Date.now()} />)}
      </div>
    </div>
  );
}
