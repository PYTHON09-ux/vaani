import { useEffect, useRef, useState } from 'react';
import { emitQuiet } from '../../services/socket.js';

const MAX = 4000;

export default function Composer({ conversationId, replyTo, editing, onCancel, onSend, onSaveEdit }) {
  const [text, setText] = useState('');
  const ref = useRef(null);
  const lastTyping = useRef(0);
  const idle = useRef(null);

  useEffect(() => { setText(editing ? editing.text : ''); if (editing || replyTo) ref.current?.focus(); }, [editing, replyTo]);
  useEffect(() => { setText(''); }, [conversationId]);
  useEffect(() => () => clearTimeout(idle.current), []);
  useEffect(() => { // auto-grow up to ~6 lines
    const el = ref.current; if (!el) return;
    el.style.height = 'auto'; el.style.height = `${Math.min(el.scrollHeight, 144)}px`;
  }, [text]);

  const stopTyping = () => { clearTimeout(idle.current); if (lastTyping.current) { emitQuiet('typing:stop', { conversationId }); lastTyping.current = 0; } };
  const onChange = (e) => {
    setText(e.target.value);
    if (editing) return;
    if (Date.now() - lastTyping.current > 2500) { emitQuiet('typing:start', { conversationId }); lastTyping.current = Date.now(); }
    clearTimeout(idle.current); idle.current = setTimeout(stopTyping, 3000);
  };

  const submit = () => {
    const value = text.trim();
    if (!value || value.length > MAX) return;
    stopTyping();
    if (editing) onSaveEdit(value); else onSend(value);
    setText('');
  };

  return (
    <div className="border-t border-line bg-surface p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      {(replyTo || editing) && (
        <div className="mb-2 flex items-center justify-between rounded-lg border-l-4 border-brand bg-bg px-3 py-1.5 text-sm">
          <span className="min-w-0 truncate"><b>{editing ? 'Editing message' : 'Replying'}</b> <span className="text-muted">{(editing || replyTo).text}</span></span>
          <button onClick={onCancel} aria-label="Cancel" className="ml-2 rounded px-1.5 text-muted hover:bg-surface">✕</button>
        </div>
      )}
      <div className="flex items-end gap-2">
        <label htmlFor="composer" className="sr-only">Message</label>
        <textarea id="composer" ref={ref} rows={1} value={text} onChange={onChange} onBlur={stopTyping} maxLength={MAX} placeholder="Write a message"
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } if (e.key === 'Escape') onCancel(); }}
          className="max-h-36 min-h-11 flex-1 resize-none rounded-2xl border border-line bg-bg px-4 py-2.5 text-[15px] outline-none focus:border-brand" />
        <button onClick={submit} disabled={!text.trim()} className="min-h-11 rounded-2xl bg-brand px-5 text-sm font-semibold text-brand-ink disabled:opacity-50">{editing ? 'Save' : 'Send'}</button>
      </div>
    </div>
  );
}
