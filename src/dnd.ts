// Drag and drop for mouse and touch, plus swipes. Drop places are marked with data-drop="kind" data-id="...".
import { layersOpen } from './ui.tsx';

export interface Drag { kind: 'task' | 'list' | 'step'; ids: string[]; label: string }
export interface Drop { kind: string; id: string; pos: 'before' | 'after' | 'into'; el: HTMLElement }
let onDrop: (d: Drag, t: Drop) => void = () => {};
export const setOnDrop = (f: typeof onDrop) => { onDrop = f; };
const ACCEPT: Record<Drag['kind'], string[]> = { task: ['task', 'list', 'smart', 'group-row', 'day'], list: ['list', 'group'], step: ['step', 'list', 'smart'] };

let cur: { drag: Drag; ghost: HTMLElement; target: Drop | null; x: number; y: number; scroll: number } | null = null;
export const dragging = () => !!cur;
function begin(drag: Drag, x: number, y: number) {
  const ghost = document.createElement('div'); ghost.className = 'dragchip'; ghost.textContent = drag.label; document.body.append(ghost);
  document.body.classList.add('dragging', 'drag-' + drag.kind);
  const tick = () => { if (!cur) return; const box = document.elementFromPoint(cur.x, cur.y)?.closest<HTMLElement>('.scroll'); if (box) { const r = box.getBoundingClientRect(), up = cur.y - r.top, dn = r.bottom - cur.y; if (up < 56) box.scrollTop -= (56 - up) / 4; else if (dn < 56) box.scrollTop += (56 - dn) / 4; } cur.scroll = requestAnimationFrame(tick); };
  cur = { drag, ghost, target: null, x, y, scroll: requestAnimationFrame(tick) }; moveTo(x, y);
}
function moveTo(x: number, y: number) {
  if (!cur) return;
  cur.x = x; cur.y = y; cur.ghost.style.transform = `translate(${x + 12}px, ${y + 8}px)`;
  let el = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-drop]') || null;
  while (el && (!ACCEPT[cur.drag.kind].includes(el.dataset.drop!) || cur.drag.ids.includes(el.dataset.id!))) el = el.parentElement?.closest<HTMLElement>('[data-drop]') || null;
  mark(false);
  if (!el) { cur.target = null; return; }
  const r = el.getBoundingClientRect(), k = el.dataset.drop!, line = k === cur.drag.kind;
  cur.target = { kind: k, id: el.dataset.id || '', el, pos: line ? (y < r.top + r.height / 2 ? 'before' : 'after') : 'into' }; mark(true);
}
const mark = (on: boolean) => { const t = cur?.target; if (t) t.el.classList.toggle('drop-' + t.pos, on); };
function end(ok: boolean) {
  if (!cur) return;
  mark(false); cancelAnimationFrame(cur.scroll); cur.ghost.remove(); document.body.classList.remove('dragging', 'drag-' + cur.drag.kind);
  const { drag, target } = cur; cur = null;
  if (ok && target) onDrop(drag, target);
}
const swallowClick = () => { const f = (e: Event) => { e.stopPropagation(); e.preventDefault(); }; addEventListener('click', f, { capture: true, once: true }); setTimeout(() => removeEventListener('click', f, { capture: true })); };

/** Attach to onPointerDown. Mouse only: touch has its own rules below. */
export function mouseDrag(e: PointerEvent, drag: () => Drag) {
  if (e.pointerType === 'touch' || e.button !== 0 || (e.target as HTMLElement).closest('input,textarea,select,a,.nodrag')) return;
  const x0 = e.clientX, y0 = e.clientY; let on = false;
  const mv = (m: PointerEvent) => { if (!on && Math.hypot(m.clientX - x0, m.clientY - y0) > 5) { on = true; getSelection()?.removeAllRanges(); begin(drag(), m.clientX, m.clientY); } if (on) { m.preventDefault(); moveTo(m.clientX, m.clientY); } };
  const stop = (ok: boolean) => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); removeEventListener('pointercancel', no); removeEventListener('keydown', esc, true); if (on) { swallowClick(); end(ok); } };
  const up = () => stop(true), no = () => stop(false), esc = (k: KeyboardEvent) => { if (k.key === 'Escape' && on) { k.stopPropagation(); stop(false); } };
  addEventListener('pointermove', mv); addEventListener('pointerup', up); addEventListener('pointercancel', no); addEventListener('keydown', esc, true);
}
export interface TouchRules { drag: () => Drag; onHold: () => void; swipe?: (dir: 'left' | 'right') => { color: string; run: () => void } | null }
/** Touch: slide sideways to swipe; hold to select; hold and move to drag. Scrolling still works as usual. */
export function touchRow(el: HTMLElement, rules: () => TouchRules) {
  const start = (e: TouchEvent) => {
    if (e.touches.length > 1 || layersOpen() || (e.target as HTMLElement).closest('input,textarea,select')) return;
    const t0 = e.touches[0], x0 = t0.clientX, y0 = t0.clientY, r = rules(), body = el.querySelector<HTMLElement>('.slide') || el;
    let mode: '' | 'hold' | 'drag' | 'swipe' | 'off' = '', dx = 0;
    const timer = setTimeout(() => { if (!mode) { mode = 'hold'; navigator.vibrate?.(12); el.classList.add('held'); } }, 420);
    const mv = (m: TouchEvent) => {
      const p = m.touches[0]; dx = p.clientX - x0; const dy = p.clientY - y0;
      if (!mode) { if (r.swipe && Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.4) { mode = 'swipe'; clearTimeout(timer); el.classList.add('swiping'); } else if (Math.abs(dy) > 10 || Math.abs(dx) > 14) { mode = 'off'; clearTimeout(timer); } }
      if (mode === 'hold' && Math.hypot(dx, dy) > 8) { mode = 'drag'; begin(r.drag(), p.clientX, p.clientY); }
      if (mode === 'drag') { m.preventDefault(); moveTo(p.clientX, p.clientY); }
      if (mode === 'hold') m.preventDefault();
      if (mode === 'swipe') { m.preventDefault(); const a = r.swipe!(dx < 0 ? 'left' : 'right'); if (!a) dx *= 0.15; body.style.transform = `translateX(${dx}px)`; el.dataset.swipe = a ? (dx < 0 ? 'left' : 'right') : ''; el.style.setProperty('--swipe', a?.color || 'transparent'); el.classList.toggle('go', !!a && Math.abs(dx) > 88); }
    };
    const fin = (ev: TouchEvent) => {
      clearTimeout(timer); el.removeEventListener('touchmove', mv); el.removeEventListener('touchend', fin); el.removeEventListener('touchcancel', fin); el.classList.remove('held');
      if (mode === 'drag') { ev.preventDefault(); end(ev.type === 'touchend'); }
      else if (mode === 'hold') { ev.preventDefault(); if (ev.type === 'touchend') r.onHold(); }
      else if (mode === 'swipe') {
        ev.preventDefault(); const a = Math.abs(dx) > 88 && ev.type === 'touchend' ? r.swipe!(dx < 0 ? 'left' : 'right') : null;
        el.classList.remove('swiping', 'go'); body.style.transition = 'transform .18s'; body.style.transform = a ? `translateX(${dx < 0 ? -110 : 110}%)` : '';
        setTimeout(() => { body.style.transition = body.style.transform = ''; delete el.dataset.swipe; a?.run(); }, a ? 170 : 190);
      }
    };
    el.addEventListener('touchmove', mv, { passive: false }); el.addEventListener('touchend', fin); el.addEventListener('touchcancel', fin);
  };
  const ctx = (e: Event) => { if ((e as PointerEvent).pointerType === 'touch' || el.classList.contains('held')) { e.preventDefault(); e.stopPropagation(); } };
  el.addEventListener('touchstart', start, { passive: true }); el.addEventListener('contextmenu', ctx, true);
  return () => { el.removeEventListener('touchstart', start); el.removeEventListener('contextmenu', ctx, true); };
}
