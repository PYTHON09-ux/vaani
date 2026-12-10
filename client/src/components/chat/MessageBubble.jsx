import { memo, useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { formatTime } from '../../utils/format.js';

const QUICK = ['👍', '❤️', '😂', '😮', '😢', '🙏'];
const EDIT_WINDOW_MS = 15 * 60_000;

const TICKS = {
  sending: { t: '…', label: 'Sending' },
  sent: { t: '✓', label: 'Sent' },
  delivered: { t: '✓✓', label: 'Delivered' },
  read: { t: '✓✓', label: 'Read', cls: 'text-marigold' },
};

function Menu({ m, mine, onReply, onEdit, onDelete, onReact, onClose }) {
  const ref = useRef(null);
  useEffect(() => {
    const away = (e) => { if (!ref.current?.contains(e.target)) onClose(); };
    const esc = (e) => e.key === 'Escape' && onClose();
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [onClose]);
  const canEdit = mine && Date.now() - new Date(m.createdAt).getTime() < EDIT_WINDOW_MS;
  const item = 'block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-bg';
  return (
    <div ref={ref} role="menu" className={`absolute top-full z-20 mt-1 w-52 rounded-xl border border-line bg-surface p-1 shadow-lg ${mine ? 'right-0' : 'left-0'}`}>
      <div className="flex justify-between px-1 py-1">
        {QUICK.map((e) => <button key={e} role="menuitem" onClick={() => { onReact(e); onClose(); }} aria-label={`React ${e}`} className="rounded-lg px-1.5 py-1 text-lg hover:bg-bg">{e}</button>)}
      </div>
      <button role="menuitem" className={item} onClick={() => { onReply(); onClose(); }}>Reply</button>
      <button role="menuitem" className={item} onClick={() => { navigator.clipboard?.writeText(m.text); onClose(); }}>Copy</button>
      {canEdit && <button role="menuitem" className={item} onClick={() => { onEdit(); onClose(); }}>Edit</button>}
      {mine && <button role="menuitem" className={`${item} text-danger`} onClick={() => { onDelete(); onClose(); }}>Delete</button>}
    </div>
  );
}

function MessageBubble({ m, mine, meId, onReply, onEdit, onDelete, onReact, onRetry }) {
  const [menu, setMenu] = useState(false);
  const tick = TICKS[m.status];
  const failed = m.status === 'failed';
  const body = (
    <div className={`group relative flex max-w-[85%] items-start gap-1 sm:max-w-[70%] ${mine ? 'ml-auto flex-row-reverse' : ''}`}>
      <div className={`min-w-0 rounded-2xl px-3.5 py-2 ${mine ? 'rounded-br-md bg-brand text-brand-ink' : 'rounded-bl-md border border-line bg-surface'} ${failed ? 'opacity-70' : ''}`}>
        {m.replyTo && (
          <div className={`mb-1.5 rounded-lg border-l-4 px-2 py-1 text-xs ${mine ? 'border-marigold bg-black/15' : 'border-brand bg-bg'}`}>
            <p className="truncate opacity-80">{m.replyTo.deleted ? 'Message deleted' : m.replyTo.text}</p>
          </div>
        )}
        {m.deleted ? <p className="text-sm italic opacity-70">This message was deleted</p> : <p className="whitespace-pre-wrap break-words text-[15px] leading-snug">{m.text}</p>}
        <p className={`mt-1 flex items-center justify-end gap-1.5 text-[11px] ${mine ? 'opacity-80' : 'text-muted'}`}>
          {m.editedAt && !m.deleted && <span>edited</span>}
          <span>{formatTime(m.createdAt)}</span>
          {mine && tick && !failed && <span aria-label={tick.label} className={tick.cls}>{tick.t}</span>}
        </p>
      </div>
      {!m.deleted && !failed && m.status !== 'sending' && (
        <button onClick={() => setMenu((v) => !v)} aria-haspopup="menu" aria-expanded={menu} aria-label="Message actions"
          className="mt-1 rounded-lg px-1.5 py-0.5 text-muted opacity-0 hover:bg-surface focus:opacity-100 group-hover:opacity-100 max-md:opacity-60">⋯</button>
      )}
      {menu && <Menu m={m} mine={mine} onClose={() => setMenu(false)} onReply={() => onReply(m)} onEdit={() => onEdit(m)} onDelete={() => onDelete(m)} onReact={(e) => onReact(m, e)} />}
    </div>
  );

  return (
    <motion.div initial={m.fresh ? { opacity: 0, y: 8 } : false} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.15 }} className="flex flex-col">
      {body}
      {m.reactions?.length > 0 && !m.deleted && (
        <div className={`-mt-1 mb-1 flex flex-wrap gap-1 ${mine ? 'justify-end pr-2' : 'pl-2'}`}>
          {m.reactions.map((r) => {
            const reacted = r.userIds.includes(meId);
            return (
              <button key={r.emoji} onClick={() => onReact(m, reacted ? null : r.emoji)} aria-pressed={reacted} aria-label={`${r.emoji} ${r.userIds.length}`}
                className={`rounded-full border px-2 py-0.5 text-xs ${reacted ? 'border-brand bg-bg' : 'border-line bg-surface'}`}>{r.emoji} {r.userIds.length}</button>
            );
          })}
        </div>
      )}
      {failed && (
        <p role="alert" className={`mt-0.5 text-xs text-danger ${mine ? 'text-right' : ''}`}>
          Not sent. <button onClick={() => onRetry(m)} className="font-semibold underline">Retry</button>
        </p>
      )}
    </motion.div>
  );
}

export default memo(MessageBubble);
