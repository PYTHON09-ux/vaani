// Placement of the minimised call window: it snaps to the nearest side edge and stays fully on screen.
export const FLOAT_MARGIN = 12;

export function snapFloat({ x, y, w, h, vw, vh, margin = FLOAT_MARGIN, top = FLOAT_MARGIN, bottom = FLOAT_MARGIN }) {
  const side = x + w / 2 < vw / 2 ? 'left' : 'right';
  const maxY = Math.max(top, vh - h - bottom);
  return { side, y: Math.round(Math.min(Math.max(y, top), maxY)) };
}

export function floatStyle(pos, size, vw, vh, margin = FLOAT_MARGIN) {
  const y = Math.min(Math.max(pos.y, margin), Math.max(margin, vh - size.h - margin)); // re-clamp after rotation/resizes
  return pos.side === 'left' ? { left: margin, top: y } : { right: margin, top: y };
}

const KEY = 'vaani-call-float';
export function loadFloatPos() {
  try { const p = JSON.parse(localStorage.getItem(KEY)); if (p && ['left', 'right'].includes(p.side) && Number.isFinite(p.y)) return p; } catch { /* default */ }
  return { side: 'right', y: 84 };
}
export function saveFloatPos(p) { try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* ignore */ } }
