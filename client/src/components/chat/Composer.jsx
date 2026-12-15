import { useEffect, useRef, useState } from 'react';
import { useSelector } from 'react-redux';
import { emitQuiet } from '../../services/socket.js';
import { clearDraft, loadDraft, saveDraft } from '../../features/chat/drafts.js';
import { uploadFile } from '../../services/media.js';
import { useVoiceRecorder, MAX_VOICE_MS } from '../../hooks/useVoiceRecorder.js';
import { formatDuration, formatSize } from '../../utils/files.js';
import EmojiPicker from './EmojiPicker.jsx';
import StickerPicker from './StickerPicker.jsx';
import { Waveform } from '../media/Attachments.jsx';
import Icon from '../common/Icon.jsx';

const MAX = 4000;
const MB = 1048576;
const LIMIT = (type) => (type.startsWith('image/') ? 16 : type.startsWith('video/') ? 64 : type.startsWith('audio/') ? 16 : 50) * MB;

export default function Composer({ conversationId, replyTo, editing, onCancel, onSend, onSaveEdit }) {
  const [text, setText] = useState('');
  const [tray, setTray] = useState([]); // { key, file, progress, status, attachment, error, controller }
  const [panel, setPanel] = useState(null); // 'emoji' | 'sticker' | 'attach'
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const ref = useRef(null);
  const media = useRef(null);
  const docs = useRef(null);
  const lastTyping = useRef(0);
  const idle = useRef(null);
  const voice = useVoiceRecorder();
  const meId = useSelector((st) => st.chat.meId);
  const draftReady = useRef(false);

  const wasEditing = useRef(false);
  useEffect(() => { // editing swaps the box content; leaving edit mode restores the saved draft (replying never touches the text)
    if (editing) { setText(editing.text ?? ''); wasEditing.current = true; }
    else if (wasEditing.current) { wasEditing.current = false; loadDraft(meId, conversationId).then(setText); }
    if (editing || replyTo) ref.current?.focus();
  }, [editing, replyTo]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { // switching chats: restore that chat's unsent draft from this device
    let live = true;
    draftReady.current = false;
    setText(''); setTray((t) => { t.forEach((x) => x.controller.abort()); return []; }); setPanel(null);
    if (meId) loadDraft(meId, conversationId).then((d) => { if (live) { if (d) setText(d); draftReady.current = true; } });
    return () => { live = false; };
  }, [conversationId, meId]);
  useEffect(() => { // save as you type (debounced); never while editing an existing message
    if (!meId || editing || !draftReady.current) return undefined;
    const t = setTimeout(() => saveDraft(meId, conversationId, text), 500);
    return () => clearTimeout(t);
  }, [text, editing, meId, conversationId]);
  useEffect(() => () => clearTimeout(idle.current), []);
  useEffect(() => { const el = ref.current; if (!el) return; el.style.height = 'auto'; el.style.height = `${Math.min(el.scrollHeight, 144)}px`; }, [text]);
  useEffect(() => { if (voice.state === 'recording' && voice.elapsed >= MAX_VOICE_MS) sendVoice(); }); // eslint-disable-line react-hooks/exhaustive-deps

  const stopTyping = () => { clearTimeout(idle.current); if (lastTyping.current) { emitQuiet('typing:stop', { conversationId }); lastTyping.current = 0; } };
  const onChange = (e) => {
    setText(e.target.value);
    if (editing) return;
    if (Date.now() - lastTyping.current > 2500) { emitQuiet('typing:start', { conversationId }); lastTyping.current = Date.now(); }
    clearTimeout(idle.current); idle.current = setTimeout(stopTyping, 3000);
  };
  const flash = (m) => { setNotice(m); setTimeout(() => setNotice(''), 5000); };

  const addFiles = (fileList) => {
    setPanel(null);
    const files = [...fileList];
    if (tray.length + files.length > 10) return flash('You can attach up to 10 files.');
    for (const file of files) {
      if (file.size === 0) { flash(`${file.name} is empty.`); continue; }
      if (file.size > LIMIT(file.type)) { flash(`${file.name} is too large (limit ${Math.round(LIMIT(file.type) / MB)} MB).`); continue; }
      const key = `${file.name}-${file.size}-${Math.random().toString(36).slice(2)}`;
      const controller = new AbortController();
      setTray((t) => [...t, { key, file, progress: 0, status: 'uploading', controller }]);
      uploadFile(file, { conversationId, signal: controller.signal, onProgress: (p) => setTray((t) => t.map((x) => (x.key === key ? { ...x, progress: p } : x))) })
        .then((attachment) => setTray((t) => t.map((x) => (x.key === key ? { ...x, status: 'done', attachment, progress: 1 } : x))))
        .catch((e) => (e.cancelled ? null : setTray((t) => t.map((x) => (x.key === key ? { ...x, status: 'error', error: e.message } : x)))));
    }
  };
  const removeFromTray = (key) => setTray((t) => { t.find((x) => x.key === key)?.controller.abort(); return t.filter((x) => x.key !== key); });

  const uploading = tray.some((x) => x.status === 'uploading');
  const ready = tray.filter((x) => x.status === 'done').map((x) => x.attachment);
  const canSend = !uploading && (text.trim().length > 0 || ready.length > 0);

  const submit = () => {
    const value = text.trim();
    if (value.length > MAX) return;
    if (editing) { if (value) { stopTyping(); onSaveEdit(value); setText(''); } return; }
    if (!canSend) return;
    stopTyping();
    onSend({ text: value, attachments: ready });
    if (meId) clearDraft(meId, conversationId);
    setText(''); setTray([]); setPanel(null);
  };

  const sendVoice = async () => {
    const rec = await voice.stop();
    if (!rec) return;
    setVoiceBusy(true);
    try {
      const attachment = await uploadFile(rec.file, { conversationId, voice: true, durationMs: rec.durationMs, waveform: rec.waveform });
      onSend({ text: '', attachments: [attachment] });
    } catch (e) { flash(e.message || 'Could not send the voice message.'); }
    setVoiceBusy(false);
  };

  if (voice.state === 'recording' || voiceBusy) {
    return (
      <div className="flex items-center gap-3 border-t border-line bg-surface p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]" role="group" aria-label="Voice message">
        <button onClick={voice.cancel} disabled={voiceBusy} aria-label="Discard recording" className="grid h-10 w-10 place-items-center rounded-xl border border-line"><Icon name="x" className="h-5 w-5" /></button>
        <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-danger" aria-hidden />
        <span className="font-mono text-sm" aria-live="off">{formatDuration(voiceBusy ? 0 : voice.elapsed)}</span>
        <Waveform peaks={voice.live} className="min-w-0 flex-1 text-brand" />
        <button onClick={sendVoice} disabled={voiceBusy} className="min-h-11 rounded-2xl bg-brand px-5 text-sm font-semibold text-brand-ink">{voiceBusy ? 'Sending…' : 'Send'}</button>
      </div>
    );
  }

  const iconBtn = 'grid h-11 w-11 shrink-0 place-items-center rounded-xl text-muted hover:bg-bg hover:text-ink';
  const toggle = (name) => setPanel((p) => (p === name ? null : name));
  return (
    <div className="border-t border-line bg-surface p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      {(replyTo || editing) && (
        <div className="mb-2 flex items-center justify-between rounded-lg border-l-4 border-brand bg-bg px-3 py-1.5 text-sm">
          <span className="min-w-0 truncate"><b>{editing ? 'Editing message' : 'Replying'}</b> <span className="text-muted">{(editing || replyTo).text}</span></span>
          <button onClick={onCancel} aria-label="Cancel" className="ml-2 rounded px-1.5 text-muted hover:bg-surface">✕</button>
        </div>
      )}
      {tray.length > 0 && (
        <ul className="mb-2 flex gap-2 overflow-x-auto pb-1" aria-label="Attachments to send">
          {tray.map((x) => (
            <li key={x.key} className="relative w-40 shrink-0 rounded-xl border border-line bg-bg p-2 text-xs">
              <p className="truncate pr-5 font-medium">{x.file.name}</p>
              <p className={x.status === 'error' ? 'text-danger' : 'text-muted'}>{x.status === 'error' ? x.error : formatSize(x.file.size)}</p>
              <div className="mt-1 h-1 overflow-hidden rounded bg-line" role="progressbar" aria-valuenow={Math.round(x.progress * 100)} aria-valuemin={0} aria-valuemax={100} aria-label={`Upload progress for ${x.file.name}`}>
                <div className={`h-full ${x.status === 'error' ? 'bg-danger' : 'bg-brand'}`} style={{ width: `${Math.round(x.progress * 100)}%` }} />
              </div>
              <button onClick={() => removeFromTray(x.key)} aria-label={x.status === 'uploading' ? `Cancel upload of ${x.file.name}` : `Remove ${x.file.name}`} className="absolute right-1 top-1 rounded px-1 text-muted hover:bg-surface">✕</button>
            </li>
          ))}
        </ul>
      )}
      {(notice || voice.error) && <p role="alert" className="mb-2 text-sm text-danger">{notice || voice.error}</p>}
      <div className="relative flex items-end gap-1">
        {panel === 'emoji' && <EmojiPicker onPick={(e) => { setText((t) => t + e); ref.current?.focus(); }} />}
        {panel === 'sticker' && <StickerPicker onPick={(s) => { setPanel(null); onSend({ sticker: s }); }} />}
        {panel === 'attach' && (
          <div role="menu" className="absolute bottom-full left-0 z-30 mb-2 w-48 rounded-xl border border-line bg-surface p-1 shadow-xl">
            <button role="menuitem" onClick={() => media.current.click()} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-bg"><Icon name="video" className="h-4 w-4" /> Photos &amp; videos</button>
            <button role="menuitem" onClick={() => docs.current.click()} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-bg"><Icon name="paperclip" className="h-4 w-4" /> Document or file</button>
          </div>
        )}
        <input ref={media} type="file" hidden multiple accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime" onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
        <input ref={docs} type="file" hidden multiple onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
        {!editing && <button onClick={() => toggle('attach')} aria-label="Attach files" aria-expanded={panel === 'attach'} className={iconBtn}><Icon name="paperclip" /></button>}
        <button onClick={() => toggle('emoji')} aria-label="Emoji" aria-expanded={panel === 'emoji'} className={iconBtn}><Icon name="smile" /></button>
        {!editing && <button onClick={() => toggle('sticker')} aria-label="Stickers" aria-expanded={panel === 'sticker'} className={iconBtn}><Icon name="sticker" /></button>}
        <label htmlFor="composer" className="sr-only">Message</label>
        <textarea id="composer" ref={ref} rows={1} value={text} onChange={onChange} onBlur={stopTyping} maxLength={MAX} placeholder={tray.length ? 'Add a caption' : 'Write a message'}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } if (e.key === 'Escape') { setPanel(null); onCancel(); } }}
          className="max-h-36 min-h-11 min-w-0 flex-1 resize-none rounded-2xl border border-line bg-bg px-4 py-2.5 text-[15px] outline-none focus:border-brand" />
        {!editing && !text.trim() && tray.length === 0
          ? <button onClick={voice.start} aria-label="Record a voice message" title="Record a voice message" className="grid h-11 w-12 place-items-center rounded-2xl bg-brand text-brand-ink"><Icon name="mic" /></button>
          : <button onClick={submit} disabled={editing ? !text.trim() : !canSend} className="min-h-11 rounded-2xl bg-brand px-5 text-sm font-semibold text-brand-ink disabled:opacity-50">{editing ? 'Save' : uploading ? 'Uploading…' : 'Send'}</button>}
      </div>
    </div>
  );
}
