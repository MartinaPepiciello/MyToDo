import { useEffect, useRef } from 'preact/hooks';
import { AlarmClock, ArrowRightLeft, Ban, Calendar, CalendarClock, Check, CheckCircle2, Copy, CornerDownRight, Flag, ListPlus, ListTree, Paperclip, Palette, Repeat as RepeatI, Star, StickyNote, Sun, Sunrise, Tag, Timer, Trash2, UserRound, Workflow } from 'lucide-preact';
import { addDays } from '../shared/dates.ts';
import { MAX_DEPTH, PRIORITIES, canNest, depthOf, firstReminder, isBlocked, progressOf, stepCount, trackedMs, type Task } from '../shared/model.ts';
import { S, db, members, settings } from './store.ts';
import { dueLabel, minutes, wallLabel } from './format.ts';
import * as A from './actions.ts';
import { mouseDrag, touchRow } from './dnd.ts';
import { Linked, openMenu, openPop, narrow, promptBox, type Menu } from './ui.tsx';
import { DuePicker, TagPicker, TaskPicker, colorMenu } from './pickers.tsx';
import { openTask, route } from './route.ts';
import { themeOf, themeStyle } from './themes.tsx';

export const T = (id: string) => db().get(id) as Task;
export const listMenu = (pick: (id: string) => void, skip?: string): Menu => { const inb = A.inbox(); return [inb && inb.id !== skip && { label: inb.name, icon: '📥', onClick: () => pick(inb.id) }, ...A.myLists().filter(l => l.id !== skip).map(l => ({ label: l.name, icon: l.emoji || '•', onClick: () => pick(l.id) })), '-', { label: 'New list…', icon: ListPlus, onClick: async () => { const n = await promptBox('New list', '', 'Create', 'List name'); if (n) pick(A.newList(n)); } }]; };
export const priorityMenu = (v: number, set: (n: number) => void): Menu => [3, 2, 1, 0].map(n => ({ label: ['No priority', 'Low', 'Medium', 'High'][n], swatch: n ? `var(--p${n})` : undefined, checked: v === n, onClick: () => set(n) }));

/** One menu for right-click, "⋯" and bulk selection. */
export function taskMenu(ids: string[], at: () => HTMLElement | { x: number; y: number }): Menu {
  const ts = ids.map(T).filter(Boolean), one = ts.length === 1 ? ts[0] : null, step = ts.some(t => t.parent), today = ts.every(t => A.isInDay(t, S.today)), tom = ts.every(t => A.isInDay(t, addDays(S.today, 1))), done = ts.every(t => t.done), star = ts.every(t => t.star);
  if (!ts.length) return [];
  const list = one?.list;
  return [
    { label: today ? 'Remove from My Day' : 'Add to My Day', icon: Sun, hint: 'M', onClick: () => A.setDay(ids, today ? null : 'today') },
    { label: tom ? 'Remove from Tomorrow' : 'Add to Tomorrow', icon: Sunrise, onClick: () => A.setDay(ids, tom ? null : 'tomorrow') },
    !step && { label: star ? 'Remove importance' : 'Mark as important', icon: Star, hint: 'S', onClick: () => A.setStar(ids, !star) },
    { label: done ? 'Mark as not completed' : 'Mark as completed', icon: CheckCircle2, hint: 'Space', onClick: () => A.setDone(ids, !done) },
    '-',
    { label: 'Due today', icon: Calendar, hint: 'T', onClick: () => A.setDue(ids, S.today) }, { label: 'Due tomorrow', icon: Calendar, onClick: () => A.setDue(ids, addDays(S.today, 1)) },
    { label: 'Postpone', icon: CalendarClock, sub: () => [{ label: 'To tomorrow', onClick: () => A.postpone(ids, 'tomorrow') }, { label: 'To next Monday', onClick: () => A.postpone(ids, 'monday') }, { label: 'By one week from today', onClick: () => A.postpone(ids, 'week') }, one?.repeat && { label: 'Skip this occurrence', onClick: () => A.skipTo(one.id, 'next') }] },
    { label: 'Pick a date…', icon: Calendar, onClick: () => { openPop(at(), c => <DuePicker due={one?.due} time={one?.dueTime} close={c} set={(d, t) => A.setDue(ids, d, t)} />, 'Due date'); } },
    ts.some(t => t.due) && { label: 'Remove due date', icon: Ban, onClick: () => A.setDue(ids, null) },
    '-',
    { label: 'Priority', icon: Flag, sub: () => priorityMenu(one?.priority || 0, n => A.patchAll(ids, { priority: n }, 'Priority changed')) },
    { label: 'Color', icon: Palette, sub: () => colorMenu(one?.color, c => A.patchAll(ids, { color: c }, 'Color changed')) },
    { label: 'Tags…', icon: Tag, onClick: () => { const common = ts[0].tags?.filter(x => ts.every(t => t.tags?.includes(x))) || []; let prev = common; openPop(at(), () => <TagPicker value={common} set={v => { const add = v.filter(x => !prev.includes(x)), rm = prev.filter(x => !v.includes(x)); prev = v; for (const t of ids.map(T)) A.patch(t.id, { tags: [...new Set([...(t.tags || []).filter(x => !rm.includes(x)), ...add])] }, 'Tags changed'); }} />, 'Tags'); } },
    '-',
    { label: 'Move to…', icon: ArrowRightLeft, sub: () => listMenu(l => A.moveTo(ids, l), step ? undefined : list) }, { label: 'Copy to…', icon: Copy, sub: () => listMenu(l => A.copyTo(ids, l)) },
    !!one?.parent && { label: 'Turn into a task', icon: ListTree, onClick: () => A.promoteStep(one.id) },
    one && { label: 'Make a step of…', icon: CornerDownRight, onClick: () => { openPop(at(), c => <TaskPicker hint="Which task?" close={c} skip={x => x.id === one.parent || !canNest(db(), one.id, x.id)} pick={u => A.nestUnder(one.id, u)} />, 'Make a step of'); } },
    one && !one.parent && { label: 'New list from this task', icon: ListPlus, onClick: () => A.listFromTask(one.id) },
    '-', { label: ts.length > 1 ? `Delete ${ts.length} tasks` : one?.parent ? 'Delete step' : 'Delete task', icon: Trash2, hint: 'Del', danger: true, onClick: () => void A.del(ids) },
  ];
}
export const SWIPES: Record<string, { label: string; color: string; run: (id: string) => void }> = {
  none: { label: 'Nothing', color: '', run: () => {} }, myday: { label: 'My Day', color: 'var(--sw-day)', run: id => A.setDay([id], A.isInDay(T(id), S.today) ? null : 'today') }, tomorrow: { label: 'Due tomorrow', color: 'var(--sw-tom)', run: id => A.postpone([id], 'tomorrow') }, week: { label: 'Due in a week', color: 'var(--sw-tom)', run: id => A.postpone([id], 'week') },
  done: { label: 'Complete', color: 'var(--sw-done)', run: id => A.toggleDone(id) }, star: { label: 'Important', color: 'var(--sw-star)', run: id => A.setStar([id], !T(id).star) }, move: { label: 'Move to a list', color: 'var(--sw-move)', run: id => { openMenu({ x: 0, y: 0 }, listMenu(l => A.moveTo([id], l), T(id).list), 'Move to'); } }, delete: { label: 'Delete', color: 'var(--late)', run: id => void A.del([id]) },
};

export function CheckCircle({ t, small }: { t: Task; small?: boolean }) {
  return <button type="button" role="checkbox" aria-checked={!!t.done} aria-label={`${t.done ? 'Mark as not completed' : 'Mark as completed'}: ${t.title}`} class={`check nodrag ${t.done ? 'on' : ''} ${small ? 'small' : ''} ${t.priority ? 'p' + t.priority : ''}`} onClick={e => { e.stopPropagation(); A.toggleDone(t.id); }}><Check /></button>;
}
export const Avatar = ({ name, size }: { name: string; size?: string }) => <span class={`avatar ${size || ''}`} title={name} aria-hidden="true" style={{ '--h': [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7) }}>{name.trim().charAt(0).toUpperCase()}</span>;

export function Meta({ t, view }: { t: Task; view: string }) {
  const d = db(), inList = view === 'list/' + t.list, s = stepCount(d, t.id), due = dueLabel(t), r = t.done ? undefined : firstReminder(t), pr = progressOf(d, t), who = t.assignee && members(t.list).find(m => m.id === t.assignee), track = trackedMs(t, Date.now()), l = d.get(t.list), p = t.parent && d.get(t.parent);
  const bits = [
    p && <span key="p"><CornerDownRight />{p.title}</span>, !inList && l && <span key="l" class="lname">{l.emoji ? l.emoji + ' ' : ''}{l.name}</span>, view !== 'myday' && A.isInDay(t, S.today) && <span key="m"><Sun />My Day</span>, view !== 'tomorrow' && A.isInDay(t, addDays(S.today, 1)) && t.due !== addDays(S.today, 1) && <span key="tm"><Sunrise />Tomorrow</span>,
    s.total > 0 && <span key="s">{s.done} of {s.total}</span>, pr != null && !t.done && t.progress != null && <span key="pr" class="bar" title={`${pr}% done`}><i style={{ width: pr + '%' }} />{pr}%</span>,
    due && <span key="d" class={!t.done && t.due! < S.today ? 'late' : t.due === S.today ? 'now' : ''}><Calendar />{due}</span>, t.start && !t.due && <span key="st"><Calendar />Starts {wallLabel(t.start + 'T00:00').split(',')[0]}</span>, r && <span key="r"><AlarmClock />{wallLabel(r)}</span>, t.repeat && <span key="rp" title="Repeats"><RepeatI /></span>,
    t.note && <span key="n" title="Has a note"><StickyNote /></span>, !!t.files?.length && <span key="f"><Paperclip />{t.files.length}</span>, isBlocked(d, t) && <span key="b" class="late"><Workflow />Waiting</span>, (t.estimate || track > 6e4) && <span key="e" class={t.timer ? 'now' : ''}><Timer />{track > 6e4 ? minutes(track / 6e4) : ''}{track > 6e4 && t.estimate ? ' / ' : ''}{t.estimate ? minutes(t.estimate) : ''}</span>,
    who && <span key="w"><UserRound />{who.name}</span>, ...(t.tags || []).map(x => d.get(x)).filter(x => x && !x.del).map(x => <span key={x!.id} class="tag" style={{ '--t': `var(--c-${x!.color})` }}>{x!.name}</span>),
  ].filter(Boolean);
  return bits.length ? <div class="meta">{bits}</div> : null;
}

export function select(id: string, e: { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean }, order: string[]) {
  const s = A.sel;
  if (e.shiftKey && (s.anchor || route.task)) { const a = order.indexOf(s.anchor || route.task!), b = order.indexOf(id); if (a >= 0 && b >= 0) order.slice(Math.min(a, b), Math.max(a, b) + 1).forEach(x => s.ids.add(x)); }
  else { if (!s.ids.size && route.task && order.includes(route.task) && route.task !== id && !narrow()) s.ids.add(route.task); if (s.ids.has(id)) s.ids.delete(id); else s.ids.add(id); s.anchor = id; }
  getSelection()?.removeAllRanges(); A.commitView();
}
export function TaskRow({ t, view, order, still }: { t: Task; view: string; order: () => string[]; still?: boolean }) {
  const ref = useRef<HTMLDivElement>(null), id = t.id, on = A.sel.ids.has(id), picking = A.sel.ids.size > 0;
  const picked = () => A.sel.ids.has(id) ? order().filter(x => A.sel.ids.has(x)) : [id];
  const rules = useRef<any>(null);
  rules.current = () => { const c = settings(), sw = (k: string) => { const x = SWIPES[c[k]]; return x && c[k] !== 'none' && !A.sel.ids.size ? { color: x.color, run: () => x.run(id) } : null; }; return { drag: () => ({ kind: 'task', ids: picked(), label: picked().length > 1 ? `${picked().length} tasks` : T(id).title }), onHold: () => { select(id, {}, order()); }, swipe: (d: string) => sw(d === 'left' ? 'swipeLeft' : 'swipeRight') }; };
  useEffect(() => touchRow(ref.current!, () => rules.current()), []);
  const menu = (e: MouseEvent) => { if (!settings().contextMenus) return; e.preventDefault(); const p = { x: e.clientX, y: e.clientY }; openMenu(p, taskMenu(picked(), () => p)); };
  const c = settings();
  return <div ref={ref} class={`task ${on ? 'sel' : ''} ${route.task === id ? 'open' : ''} ${t.done ? 'done' : ''} ${t.color ? 'tinted' : ''}`} style={t.color ? { '--t': `var(--c-${t.color})` } : undefined} role="listitem" tabIndex={0} data-task={id} data-drop={still ? undefined : 'task'} data-id={id} aria-label={t.title}
    data-l={SWIPES[c.swipeLeft]?.label} data-r={SWIPES[c.swipeRight]?.label}
    onPointerDown={e => mouseDrag(e, () => rules.current().drag())} onContextMenu={menu}
    onDblClick={() => openTask(id)} onClick={e => { if (e.shiftKey || e.ctrlKey || e.metaKey || picking) select(id, e, order()); else if (narrow() || c.autoDetails) openTask(id); else { ref.current!.focus(); } }}>
    <div class="slide">{picking ? <span class={`check box ${on ? 'on' : ''}`}><Check /></span> : <CheckCircle t={t} />}<div class="tbody"><div class="ttitle">{picking ? t.title : <Linked text={t.title} />}</div><Meta t={t} view={view} /></div>
      {!t.parent && <button type="button" class={`star nodrag ${t.star ? 'on' : ''}`} aria-pressed={!!t.star} aria-label={t.star ? 'Remove importance' : 'Mark as important'} onClick={e => { e.stopPropagation(); A.setStar([id], !t.star); }}><Star /></button>}</div></div>;
}
export { MAX_DEPTH, PRIORITIES, depthOf, themeOf, themeStyle };
