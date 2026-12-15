import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { Link, Navigate, useParams } from 'react-router-dom';
import { Avatar, Spinner } from '../common/ui.jsx';
import Icon from '../common/Icon.jsx';
import MessageBubble from './MessageBubble.jsx';
import Composer from './Composer.jsx';
import InfoPanel from '../groups/InfoPanel.jsx';
import { deleteMessage, editMessage, loadDetails, loadHistory, loadPins, pinMessage, reactMessage, retrySend, sendMessage, setActive } from '../../features/chat/chatSlice.js';
import { emitAck } from '../../services/socket.js';
import { formatLastSeen } from '../../utils/format.js';
import { DURATIONS, previewOf } from '../../utils/preview.js';
import { callManager } from '../../features/calls/callManager.js';
import { useCall } from '../../features/calls/useCall.js';

const NONE = [];

function PinnedBar({ pins, canPin, onUnpin }) {
  const [open, setOpen] = useState(false);
  if (!pins.length) return null;
  return (
    <div className="border-b border-line bg-surface text-sm">
      <button onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex w-full items-center gap-2 px-4 py-2 text-left">
        <span aria-hidden>📌</span>
        <span className="min-w-0 flex-1 truncate"><b>{pins.length} pinned</b> <span className="text-muted">{previewOf(pins[0])}</span></span>
        <span aria-hidden className="text-muted">{open ? '▴' : '▾'}</span>
      </button>
      {open && (
        <ul className="max-h-48 divide-y divide-line overflow-y-auto border-t border-line">
          {pins.map((m) => (
            <li key={m.id} className="flex items-center gap-2 px-4 py-2">
              <span className="min-w-0 flex-1 truncate">{previewOf(m)}</span>
              {canPin && <button onClick={() => onUnpin(m)} className="shrink-0 text-xs font-semibold text-brand">Unpin</button>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function ChatView() {
  const { id } = useParams();
  const dispatch = useDispatch();
  const meId = useSelector((s) => s.chat.meId);
  const listLoaded = useSelector((s) => s.chat.listLoaded);
  const convo = useSelector((s) => s.chat.conversations[id]);
  const slot = useSelector((s) => s.chat.messages[id]);
  const members = useSelector((s) => s.chat.members[id]) ?? NONE;
  const pins = useSelector((s) => s.chat.pins[id]) ?? NONE;
  const typingMap = useSelector((s) => s.chat.typing[id]);
  const [replyTo, setReplyTo] = useState(null);
  const [editing, setEditing] = useState(null);
  const [notice, setNotice] = useState('');
  const [info, setInfo] = useState(false);
  const [now, setNow] = useState(Date.now());
  const call = useCall();
  const connected = useSelector((st) => st.chat.connected);
  const scroller = useRef(null);
  const stick = useRef(true);
  const prevHeight = useRef(0);
  const lastRead = useRef(null);

  // Disappearing messages vanish from the screen at their server-set expiry, even before the sweeper event arrives.
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 15_000); return () => clearInterval(t); }, []);
  const items = (slot?.items ?? NONE).filter((m) => !m.expiresAt || new Date(m.expiresAt).getTime() > now);

  useEffect(() => {
    dispatch(setActive(id));
    dispatch(loadHistory({ conversationId: id }));
    dispatch(loadDetails(id));
    dispatch(loadPins(id));
    setReplyTo(null); setEditing(null); setInfo(false); lastRead.current = null; stick.current = true;
    return () => { dispatch(setActive(null)); };
  }, [id, dispatch]);

  const lastIncoming = [...items].reverse().find((m) => m.senderId !== meId && m.type !== 'system' && !m.id.startsWith('tmp_'));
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
    if (prevHeight.current) { el.scrollTop += el.scrollHeight - prevHeight.current; prevHeight.current = 0; }
    else if (stick.current) el.scrollTop = el.scrollHeight;
  }, [items.length, typingMap]);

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

  const isGroup = convo.type === 'group';
  const role = convo.group?.myRole ?? 'member';
  const admin = role === 'owner' || role === 'admin';
  const canSend = !isGroup || !convo.group.settings.announcementOnly || admin;
  const canPin = !isGroup || admin || convo.group.settings.membersCanPin;
  const nameOf = (uid) => members.find((m) => m.id === uid)?.displayName ?? 'Someone';

  const typers = Object.entries(typingMap ?? {}).filter(([uid, until]) => until > now - 1 && uid !== meId && until > Date.now()).map(([uid]) => nameOf(uid));
  const typing = typers.length > 0;
  const status = typing ? (isGroup ? `${typers.slice(0, 2).join(', ')} ${typers.length > 1 ? 'are' : 'is'} typing…` : 'typing…')
    : isGroup ? `${convo.group.memberCount} members` : convo.peer.online ? 'online' : formatLastSeen(convo.peer.lastSeenAt);

  const send = ({ text, attachments, sticker }) => { stick.current = true; dispatch(sendMessage({ conversationId: id, text, attachments, sticker, replyTo })); setReplyTo(null); };
  const saveEdit = async (text) => { const m = editing; setEditing(null); if (text !== m.text) await run(editMessage({ messageId: m.id, text })); };
  const togglePin = (m) => run(pinMessage({ messageId: m.id, pinned: !m.pinnedAt }));

  return (
    <section className="relative flex h-full min-w-0 flex-1 flex-col" aria-label={`Chat with ${convo.title}`}>
      <header className="flex items-center gap-3 border-b border-line bg-surface px-3 py-2.5">
        <Link to="/app" aria-label="Back to chats" className="rounded-lg px-2 py-1.5 hover:bg-bg md:hidden">←</Link>
        <button onClick={() => setInfo(true)} aria-label={`${isGroup ? 'Group' : 'Contact'} info`} className="flex min-w-0 flex-1 items-center gap-3 text-left">
          <Avatar name={convo.title} mediaId={convo.avatarId} />
          <span className="min-w-0">
            <span className="block truncate font-semibold">{convo.title}</span>
            <span className={`block truncate text-xs ${typing ? 'text-brand' : 'text-muted'}`} aria-live="polite">
              {status}{convo.disappearingSeconds ? ` · ⏳ ${DURATIONS[convo.disappearingSeconds]}` : ''}
            </span>
          </span>
        </button>
        {!isGroup && (
          <span className="flex gap-1">
            {[false, true].map((video) => (
              <button key={String(video)} disabled={!connected || call.phase !== 'idle'} onClick={() => callManager.startCall({ conversationId: id, peer: convo.peer, video })}
                aria-label={`${video ? 'Video' : 'Voice'} call ${convo.title}`} title={`${video ? 'Video' : 'Voice'} call`} className="grid h-10 w-10 place-items-center rounded-xl text-brand hover:bg-bg disabled:opacity-40"><Icon name={video ? 'video' : 'phone'} className="h-5 w-5" /></button>
            ))}
          </span>
        )}
      </header>

      <PinnedBar pins={pins} canPin={canPin} onUnpin={togglePin} />

      <div ref={scroller} onScroll={onScroll} className="min-h-0 flex-1 space-y-1.5 overflow-y-auto px-3 py-4" role="log" aria-label="Messages">
        {slot?.loading && items.length > 0 && <div className="flex justify-center py-2 text-brand"><Spinner /></div>}
        {!slot?.loaded && !slot?.error && <div className="flex justify-center py-8 text-brand"><Spinner className="h-5 w-5" /></div>}
        {slot?.error && <p role="alert" className="p-4 text-center text-sm text-danger">{slot.error}</p>}
        {slot?.loaded && !items.length && <p className="py-10 text-center text-sm text-muted">No messages yet. Say hello.</p>}
        {items.map((m) => (
          <MessageBubble key={m.clientId || m.id} m={m} mine={m.senderId === meId} meId={meId} isGroup={isGroup} senderName={nameOf(m.senderId)} canPin={canPin && !m.id.startsWith('tmp_')}
            onReply={(x) => { setEditing(null); setReplyTo({ ...x, text: previewOf(x) }); }}
            onEdit={(x) => { setReplyTo(null); setEditing(x); }}
            onDelete={(x) => run(deleteMessage({ messageId: x.id }))}
            onReact={(x, emoji) => run(reactMessage({ messageId: x.id, emoji }))}
            onPin={togglePin}
            onRetry={(x) => dispatch(retrySend({ conversationId: id, clientId: x.clientId }))} />
        ))}
        {typing && <div className="w-fit rounded-2xl border border-line bg-surface px-4 py-3" aria-hidden><span className="flex gap-1">{[0, 1, 2].map((i) => <span key={i} className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted" style={{ animationDelay: `${i * 120}ms` }} />)}</span></div>}
      </div>

      {notice && <p role="alert" className="bg-bg px-4 py-2 text-center text-sm text-danger">{notice}</p>}
      {canSend
        ? <Composer conversationId={id} replyTo={replyTo} editing={editing} onCancel={() => { setReplyTo(null); setEditing(null); }} onSend={send} onSaveEdit={saveEdit} />
        : <p className="border-t border-line bg-surface p-4 text-center text-sm text-muted">Only admins can send messages in this group.</p>}
      {info && <InfoPanel conversation={convo} members={members} meId={meId} onClose={() => setInfo(false)} />}
    </section>
  );
}
