// Building blocks: icons, menus, popovers, dialogs and toasts.
import { type ComponentChildren, type FunctionComponent } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { ChevronLeft, ChevronRight, Check, X } from 'lucide-preact';
import { undo } from './actions.ts';

export type Icon = FunctionComponent<any>;
export const narrow = () => matchMedia('(max-width: 760px)').matches;
export interface MenuItem { label: string; icon?: Icon | string; swatch?: string; onClick?: () => void; sub?: () => Menu; danger?: boolean; checked?: boolean; hint?: string; disabled?: boolean }
export type Menu = (MenuItem | '-' | null | false | undefined)[];
type At = { x: number; y: number } | HTMLElement | DOMRect;
interface Layer { id: number; kind: 'menu' | 'pop' | 'modal'; at?: At; menu?: Menu; title?: string; render?: (close: () => void) => ComponentChildren; onClose?: () => void; back: Element | null; wide?: boolean }

let layers: Layer[] = [], n = 0, redraw = () => {};
const push = (l: Omit<Layer, 'id' | 'back'>) => { const id = ++n; layers = [...layers, { ...l, id, back: document.activeElement }]; redraw(); return () => close(id); };
function close(id: number) {
  const l = layers.find(x => x.id === id); if (!l) return;
  const i = layers.indexOf(l); layers = layers.slice(0, i); redraw();
  if (l.back instanceof HTMLElement && l.back.isConnected && !narrow()) l.back.focus({ preventScroll: true });
  l.onClose?.();
}
export const layersOpen = () => layers.length > 0;
export const closeTop = () => { const l = layers.at(-1); if (l) close(l.id); return !!l; };
export const openMenu = (at: At, menu: Menu, title?: string) => push({ kind: 'menu', at, menu, title });
export const openPop = (at: At, render: (close: () => void) => ComponentChildren, title?: string) => push({ kind: 'pop', at, render, title });
export const openModal = (title: string, render: (close: () => void) => ComponentChildren, o: { onClose?: () => void; wide?: boolean } = {}) => push({ kind: 'modal', title, render, ...o });
export function confirmBox(title: string, body: string, ok = 'Delete', danger = true): Promise<boolean> {
  return new Promise(done => { let yes = false; openModal(title, c => <><p class="soft">{body}</p><div class="row end"><button class="btn" onClick={c}>Cancel</button><button autofocus class={`btn ${danger ? 'danger' : 'primary'}`} onClick={() => { yes = true; c(); }}>{ok}</button></div></>, { onClose: () => done(yes) }); });
}
export function promptBox(title: string, value = '', ok = 'Save', placeholder = ''): Promise<string | null> {
  return new Promise(done => { let out: string | null = null; openModal(title, c => <PromptForm {...{ value, ok, placeholder }} cancel={c} done={v => { out = v; c(); }} />, { onClose: () => done(out) }); });
}
function PromptForm(p: { value: string; ok: string; placeholder: string; cancel: () => void; done: (v: string) => void }) {
  const [v, set] = useState(p.value);
  return <form onSubmit={e => { e.preventDefault(); if (v.trim()) p.done(v.trim()); }}><input autofocus class="field" value={v} placeholder={p.placeholder} aria-label={p.placeholder || 'Name'} onInput={e => set(e.currentTarget.value)} onFocus={e => e.currentTarget.select()} /><div class="row end"><button type="button" class="btn" onClick={p.cancel}>Cancel</button><button class="btn primary" disabled={!v.trim()}>{p.ok}</button></div></form>;
}

export function Layers() {
  const [, f] = useState(0);
  useEffect(() => { redraw = () => f(x => x + 1); redraw(); }, []);
  return <>{layers.map(l => <LayerView key={l.id} l={l} close={() => close(l.id)} />)}</>;
}
function LayerView({ l, close }: { l: Layer; close: () => void }) {
  const box = useRef<HTMLDivElement>(null), [stack, setStack] = useState<{ menu: Menu; title?: string }[]>(l.menu ? [{ menu: l.menu, title: l.title }] : []);
  const modal = l.kind === 'modal', sheet = !modal && narrow();
  const [size, setSize] = useState(0);
  useLayoutEffect(() => {
    const el = box.current!; if (modal || sheet) return;
    const place = () => {
      const a = l.at!, r = a instanceof HTMLElement ? a.getBoundingClientRect() : 'width' in a ? a : new DOMRect(a.x, a.y, 0, 0), w = el.offsetWidth, h = el.offsetHeight, W = innerWidth, H = innerHeight;
      let x = r.left, y = r.bottom + 4;
      if (x + w > W - 8) x = Math.max(8, (r.width ? r.right : r.left) - w);
      if (y + h > H - 8) y = r.top - h - 4 > 8 ? r.top - h - 4 : Math.max(8, H - h - 8);
      el.style.left = x + 'px'; el.style.top = y + 'px';
    };
    place(); const o = new ResizeObserver(place); o.observe(el); return () => o.disconnect();
  }, [stack, size]);
  useEffect(() => { const el = box.current!; (el.querySelector<HTMLElement>('[autofocus]') || (l.kind === 'menu' && !sheet ? el.querySelector<HTMLElement>('[role^=menuitem]') : null) || el).focus({ preventScroll: true }); void setSize; }, [stack]);
  const keys = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (stack.length > 1) setStack(stack.slice(0, -1)); else close(); return; }
    const els = [...box.current!.querySelectorAll<HTMLElement>(l.kind === 'menu' ? '[role^=menuitem]:not([disabled])' : 'button:not([disabled]),input,select,textarea,a[href],[tabindex="0"]')].filter(x => x.offsetParent), i = els.indexOf(document.activeElement as HTMLElement);
    if (l.kind === 'menu' && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) { e.preventDefault(); els[e.key === 'Home' ? 0 : e.key === 'End' ? els.length - 1 : (i + (e.key === 'ArrowDown' ? 1 : -1) + els.length) % els.length]?.focus(); }
    if (l.kind === 'menu' && e.key === 'ArrowLeft' && stack.length > 1) setStack(stack.slice(0, -1));
    if (l.kind === 'menu' && e.key === 'ArrowRight' && (document.activeElement as HTMLElement)?.dataset.sub) (document.activeElement as HTMLElement).click();
    if (e.key === 'Tab' && els.length) { if (e.shiftKey && i <= 0) { e.preventDefault(); els.at(-1)!.focus(); } else if (!e.shiftKey && i === els.length - 1) { e.preventDefault(); els[0].focus(); } }
    e.stopPropagation();
  };
  const cur = stack.at(-1), title = cur?.title ?? l.title;
  const down = useRef(false);
  return <div class={`veil ${modal || sheet ? 'dim' : ''}`} onPointerDown={e => { down.current = e.target === e.currentTarget; }} onClick={e => { if (e.target === e.currentTarget && down.current) close(); }} onContextMenu={e => { if (e.target === e.currentTarget) { e.preventDefault(); close(); } }}>
    <div ref={box} class={`${modal ? 'modal' : sheet ? 'sheet' : 'pop'} ${l.wide ? 'wide' : ''}`} role={l.kind === 'menu' ? 'menu' : 'dialog'} aria-modal="true" aria-label={title || undefined} tabIndex={-1} onKeyDown={keys}>
      {(modal || (sheet && title) || stack.length > 1) && <div class="lhead">{stack.length > 1 && <button class="ib" aria-label="Back" onClick={() => setStack(stack.slice(0, -1))}><ChevronLeft /></button>}<h2>{title}</h2>{modal && <button class="ib" aria-label="Close" onClick={close}><X /></button>}</div>}
      {cur ? <div class="menu">{tidy(cur.menu).map((m, i) => m === '-' ? <hr key={i} /> : <button key={i} role={m.checked == null ? 'menuitem' : 'menuitemcheckbox'} aria-checked={m.checked} class={m.danger ? 'mi red' : 'mi'} disabled={m.disabled} data-sub={m.sub ? '1' : undefined} onClick={() => { if (m.sub) return setStack([...stack, { menu: m.sub(), title: m.label }]); close(); m.onClick?.(); }}>
        <span class="mic">{m.swatch ? <i class="dot" style={{ background: m.swatch }} /> : typeof m.icon === 'string' ? m.icon : m.icon ? <m.icon /> : null}</span><span class="grow">{m.label}</span>{m.hint && <kbd>{m.hint}</kbd>}{m.checked && <Check class="tick" />}{m.sub && <ChevronRight class="tick" />}</button>)}</div> : <div class="lbody">{l.render!(close)}</div>}
    </div>
  </div>;
}
const tidy = (m: Menu) => (m.filter(Boolean) as (MenuItem | '-')[]).filter((x, i, a) => x !== '-' || (i > 0 && i < a.length - 1 && a[i - 1] !== '-'));

/* ---------- toasts ---------- */
interface Toast { id: number; text: string; undo?: boolean; action?: { label: string; run: () => void }; bad?: boolean }
let toastNow: Toast | null = null, toastTimer: any, drawToast = () => {};
export function toast(text: string, o: Omit<Toast, 'id' | 'text'> = {}) { toastNow = { id: ++n, text, ...o }; drawToast(); clearTimeout(toastTimer); toastTimer = setTimeout(() => { toastNow = null; drawToast(); }, o.undo || o.action ? 7000 : 4000); }
export const oops = (e: unknown) => toast(e instanceof Error ? (e.name === 'TypeError' || e.name === 'TimeoutError' ? 'This needs an internet connection.' : e.message) : 'Something went wrong.', { bad: true });
export function Toasts() {
  const [, f] = useState(0); useEffect(() => { drawToast = () => f(x => x + 1); }, []);
  const t = toastNow;
  return <div class="toasts" role="status" aria-live="polite">{t && <div key={t.id} class={t.bad ? 'toast bad' : 'toast'}><span>{t.text}</span>{t.undo && <button onClick={() => { toastNow = null; f(x => x + 1); undo(); }}>Undo</button>}{t.action && <button onClick={() => { t.action!.run(); toastNow = null; f(x => x + 1); }}>{t.action.label}</button>}</div>}</div>;
}

export function IconBtn({ icon: I, label, on, ...p }: { icon: Icon; label: string; on?: boolean; [k: string]: any }) { return <button type="button" {...p} class={`ib ${on ? 'on' : ''} ${p.class || ''}`} aria-label={label} title={label} aria-pressed={on}><I /></button>; }
export function Switch({ on, set, label, hint }: { on: boolean; set: (v: boolean) => void; label: string; hint?: string }) {
  return <label class="set"><span class="grow"><span>{label}</span>{hint && <small>{hint}</small>}</span><input type="checkbox" role="switch" class="switch" checked={on} onChange={e => set(e.currentTarget.checked)} /></label>;
}
export function Pick<T extends string | number>({ label, hint, value, options, set }: { label: string; hint?: string; value: T; options: [T, string][]; set: (v: T) => void }) {
  return <label class="set"><span class="grow"><span>{label}</span>{hint && <small>{hint}</small>}</span><select class="field small" value={String(value)} onChange={e => { const v = e.currentTarget.value; set((typeof value === 'number' ? Number(v) : v) as T); }}>{options.map(([v, l]) => <option key={v} value={String(v)}>{l}</option>)}</select></label>;
}
const LINK = /((?:https?:\/\/|www\.)[^\s<>"]*[^\s<>".,;:!?)\]'’])/gi;
export const hasLink = (s: string) => s.search(LINK) >= 0;
/** Text with its web addresses made clickable. */
export const Linked = ({ text }: { text: string }) => <>{text.split(LINK).map((x, i) => i % 2 ? <a key={i} href={/^www/i.test(x) ? 'https://' + x : x} target="_blank" rel="noopener noreferrer" draggable={false} onClick={e => e.stopPropagation()} onDblClick={e => e.stopPropagation()}>{x}</a> : x)}</>;
/** Text that saves when you leave it (or press Enter), so half-typed words never sync. */
export function EditText({ value, save, multi, label, cls = '', placeholder, onEnter, done, escUndo }: { escUndo?: boolean; value: string; save: (v: string) => void; multi?: boolean; label: string; cls?: string; placeholder?: string; onEnter?: () => void; done?: boolean }) {
  const ref = useRef<HTMLTextAreaElement>(null), last = useRef(value), dirty = useRef(false), timer = useRef<any>(0), saver = useRef(save);
  if (!dirty.current) saver.current = save;
  const fit = () => { const e = ref.current; if (e) { e.style.height = '0'; e.style.height = e.scrollHeight + 'px'; } };
  const flush = () => { clearTimeout(timer.current); const e = ref.current; if (!dirty.current || !e) return; dirty.current = false; const v = multi ? e.value.trimEnd() : e.value.replace(/\s*\n\s*/g, ' ').trim(); if (!multi && !v) { e.value = last.current; fit(); return; } if (v !== last.current) { last.current = v; saver.current(v); } };
  useLayoutEffect(() => { const e = ref.current!; if (!dirty.current && e.value !== value) e.value = value; last.current = value; fit(); }, [value]);
  useLayoutEffect(() => { const o = new ResizeObserver(() => fit()); o.observe(ref.current!.parentElement!); addEventListener('pagehide', flush); return () => { o.disconnect(); removeEventListener('pagehide', flush); flush(); }; }, []);
  return <textarea ref={ref} rows={1} class={`edit ${cls} ${done ? 'done' : ''}`} aria-label={label} placeholder={placeholder} defaultValue={value} onInput={() => { dirty.current = true; fit(); clearTimeout(timer.current); if (multi) timer.current = setTimeout(flush, 1500); }} onBlur={flush}
    onKeyDown={e => { if (e.key === 'Enter' && !multi) { e.preventDefault(); flush(); onEnter ? onEnter() : e.currentTarget.blur(); } if (e.key === 'Escape') { e.stopPropagation(); if (escUndo) { dirty.current = false; e.currentTarget.value = last.current; } e.currentTarget.blur(); } }} />;
}
