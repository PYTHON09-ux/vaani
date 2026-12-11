import { useState } from 'react';

const SETS = {
  '😀': ['😀', '😃', '😄', '😁', '😆', '😅', '😂', '🤣', '😊', '😇', '🙂', '😉', '😍', '🥰', '😘', '😋', '😎', '🤩', '🥳', '😏', '😌', '😴', '🤔', '🤗', '😮', '😢', '😭', '😡', '🥺', '😱'],
  '👋': ['👍', '👎', '👏', '🙌', '🙏', '🤝', '👋', '✌️', '🤞', '👌', '🤌', '💪', '🫶', '🤙', '👀', '🧠', '💯', '🔥', '✨', '🎉', '🎊', '🏆'],
  '❤️': ['❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍', '💔', '💕', '💖', '💗', '💘', '💝'],
  '🍕': ['🍕', '🍔', '🍟', '🌮', '🥟', '🍜', '🍛', '🍚', '🍰', '🍫', '☕', '🍵', '🥤', '🍺', '🍎', '🥭', '🍌', '🍇'],
  '⚽': ['⚽', '🏏', '🏀', '🎾', '🎮', '🎧', '🎬', '📚', '✈️', '🚗', '🛺', '🏍️', '🌅', '🌧️', '⛰️', '🏖️', '🪔', '🪁'],
};

export default function EmojiPicker({ onPick }) {
  const keys = Object.keys(SETS);
  const [tab, setTab] = useState(keys[0]);
  return (
    <div role="dialog" aria-label="Emoji picker" className="absolute bottom-full left-0 z-30 mb-2 w-72 rounded-2xl border border-line bg-surface p-2 shadow-xl">
      <div className="mb-1 flex gap-1 border-b border-line pb-1">
        {keys.map((k) => <button key={k} onClick={() => setTab(k)} aria-label={`Emoji group ${k}`} aria-pressed={tab === k} className={`rounded-lg px-2 py-1 text-lg ${tab === k ? 'bg-bg' : ''}`}>{k}</button>)}
      </div>
      <div className="grid max-h-48 grid-cols-8 gap-0.5 overflow-y-auto">
        {SETS[tab].map((e) => <button key={e} onClick={() => onPick(e)} className="rounded-lg p-1 text-xl hover:bg-bg" aria-label={e}>{e}</button>)}
      </div>
    </div>
  );
}
