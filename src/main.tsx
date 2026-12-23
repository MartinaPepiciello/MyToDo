import { render } from 'preact';
import { useEffect, useReducer, useState } from 'preact/hooks';
import { ArrowRightLeft, CalendarClock, CheckCircle2, MoreHorizontal, Sun, Trash2, X } from 'lucide-preact';
import '@fontsource-variable/figtree';
import './styles.css';
import { addDays } from '../shared/dates.ts';
import type { Task } from '../shared/model.ts';
import { S, db, load, local, onNewDay, setSettings, settings, sync, useStore, commit } from './store.ts';
import * as A from './actions.ts';
import { IconBtn, Layers, Toasts, closeTop, layersOpen, narrow, openMenu, openModal, openPop, toast } from './ui.tsx';
import { Sidebar, SMARTS, dropList, smartShown } from './sidebar.tsx';
import { ListView } from './listview.tsx';
import { CalendarView } from './calendar.tsx';
import { SearchView } from './search.tsx';
import { Details } from './details.tsx';
import { Keys, SettingsView } from './settings.tsx';
import { Connect, Gate, Join, Locked } from './auth.tsx';
import { build, counts, prefs, reorder } from './view.ts';
import { setOnDrop } from './dnd.ts';
import { listMenu, taskMenu } from './tasks.tsx';
import { DuePicker } from './pickers.tsx';
import { closeTask, go, nav, openTask, route } from './route.ts';
import { refreshPush } from './push.ts';

const T = (id: string) => db().get(id) as Task;
setOnDrop((d, t) => {
  if (d.kind === 'list') return void dropList(d.ids[0], t);
  if (t.kind === 'list') return A.moveTo(d.ids, t.id);
  if (t.kind === 'smart') return t.id === 'important' ? A.setStar(d.ids, true) : t.id === 'due' ? A.setDue(d.ids, S.today) : A.setDay(d.ids, t.id === 'myday' ? 'today' : 'tomorrow');
  if (t.kind === 'day') return A.setDue(d.ids, t.id);
  if (t.kind === 'step') { // reorder among the siblings of the step it was dropped on
    const s = T(t.id), me = T(d.ids[0]); let up: Task | undefined = s; while (up) { if (up.id === me.id) return; up = up.parent ? T(up.parent) : undefined; }
    const sib = db().kids(s.parent!), i = sib.filter(x => x.id !== me.id).findIndex(x => x.id === s.id) + (t.pos === 'after' ? 1 : 0), rest = sib.filter(x => x.id !== me.id), lo = rest[i - 1]?.order, hi = rest[i]?.order;
    return void commit([{ id: me.id, type: 'task', f: { parent: s.parent, order: lo == null ? (hi ?? 1) - 1 : hi == null ? lo + 1 : (lo + hi) / 2 } }], 'Step moved');
  }
  const v = route.view, out = build(v), g = t.kind === 'group-row' ? out.groups.find(x => x.key === t.id) : out.groups.find(x => x.tasks.some(y => y.id === t.id)); if (!g) return;
  const from = new Map(out.groups.flatMap(x => x.tasks.map(y => [y.id, x.key]))), manual = prefs(v).sort === 'manual', row = g.tasks, i = row.findIndex(x => x.id === t.id), rest = row.filter(x => !d.ids.includes(x.id));
  const before = t.kind === 'group-row' ? null : t.pos === 'before' ? t.id : rest[rest.findIndex(x => x.id === row[i].id) + 1]?.id ?? null, pos = manual ? reorder(v, row, d.ids, before) : new Map(), ops = new Map<string, any>();
  for (const [id, f] of pos) ops.set(id, f);
  for (const id of d.ids) if (from.get(id) !== g.key && g.set) ops.set(id, { ...ops.get(id), ...g.set(T(id)) });
  if (!ops.size) return toast('This list is sorted automatically. Remove the sorting to arrange it by hand.');
  commit([...ops].filter(([, f]) => Object.keys(f).length).map(([id, f]) => ({ id, type: 'task', f })), 'Tasks rearranged');
});

/* ---------- keyboard ---------- */
const rows = () => [...document.querySelectorAll<HTMLElement>('.main [data-task]')];
const flat = () => rows().map(r => r.dataset.task!);
function keys(e: KeyboardEvent, side: () => void) {
  const el = e.target as HTMLElement, typing = el.closest('input,textarea,select,[contenteditable]'), mod = e.ctrlKey || e.metaKey, k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (layersOpen()) { if (k === 'Escape') closeTop(); return; }
  if (mod && k === 'k') { e.preventDefault(); return nav('search'); }
  if (typing) return;
  if (mod && k === 'z') { e.preventDefault(); return A.undo(); }
  if (mod && k === 'a' && rows().length) { e.preventDefault(); flat().forEach(i => A.sel.ids.add(i)); return A.commitView(); }
  if (mod) return;
  const focus = el.closest<HTMLElement>('[data-task]'), one = focus?.dataset.task || route.task || undefined, ids = A.sel.ids.size ? [...A.sel.ids].filter(i => T(i) && !T(i).del) : one && T(one) ? [one] : [];
  if (e.altKey && (k === 'ArrowUp' || k === 'ArrowDown') && one && prefs(route.view).sort === 'manual') {
    const g = build(route.view).groups.find(x => x.tasks.some(t => t.id === one)); if (!g) return; e.preventDefault(); const i = g.tasks.findIndex(t => t.id === one), j = k === 'ArrowUp' ? i - 1 : i + 2; if (j < 0 || j > g.tasks.length) return;
    commit([...reorder(route.view, g.tasks, [one], g.tasks[j]?.id ?? null)].map(([id, f]) => ({ id, type: 'task', f })), 'Task moved'); return void setTimeout(() => document.querySelector<HTMLElement>(`.main [data-task="${CSS.escape(one)}"]`)?.focus());
  }
  if (e.altKey) return;
  const btn = el.closest('button,a,[role=textbox]');
  if (k === 'ArrowDown' || k === 'ArrowUp') { const r = rows(); if (!r.length) return; e.preventDefault(); const i = one ? r.findIndex(x => x.dataset.task === one) : -1, n = r[Math.max(0, Math.min(r.length - 1, i < 0 ? 0 : i + (k === 'ArrowDown' ? 1 : -1)))]; n.focus(); n.scrollIntoView({ block: 'nearest' }); if (route.task && !narrow()) openTask(n.dataset.task!); return; }
  if (k === 'Escape') { if (A.sel.ids.size) A.clearSel(); else if (route.task) closeTask(); return; }
  if (k === 'n') { e.preventDefault(); const a = document.getElementById('addtask') || document.querySelector<HTMLElement>('.addbar input'); if (a) a.focus(); else nav('myday?add=1'); return; }
  if (k === '/') { e.preventDefault(); return nav('search'); }
  if (k === '?') return void openModal('Keyboard shortcuts', () => <Keys />);
  if (k === '[') return side();
  if (/^[1-9]$/.test(k)) { const n = counts(), l = SMARTS.filter(([v]) => smartShown(v, n)); if (l[Number(k) - 1]) go(l[Number(k) - 1][0]); return; }
  if (!ids.length) return;
  const anchor = focus || document.querySelector<HTMLElement>(`[data-task="${CSS.escape(ids[0])}"]`) || document.body;
  if (k === ' ' && !btn) { e.preventDefault(); const i = rows().indexOf(focus!); A.setDone(ids, !ids.every(i => T(i).done)); setTimeout(() => { if (!document.activeElement?.closest('[data-task]')) rows()[Math.min(i, rows().length - 1)]?.focus(); }); }
  else if (k === 'Enter' && !btn && one) { e.preventDefault(); openTask(one); }
  else if (k === 's') A.setStar(ids, !ids.every(i => T(i).star)); else if (k === 'm') A.setDay(ids, ids.every(i => A.isInDay(T(i), S.today)) ? null : 'today'); else if (k === 't') A.setDue(ids, S.today); else if (k === 'w') A.setDue(ids, addDays(S.today, 1));
  else if (k === 'd') { e.preventDefault(); openPop(anchor, c => <DuePicker due={T(ids[0]).due} time={T(ids[0]).dueTime} close={c} set={(d, t) => A.setDue(ids, d, t)} />, 'Due date'); }
  else if (k === 'x' && one) { if (A.sel.ids.has(one)) A.sel.ids.delete(one); else A.sel.ids.add(one); A.sel.anchor = one; A.commitView(); }
  else if (k === 'Delete' || k === 'Backspace') { e.preventDefault(); void A.del(ids); }
}
function SelBar() {
  const ids = [...A.sel.ids].filter(i => T(i) && !T(i).del); if (!ids.length) return null; const end = (f: () => void) => () => { f(); A.clearSel(); }, done = ids.every(i => T(i).done);
  return <div class="selbar" role="toolbar" aria-label="Selected tasks"><IconBtn icon={X} label="Clear selection" onClick={() => A.clearSel()} /><b class="grow">{ids.length} selected</b><IconBtn icon={CheckCircle2} label={done ? 'Reopen' : 'Complete'} onClick={end(() => A.setDone(ids, !done))} /><IconBtn icon={Sun} label="Add to My Day" onClick={end(() => A.setDay(ids, 'today'))} /><IconBtn icon={CalendarClock} label="Set due date" onClick={(e: any) => { openPop(e.currentTarget, c => <DuePicker close={c} set={(d, t) => { A.setDue(ids, d, t || undefined); A.clearSel(); }} clear="" />, 'Due date'); }} /><IconBtn icon={ArrowRightLeft} label="Move to…" onClick={(e: any) => openMenu(e.currentTarget, listMenu(l => end(() => A.moveTo(ids, l))()), 'Move to')} /><IconBtn icon={Trash2} label="Delete" onClick={() => void A.del(ids)} /><IconBtn icon={MoreHorizontal} label="More actions" onClick={(e: any) => { const el = e.currentTarget; openMenu(el, taskMenu(ids, () => el), `${ids.length} tasks`); }} /></div>;
}
function Resizer({ k, min, max, dir }: { k: string; min: number; max: number; dir: 1 | -1 }) {
  const w = () => local.get(k, k === 'sideW' ? 290 : 370), put = (n: number) => local.set(k, Math.round(Math.max(min, Math.min(max, n))));
  return <div class="resizer" role="separator" aria-orientation="vertical" aria-label="Resize" tabIndex={0} onKeyDown={e => { const d = e.key === 'ArrowLeft' ? -16 : e.key === 'ArrowRight' ? 16 : 0; if (d) { e.preventDefault(); e.stopPropagation(); put(w() + d * dir); } }} onPointerDown={e => { e.preventDefault(); const x = e.clientX, w0 = w(), mv = (m: PointerEvent) => put(w0 + (m.clientX - x) * dir); addEventListener('pointermove', mv); addEventListener('pointerup', () => removeEventListener('pointermove', mv), { once: true }); }} />;
}
let lastView = '';
function App() {
  useStore(); const [, redraw] = useReducer<number, void>(x => x + 1, 0), [, resized] = useState(false), showSide = local.get('sideOpen', true), phone = narrow(), v = route.view;
  useEffect(() => { A.setCommitView(() => redraw()); const mq = matchMedia('(max-width: 760px)'), f = () => resized(mq.matches), kd = (e: KeyboardEvent) => keys(e, () => local.set('sideOpen', !local.get('sideOpen', true))); mq.addEventListener('change', f); document.addEventListener('keydown', kd); return () => { mq.removeEventListener('change', f); document.removeEventListener('keydown', kd); }; }, []);
  if (lastView !== v) { lastView = v; A.sel.ids.clear(); }
  const c = settings(), mode = c.appearance;
  useEffect(() => { if (S.ready) try { localStorage.setItem('appearance', mode); } catch { /* blocked */ } const mq = matchMedia('(prefers-color-scheme: dark)'), f = () => { const d = mode === 'dark' || (mode === 'system' && mq.matches); document.documentElement.dataset.mode = d ? 'dark' : 'light'; document.querySelector('meta[name=theme-color]')!.setAttribute('content', d ? '#0F1B17' : '#EAF3EF'); }; f(); mq.addEventListener('change', f); return () => mq.removeEventListener('change', f); }, [mode, S.ready]);
  useEffect(() => { document.title = 'My ToDo'; if (S.me && 'setAppBadge' in navigator) { const n = counts(), b = c.badge === 'off' ? 0 : c.badge === 'due' ? (n.due || 0) + (n.late || 0) : n.myday || 0; void (b ? navigator.setAppBadge(b) : navigator.clearAppBadge()).catch(() => {}); } });
  useEffect(() => { if (!S.ready) return; const tz = Intl.DateTimeFormat().resolvedOptions().timeZone; if (tz && settings().tz !== tz) setSettings({ tz }); A.rollOverdue(); void refreshPush(); }, [S.ready]);
  const join = v.match(/^join\/(\w+)$/)?.[1];
  if (!S.me) return <><Gate invite={join} setup={v.match(/^setup\/(\w+)$/)?.[1]} /><Layers /><Toasts /></>;
  if (local.get('locked', false)) return <><Locked /><Layers /><Toasts /></>;
  if (v.startsWith('setup/')) { nav('myday', true); return null; }
  if (join) return <><Join token={join} /><Toasts /></>;
  if (v === 'connect') return <><Connect q={route.q} /><Layers /><Toasts /></>;
  const open = !phone && !showSide ? () => local.set('sideOpen', true) : undefined, main = v === 'settings' ? <SettingsView /> : v === 'search' ? <SearchView /> : v === 'calendar' ? <CalendarView openSide={open} /> : <ListView v={v} openSide={open} />;
  return <div class={`app ${phone ? 'phone' : ''}`} style={{ '--side': local.get('sideW', 290) + 'px', '--det': local.get('detW', 370) + 'px' }}><div class="panes">
    {phone ? route.task ? <div class="scroll dpane"><Details key={route.task} id={route.task} /></div> : v === 'home' ? <Sidebar /> : main : <>{showSide && <><Sidebar toggle={() => local.set('sideOpen', false)} /><Resizer k="sideW" min={220} max={460} dir={1} /></>}{main}{route.task && v !== 'settings' && <><Resizer k="detW" min={300} max={640} dir={-1} /><aside class="scroll dpane"><Details key={route.task} id={route.task} /></aside></>}</>}
  </div><SelBar /><Layers /><Toasts /></div>;
}
onNewDay.add(() => A.rollOverdue());
if (S.me) void load(S.me);
render(<App />, document.getElementById('app')!);

/* ---------- offline app and updates ---------- */
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  let mine = false; navigator.serviceWorker.addEventListener('controllerchange', () => { if (mine) location.reload(); });
  navigator.serviceWorker.addEventListener('message', e => { if (e.data?.go) nav(e.data.go); });
  addEventListener('load', async () => {
    const r = await navigator.serviceWorker.register('/sw.js'), apply = () => { mine = true; r.waiting?.postMessage('update'); };
    if (r.waiting && navigator.serviceWorker.controller) return apply(); // just opened: update before you start typing
    r.addEventListener('updatefound', () => { const w = r.installing; w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) toast('A new version is ready.', { action: { label: 'Refresh', run: apply } }); }); });
    setInterval(() => void r.update().catch(() => {}), 36e5);
  });
}
