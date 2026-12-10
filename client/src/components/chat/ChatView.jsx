import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { Link, Navigate, useParams } from 'react-router-dom';
import { Avatar, Spinner } from '../common/ui.jsx';
import MessageBubble from './MessageBubble.jsx';
import Composer from './Composer.jsx';
import { deleteMessage, editMessage, loadHistory, reactMessage, retrySend, sendMessage, setActive } from '../../features/chat/chatSlice.js';
import { emitAck } from '../../services/socket.js';
import { formatLastSeen } from '../../utils/format.js';

export default function ChatView() {
  const { id } = useParams();
  const dispatch = useDispatch();
  const meId = useSelector((s) => s.chat.meId);
  const listLoaded = useSelector((s) => s.chat.listLoaded);
  const convo = useSelector((s) => s.chat.conversations[id]);
  const slot = useSelector((s) => s.chat.messages[id]);
  const typing = useSelector((s) => s.chat.typing[id] > Date.now());
  const [replyTo, setReplyTo] = useState(null);
  const [editing, setEditing] = useState(null);
  const [notice, setNotice] = useState('');
  const scroller = useRef(null);
  const stick = useRef(true); // keep pinned to bottom unless the user scrolled up
  const prevHeight = useRef(0);
  const lastRead = useRef(null);
  const items = slot?.items ?? [];

  useEffect(() => {
    dispatch(setActive(id));
    dispatch(loadHistory({ conversationId: id }));
    setReplyTo(null); setEditing(null); lastRead.current = null; stick.current = true;
    return () => { dispatch(setActive(null)); };
  }, [id, dispatch]);

  // Mark incoming messages read while the chat is visible.
  const lastIncoming = [...items].reverse().find((m) => m.senderId !== meId && !m.id.startsWith('tmp_'));
  useEffect(() => {
    const mark = () => {
      if (document.visibilityState !== 'visible' || !lastIncoming) return;
      if (lastRead.current === lastIncoming.id && !(convo?.unreadCount > 0)) return;
      lastRead.current = lastIncoming.id;
      emitAck('message:read', { conversationId: id, upToMessageId: lastIncoming.id });
    };
    mark();
    document.addEventListener('visibilitychange', mark);
    return () => document.removeEventListener('visibilitychange', mark);
  }, [lastIncoming?.id, convo?.unreadCount, id]); // eslint-disable-line react-hooks/exhaustive-deps

  useLayoutEffect(() => {
    const el = scroller.current; if (!el) return;
    if (prevHeight.current) { el.scrollTop += el.scrollHeight - prevHeight.current; prevHeight.current = 0; } // keep position after prepending
    else if (stick.current) el.scrollTop = el.scrollHeight;
  }, [items.length, typing]);

  const onScroll = () => {
    const el = scroller.current;
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
    if (el.scrollTop < 80 && slot?.hasMore && !slot.loading && items.length) {
      prevHeight.current = el.scrollHeight;
      dispatch(loadHistory({ conversationId: id, before: items.find((m) => !m.id.startsWith('tmp_'))?.id }));
    }
  };

  const fail = (msg) => { setNotice(msg); setTimeout(() => setNotice(''), 4000); };
  const run = useCallback(async (thunk) => { const r = await dispatch(thunk); if (r.error) fail(r.error.message); }, [dispatch]);

  if (listLoaded && !convo) return <Navigate to="/app" replace />;
  if (!convo) return <div className="grid h-full w-full place-items-center text-brand"><Spinner className="h-6 w-6" /></div>;

  const status = typing ? 'typing…' : convo.peer.online ? 'online' : formatLastSeen(convo.peer.lastSeenAt);
  const send = (text) => { stick.current = true; dispatch(sendMessage({ conversationId: id, text, replyTo })); setReplyTo(null); };
  const saveEdit = async (text) => { const m = editing; setEditing(null); if (text !== m.text) await run(editMessage({ messageId: m.id, text })); };

  return (
    <section className="flex h-full min-w-0 flex-1 flex-col" aria-label={`Chat with ${convo.peer.displayName}`}>
      <header className="flex items-center gap-3 border-b border-line bg-surface px-3 py-2.5">
        <Link to="/app" aria-label="Back to chats" className="rounded-lg px-2 py-1.5 hover:bg-bg md:hidden">←</Link>
        <Avatar name={convo.peer.displayName || convo.peer.username} />
        <div className="min-w-0">
          <h2 className="truncate font-semibold">{convo.peer.displayName}</h2>
          <p className={`truncate text-xs ${typing ? 'text-brand' : 'text-muted'}`} aria-live="polite">{status}</p>
        </div>
      </header>

      <div ref={scroller} onScroll={onScroll} className="min-h-0 flex-1 space-y-1.5 overflow-y-auto px-3 py-4" role="log" aria-label="Messages">
        {slot?.loading && items.length > 0 && <div className="flex justify-center py-2 text-brand"><Spinner /></div>}
        {!slot?.loaded && !slot?.error && <div className="flex justify-center py-8 text-brand"><Spinner className="h-5 w-5" /></div>}
        {slot?.error && <p role="alert" className="p-4 text-center text-sm text-danger">{slot.error}</p>}
        {slot?.loaded && !items.length && <p className="py-10 text-center text-sm text-muted">No messages yet. Say hello to {convo.peer.displayName}.</p>}
        {items.map((m) => (
          <MessageBubble key={m.clientId || m.id} m={m} mine={m.senderId === meId} meId={meId}
            onReply={(x) => { setEditing(null); setReplyTo(x); }}
            onEdit={(x) => { setReplyTo(null); setEditing(x); }}
            onDelete={(x) => run(deleteMessage({ messageId: x.id }))}
            onReact={(x, emoji) => run(reactMessage({ messageId: x.id, emoji }))}
            onRetry={(x) => dispatch(retrySend({ conversationId: id, clientId: x.clientId }))} />
        ))}
        {typing && <div className="w-fit rounded-2xl border border-line bg-surface px-4 py-3" aria-hidden><span className="flex gap-1">{[0, 1, 2].map((i) => <span key={i} className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted" style={{ animationDelay: `${i * 120}ms` }} />)}</span></div>}
      </div>

      {notice && <p role="alert" className="bg-bg px-4 py-2 text-center text-sm text-danger">{notice}</p>}
      <Composer conversationId={id} replyTo={replyTo} editing={editing} onCancel={() => { setReplyTo(null); setEditing(null); }} onSend={send} onSaveEdit={saveEdit} />
    </section>
  );
}
