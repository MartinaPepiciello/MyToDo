import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { ArrowDownUp, ArrowLeft, Bell, Calendar, ChevronDown, Columns3, Copy, Eye, FileDown, Filter as FilterI, FolderInput, Image, LayoutList, Square, Lightbulb, LogOut, Menu as MenuI, MoreHorizontal, Mountain, Palette, Pencil, Plus, Printer, Repeat as RepeatI, SmilePlus, Star, SunMedium, Table2, Trash2, UserPlus, X } from 'lucide-preact';
import { addDays, startOfWeek, type Day } from '../shared/dates.ts';
import { DUE_WINDOWS, filterSize, inboxId, mdKey, newId, trackedMs, type Filter, type Reminder, type Repeat, type Task } from '../shared/model.ts';
import { S, commit, db, local, members, settings, uid, useStore } from "./store.ts";
import { dayLabel, longDay, minutes, plural, reminderLabel, repeatLabel } from './format.ts';
import * as A from './actions.ts';
import { GROUPS, SORTS, build, canGroup, isSmart, listOf, prefs, type Group, type GroupOut, type Sort } from './view.ts';
import { EditText, IconBtn, Linked, narrow, openMenu, openModal, openPop, oops, promptBox, toast, type Menu } from './ui.tsx';
import { CheckCircle, Meta, TaskRow, taskMenu, select } from './tasks.tsx';
import { DuePicker, ReminderPicker, RepeatPicker, pickEmoji } from './pickers.tsx';
import { Hills, THEMES, themeOf, themeStyle } from './themes.tsx';
import { SMARTS } from './sidebar.tsx';
import { go, nav, openTask, route } from './route.ts';
import { ShareBox } from './share.tsx';

export function viewTitle(v: string): string { const l = listOf(v); if (l) return db().get(l)?.name || ''; if (v.startsWith('filter/')) return db().get(v.slice(7))?.name || ''; return SMARTS.find(s => s[0] === v)?.[1] || ''; }
export async function setBackground(id: string) {
  const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*';
  inp.onchange = async () => {
    const f = inp.files?.[0]; if (!f) return;
    try {
      const bmp = await createImageBitmap(f), k = Math.min(1, 1920 / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas'); c.width = bmp.width * k; c.height = bmp.height * k; c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
      const blob = await new Promise<Blob>((ok, no) => c.toBlob(b => b ? ok(b) : no(new Error('This image could not be read.')), 'image/jpeg', 0.82));
      const r = await fetch('/api/files?name=background.jpg&type=image/jpeg', { method: 'POST', body: blob }), j = await r.json(); if (!r.ok) throw new Error(j.error);
      A.patchList(id, { bg: j.id }, 'Background changed'); toast('Background changed', { undo: true });
    } catch (e) { oops(e instanceof DOMException ? new Error('This image could not be read.') : e); }
  }; inp.click();
}
function themeMenu(id: string, at: HTMLElement | { x: number; y: number }) {
  openPop(at, () => { const l = db().get(id)!; return <div class="picker"><div class="swatches">{Object.entries(THEMES).map(([k, t]) => <button type="button" key={k} title={k} aria-label={k} aria-pressed={(l.theme || 'lagoon') === k} class={(l.theme || 'lagoon') === k ? 'on' : ''} style={themeStyle(t)} onClick={e => { A.patchList(id, { theme: k }, 'Theme changed'); e.currentTarget.parentElement!.querySelectorAll('.on').forEach(x => x.classList.remove('on')); e.currentTarget.classList.add('on'); }} />)}</div>
    <div class="chips"><button class="chip" onClick={() => A.patchList(id, { bg: null }, 'Background changed')}><Square />Plain</button><button class="chip" onClick={() => A.patchList(id, { bg: 'hills' }, 'Background changed')}><Mountain />Hills</button><button class="chip" onClick={() => void setBackground(id)}><Image />Your photo</button></div></div>; }, 'Theme');
}
export function listOptions(id: string): Menu {
  const l = db().get(id); if (!l) return [];
  const own = l.owner === uid(), inbox = id === inboxId(uid()), at = () => document.querySelector<HTMLElement>('[data-more]') || { x: innerWidth / 2, y: 120 }, groups = db().all('group');
  return [
    { label: 'Rename list', icon: Pencil, onClick: () => void A.renameList(id) }, { label: 'Emoji…', icon: SmilePlus, onClick: () => { pickEmoji(document.querySelector<HTMLElement>('.vhead h1') || document.body, l.emoji, e => A.patchList(id, { emoji: e }, 'Emoji changed')); } }, { label: 'Theme…', icon: Palette, onClick: () => themeMenu(id, at()) },
    !inbox && { label: 'Move to group', icon: FolderInput, sub: () => [{ label: 'No group', checked: !l[A.grpKey()], onClick: () => A.patchList(id, { [A.grpKey()]: null }) }, ...groups.map(g => ({ label: g.name, checked: l[A.grpKey()] === g.id, onClick: () => { A.patchList(id, { [A.grpKey()]: g.id }); } })), '-', { label: 'New group…', icon: Plus, onClick: () => void A.askNewGroup(id) }] },
    { label: 'Add a section', icon: Columns3, onClick: () => void A.addSection(id) }, !inbox && own && { label: 'Share list…', icon: UserPlus, onClick: () => { openModal(`Share “${l.name}”`, () => <ShareBox id={id} />); } }, { label: 'Duplicate list', icon: Copy, onClick: () => A.dupList(id) },
    '-', !inbox && (own ? { label: 'Delete list', icon: Trash2, danger: true, onClick: () => void A.deleteList(id) } : { label: 'Leave list', icon: LogOut, danger: true, onClick: () => void A.leaveList(id) }),
  ];
}
/** What a new task should look like so that it shows up in the view it was added from. */
export function addDefaults(v: string): Partial<Task> {
  const l = listOf(v), md = mdKey(uid());
  if (l) return { list: l };
  if (v === 'myday') return { [md]: S.today }; if (v === 'tomorrow') return { [md]: addDays(S.today, 1) }; if (v === 'important') return { star: true }; if (v === 'planned' || v === 'due') return { due: S.today }; if (v === 'assigned') return { assignee: uid() };
  if (v.startsWith('filter/')) { const f: Filter = db().get(v.slice(7))?.filter || {}; return { ...(f.lists?.[0] ? { list: f.lists[0] } : {}), ...(f.star ? { star: true } : {}), ...(f.tags?.[0] ? { tags: [f.tags[0]] } : {}), ...(f.colors?.[0] ? { color: f.colors[0] } : {}), ...(f.priorities?.[0] ? { priority: f.priorities[0] } : {}), ...(f.due && f.due !== 'none' && f.due !== 'overdue' ? { due: f.due === 'tomorrow' ? addDays(S.today, 1) : S.today } : {}) }; }
  return {};
}
/** Runs once the mouse button or finger is up, so rows never move away under a click or drag. */
let pressed = false;
addEventListener('pointerdown', () => { pressed = true; }, true);
for (const e of ['pointerup', 'pointercancel']) addEventListener(e, () => { pressed = false; }, true);
const afterPress = (f: () => void) => { const go = () => setTimeout(() => { if (pressed) go(); else f(); }, 120); go(); };
export function AddBar({ v, extra, auto, small }: { v: string; extra?: Partial<Task>; auto?: boolean; small?: boolean }) {
  const [text, setText] = useState(''), [open, setOpen] = useState(false), [due, setDue] = useState<Day | null>(null), [time, setTime] = useState<string | null>(null), [rem, setRem] = useState<Reminder | null>(null), [rep, setRep] = useState<Repeat | null>(null), inp = useRef<HTMLInputElement>(null), box = useRef<HTMLFormElement>(null);
  useEffect(() => { const add = route.q.has('add'), sh = new URLSearchParams(location.search); if (small) { if (auto) inp.current!.focus(); return; } const s = [sh.get('share_title'), sh.get('share_text'), sh.get('share_url')].filter(Boolean).join(' '); if (s) { setText(s.slice(0, 2000)); history.replaceState(null, '', '/' + location.hash); } if (add || s) { setOpen(true); inp.current!.focus(); if (add) nav(route.view, true); } }, [route.q.has('add')]);
  const submit = (e?: Event) => {
    e?.preventDefault(); if (!text.trim()) return;
    const base = { ...addDefaults(v), ...extra }, d = due || base.due || null;
    A.addTask(text, { ...base, ...(d ? { due: d } : {}), ...(due && time ? { dueTime: time } : {}), ...(rem ? { reminders: [rem] } : {}) });
    if (rep) { const t = (db().all('task') as Task[]).reduce((a, b) => (b.created || 0) >= (a.created || 0) ? b : a); A.setRepeat(t.id, rep); }
    setText(''); setDue(null); setTime(null); setRem(null); setRep(null); inp.current!.focus();
  };
  const show = open || !!text;
  return <form ref={box} class={`addbar ${show ? 'open' : ''} ${small ? 'mini' : ''}`} onSubmit={submit} onFocusIn={() => setOpen(true)} onFocusOut={() => afterPress(() => { if (box.current && !box.current.contains(document.activeElement) && !document.querySelector('.veil')) setOpen(false); })}>
    <button type="submit" class="ib plus" aria-label="Add task" tabIndex={-1}><Plus /></button><input ref={inp} id={small ? undefined : 'addtask'} value={text} maxLength={2000} placeholder="Add a task" aria-label="Add a task" autocomplete="off" enterkeyhint="done" onInput={e => setText(e.currentTarget.value)} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); setText(''); e.currentTarget.blur(); } }} />
    {show && <div class="quick"><button type="button" class={`chip ${due ? 'on' : ''}`} aria-label="Add due date" title="Add due date" onClick={e => openPop(e.currentTarget, c => <DuePicker due={due} time={time} close={c} set={(d, t) => { setDue(d); if (t !== undefined) setTime(t); }} />, 'Due date')}><Calendar />{due && dayLabel(due)}</button><button type="button" class={`chip ${rem ? 'on' : ''}`} aria-label="Remind me" title="Remind me" onClick={e => openPop(e.currentTarget, c => <ReminderPicker t={{ due, dueTime: time }} close={c} add={setRem} />, 'Remind me')}><Bell />{rem && reminderLabel({ due, dueTime: time } as Task, rem)}</button><button type="button" class={`chip ${rep ? 'on' : ''}`} aria-label="Repeat" title="Repeat" onClick={e => openPop(e.currentTarget, c => <RepeatPicker value={rep} due={due} close={c} set={setRep} />, 'Repeat')}><RepeatI />{rep && repeatLabel(rep).replace('Repeats e', 'E')}</button><button type="submit" class="btn primary" disabled={!text.trim()}>Add</button></div>}</form>;
}

/** The list's name, edited in place. Enter or clicking away saves, Escape keeps the old name. */
function ListName({ id, name }: { id: string; name: string }) {
  const [edit, setEdit] = useState(false), box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { const a = edit && box.current?.querySelector('textarea'); if (a) { a.focus(); a.setSelectionRange(a.value.length, a.value.length); } }, [edit]);
  if (!edit) return <button type="button" class="hname" title="Rename" onClick={() => setEdit(true)}>{name}</button>;
  return <div class="hedit" ref={box} onFocusOut={() => setTimeout(() => setEdit(false))}><EditText label="List name" value={name} escUndo save={v => A.patchList(id, { name: v }, 'List renamed')} /></div>;
}

/* ---------- filter bar ---------- */
function FilterBar({ v, f, close }: { v: string; f: Filter; close: () => void }) {
  const set = (x: Partial<Filter>) => A.setPref(v, { filter: { ...f, ...x } }), flip = <K,>(a: K[] | undefined, x: K) => a?.includes(x) ? a.filter(y => y !== x) : [...(a || []), x], l = listOf(v);
  const ts = (db().all('task') as Task[]).filter(t => !l || t.list === l), usedTags = new Set(ts.flatMap(t => t.tags || [])), usedColors = [...new Set(ts.map(t => t.color).filter(Boolean) as string[])], tags = db().all('tag').filter(t => usedTags.has(t.id)).sort((a, b) => a.name.localeCompare(b.name));
  const save = async () => { const n = await promptBox('Save as smart list', '', 'Save', 'e.g. Urgent this week'); if (!n) return; const id = newId(); commit([{ id, type: 'filter', f: { name: n, order: Date.now() / 1e6, filter: { ...f, ...(l ? { lists: [l] } : {}) } } }], 'Smart list saved'); A.setPref(v, { filter: {} }); close(); go('filter/' + id); };
  return <div class="filters" role="group" aria-label="Filters"><input class="field small" type="search" placeholder="Search in this list" aria-label="Search in this list" value={f.text || ''} onInput={e => set({ text: e.currentTarget.value || undefined })} />
    <select class="field small" aria-label="Due" value={f.due || ''} onChange={e => set({ due: e.currentTarget.value || undefined })}><option value="">Any date</option>{Object.entries(DUE_WINDOWS).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select>
    <button class={`chip ${f.star ? 'on' : ''}`} aria-pressed={!!f.star} onClick={() => set({ star: !f.star || undefined })}><Star />Important</button>
    {[3, 2, 1].map(p => <button key={p} class={`chip ${f.priorities?.includes(p) ? 'on' : ''}`} aria-pressed={!!f.priorities?.includes(p)} onClick={() => set({ priorities: flip(f.priorities, p) })}><i class="dot" style={{ background: `var(--p${p})` }} />{['', 'Low', 'Medium', 'High'][p]}</button>)}
    {tags.map(t => <button key={t.id} class={`chip ${f.tags?.includes(t.id) ? 'on' : ''}`} aria-pressed={!!f.tags?.includes(t.id)} onClick={() => set({ tags: flip(f.tags, t.id) })}><i class="dot sq" style={{ background: `var(--c-${t.color})` }} />{t.name}</button>)}
    {usedColors.map(c => <button key={c} class={`chip ${f.colors?.includes(c) ? 'on' : ''}`} aria-pressed={!!f.colors?.includes(c)} aria-label={`Color ${c}`} title={`Color ${c}`} onClick={() => set({ colors: flip(f.colors, c) })}><i class="dot" style={{ background: `var(--c-${c})` }} /></button>)}
    <span class="grow" />{filterSize(f) > 0 && <><button class="chip" onClick={() => void save()}>Save as smart list</button><button class="chip" onClick={() => A.setPref(v, { filter: {} })}>Clear</button></>}<IconBtn icon={X} label="Close filters" onClick={() => { if (filterSize(f)) A.setPref(v, { filter: {} }); close(); }} /></div>;
}

/* ---------- My Day helpers ---------- */
function Suggestions() {
  const ts = (db().all('task') as Task[]).filter(t => !t.done && !A.isInDay(t, S.today)), yest = addDays(S.today, -1), md = mdKey(uid()), seen = new Set<string>(), take = (f: (t: Task) => boolean) => ts.filter(t => !seen.has(t.id) && f(t)).sort((a, b) => (a.due || '9').localeCompare(b.due || '9') || (b.created || 0) - (a.created || 0)).slice(0, 12).map(t => { seen.add(t.id); return t; });
  const groups: [string, Task[]][] = [['Overdue', take(t => !!t.due && t.due < S.today)], ['Unfinished from yesterday', take(t => t[md] === yest)], ['Coming up', take(t => !!t.due && t.due <= addDays(S.today, 4))], ['Important', take(t => !!t.star && !t.parent).slice(0, 6)], ['Recently added', take(t => !t.parent).sort((a, b) => (b.created || 0) - (a.created || 0)).slice(0, 8)]];
  const any = groups.some(g => g[1].length);
  return <div class="suggest">{any ? groups.filter(g => g[1].length).map(([n, l]) => <section key={n}><h3>{n}</h3>{l.map(t => <div class="sug" key={t.id}><CheckCircle t={t} /><button type="button" class="tbody" onClick={() => openTask(t.id)}><div class="ttitle">{t.title}</div><Meta t={t} view="myday" /></button><IconBtn icon={Plus} label={`Add to My Day: ${t.title}`} onClick={() => A.setDay([t.id], 'today')} /></div>)}</section>) : <p class="soft pad">Nothing to suggest. Everything relevant is already in My Day.</p>}</div>;
}
export const overdue = () => (db().all('task') as Task[]).filter(t => !t.done && t.due && t.due < S.today).sort((a, b) => a.due!.localeCompare(b.due!));
function Review({ close }: { close: () => void }) {
  const ts = overdue(); if (!ts.length) return <div class="center pad"><p>All caught up.</p><button class="btn primary" onClick={close}>Done</button></div>;
  return <div><p class="soft">Decide what happens to each one.</p><div class="review">{ts.map(t => <div key={t.id} class="rv"><div class="tbody"><div class="ttitle"><Linked text={t.title} /></div><Meta t={t} view="" /></div><div class="chips">{t.repeat ? <button class="chip on" onClick={() => A.skipTo(t.id, 'current')}>Next date</button> : <button class="chip on" onClick={() => A.setDue([t.id], S.today)}>Today</button>}<button class="chip" onClick={() => A.setDue([t.id], addDays(S.today, 1))}>Tomorrow</button><button class="chip" onClick={() => A.setDue([t.id], null)}>No date</button><button class="chip" onClick={() => A.setDone([t.id], true)}>Done</button></div></div>)}</div>
    <div class="row end"><button class="btn primary" onClick={() => { const one = ts.filter(t => !t.repeat).map(t => t.id); if (one.length) A.setDue(one, S.today); for (const t of ts) if (t.repeat) A.skipTo(t.id, 'current'); close(); }}>Move everything to today</button></div></div>;
}
function Cleanup() {
  const n = overdue().length, key = 'cleanup'; if (!n || settings().overdue !== 'review' || local.get(key, '') === S.today) return null;
  return <div class="cleanup"><SunMedium /><span class="grow"><b>{plural(n, 'task')}</b> from earlier {n === 1 ? 'is' : 'are'} still open.</span><button class="btn primary" onClick={() => openModal('Clean up', c => <Live>{() => <Review close={c} />}</Live>)}>Review</button><IconBtn icon={X} label="Hide until tomorrow" onClick={() => local.set(key, S.today)} /></div>;
}
const Live = ({ children }: { children: () => any }) => { useStore(); return children(); };
export function Totals({ v, ts }: { v: string; ts: Task[] }) {
  const est = ts.filter(t => !t.done).reduce((s, t) => s + (t.estimate || 0), 0), day0 = new Date(S.today + 'T00:00').getTime(), now = Date.now(), all = v === 'myday' ? db().all('task') as Task[] : ts;
  const tr = v === 'myday' ? all.reduce((s, t) => s + (t.log || []).reduce((x, l) => x + Math.max(0, l.e - Math.max(l.s, day0)), 0) + (t.timer ? now - Math.max(t.timer, day0) : 0), 0) : all.reduce((s, t) => s + trackedMs(t, now), 0);
  if (v === 'completed') { const ws = new Date(startOfWeek(S.today, settings().weekStart) + 'T00:00').getTime(), ms = new Date(S.today.slice(0, 7) + '-01T00:00').getTime(), c = (f: number) => ts.filter(t => (t.doneAt || 0) >= f).length; return <p class="sub">{c(day0)} done today, {c(ws)} this week, {c(ms)} this month</p>; }
  const s = [est && `${minutes(est)} planned`, tr > 6e4 && `${minutes(tr / 6e4)} tracked${v === 'myday' ? ' today' : ''}`].filter(Boolean).join(', '); return s ? <p class="sub">{s}</p> : null;
}

/* ---------- the view itself ---------- */
const EMPTY: Record<string, [string, string]> = { myday: ['A fresh day', 'Add what you want to get done today, or open Suggestions.'], tomorrow: ['Plan ahead', 'Tasks you add here move to My Day tomorrow.'], important: ['Nothing starred', 'Star a task and it shows up here.'], planned: ['Nothing scheduled', 'Tasks with a due date or reminder show up here.'], due: ['Nothing due today', 'Enjoy it, or get ahead on Planned.'], all: ['No open tasks', 'Everything is done.'], completed: ['Nothing completed yet', 'Finished tasks collect here.'], assigned: ['Nothing assigned to you', 'Tasks given to you in shared lists show up here.'] };
export function More<X>({ items, render, step = 150 }: { items: X[]; render: (x: X) => any; step?: number }) { const [n, set] = useState(step), more = items.length > n + 20; return <>{(more ? items.slice(0, n) : items).map(render)}{more && <button class="btn wide" onClick={() => set(n + step * 2)}>Show more ({items.length - n} left)</button>}</>; }

export function ListView({ v, openSide }: { v: string; openSide?: () => void }) {
  const p = prefs(v), out = build(v), l = listOf(v), list = l ? db().get(l) : undefined, [filt, setFilt] = useState(filterSize(p.filter) > 0), closed = local.get<Record<string, boolean>>('closed', {}), phone = narrow();
  useEffect(() => { setFilt(filterSize(p.filter) > 0); }, [v]);
  const flat = useMemo(() => () => [...out.groups.filter(g => !closed[v + g.key]).flatMap(g => g.tasks), ...out.done].map(t => t.id), [out]);
  if ((l && (!list || list.del)) || (v.startsWith('filter/') && !db().get(v.slice(7)))) return <main class="main"><div class="empty"><h2>{S.ready ? 'This list is gone' : 'Loading…'}</h2>{S.ready && <p class="soft">It was deleted, or it is no longer shared with you.</p>}<button class="btn" onClick={() => go('myday')}>Go to My Day</button></div></main>;
  const theme = themeOf(v, list), bg = v === 'myday' ? list?.bg ?? 'hills' : list?.bg, photo = bg && bg !== 'hills', shared = l ? members(l) : [], name = viewTitle(v), tasks = [...out.groups.flatMap(g => g.tasks), ...out.done];
  const sorts: Sort[] = ['star', 'priority', 'due', 'myday', 'alpha', 'created', ...(l ? [] : ['list' as const]), ...(v === 'completed' ? ['done' as const] : [])], canAdd = v !== 'completed' && v !== 'all' && v !== 'assigned';
  const toggle = (k: string) => local.set('closed', { ...closed, [v + k]: !closed[v + k] });
  const sortMenu = (): Menu => [{ label: 'Sort by', icon: ArrowDownUp, sub: () => sorts.map(s => ({ label: SORTS[s], checked: p.sort === s, onClick: () => A.setPref(v, { sort: s, desc: false }) })) }, p.sort !== 'manual' && { label: 'Then by', icon: ArrowDownUp, sub: () => (['manual', ...sorts] as Sort[]).filter(s => s !== p.sort).map(s => ({ label: SORTS[s], checked: p.sort2 === s, onClick: () => A.setPref(v, { sort2: s }) })) }, { label: 'Group by', icon: Columns3, sub: () => canGroup(v).map(g => ({ label: GROUPS[g as Group], checked: p.group === g, onClick: () => A.setPref(v, { group: g }) })) }];
  const more = (): Menu => [...sortMenu(), '-', { label: 'List view', icon: LayoutList, checked: p.layout === 'list', onClick: () => A.setPref(v, { layout: 'list' }) }, { label: 'Grid view', icon: Table2, checked: p.layout === 'grid', onClick: () => A.setPref(v, { layout: 'grid' }) }, { label: 'Board view', icon: Columns3, checked: p.layout === 'board', onClick: () => A.setPref(v, { layout: 'board' }) }, v !== 'completed' && { label: 'Show completed tasks', icon: Eye, checked: p.showDone, onClick: () => A.setPref(v, { showDone: !p.showDone }) }, { label: 'Filter', icon: FilterI, onClick: () => setFilt(true) }, '-', ...(l ? listOptions(l) : []), '-', { label: 'Print', icon: Printer, onClick: () => print() }, { label: 'Save as PDF', icon: FileDown, onClick: () => { toast('Choose “Save as PDF” as the printer.'); setTimeout(() => print(), 700); } }];
  const row = (t: Task) => <TaskRow key={t.id} t={t} view={v} order={flat} />;
  const sect = (g: GroupOut) => g.section && <IconBtn icon={MoreHorizontal} label={`Section options: ${g.title}`} onClick={(e: any) => { e.stopPropagation(); openMenu(e.currentTarget, [{ label: 'Rename section', icon: Pencil, onClick: async () => { const n = await promptBox('Rename section', g.title, 'Rename'); if (n) commit([{ id: g.key, type: 'section', f: { name: n } }], 'Section renamed'); } }, ...sectionMoves(g.key), '-', { label: 'Remove section', icon: Trash2, danger: true, onClick: () => A.deleteSection(g.key) }]); }} />;
  const empty = !tasks.length && !out.groups.some(g => g.section);
  return <main class={`main ${photo ? 'photo' : ''} ${bg === 'hills' ? 'hilly' : ''}`} style={{ ...themeStyle(theme), ...(photo ? { backgroundImage: `url(/api/files/${bg})` } : {}) }}>
    {bg === 'hills' && <Hills />}
    <header class="vhead">{phone ? <IconBtn icon={ArrowLeft} label="Back to lists" onClick={() => nav('', true)} /> : openSide && <IconBtn icon={MenuI} label="Show the sidebar" onClick={openSide} />}
      <div class="grow"><h1>{list?.emoji && <button type="button" class="hemoji" aria-label="Change emoji" onClick={e => { pickEmoji(e.currentTarget, list.emoji, x => A.patchList(l!, { emoji: x }, 'Emoji changed')); }}>{list.emoji}</button>}{l ? <ListName key={l} id={l} name={name} /> : name}</h1>{(v === 'myday' || v === 'tomorrow') && <p class="sub">{longDay(v === 'myday' ? S.today : addDays(S.today, 1))}</p>}<Totals v={v} ts={tasks} /></div>
      <div class="tools">{v === 'myday' && <button type="button" class="btn ghost" onClick={e => openPop(e.currentTarget, () => <Live>{() => <Suggestions />}</Live>, 'Suggestions')}><Lightbulb /><span class="wideonly">Suggestions</span></button>}
        {l && l !== inboxId(uid()) && <button type="button" class="btn ghost" aria-label={shared.length ? `Shared with ${shared.length - 1}` : 'Share list'} onClick={() => openModal(`Share “${name}”`, () => <Live>{() => <ShareBox id={l} />}</Live>)}><UserPlus />{shared.length > 0 && shared.length}</button>}
        {!phone && <><IconBtn icon={FilterI} label="Filter" on={filt} onClick={() => setFilt(!filt)} /><IconBtn icon={ArrowDownUp} label="Sort and group" onClick={(e: any) => openMenu(e.currentTarget, sortMenu())} /><IconBtn icon={p.layout === 'grid' ? Table2 : p.layout === 'board' ? Columns3 : LayoutList} label="Change layout" onClick={() => A.setPref(v, { layout: p.layout === 'list' ? 'grid' : p.layout === 'grid' ? 'board' : 'list' })} /></>}
        <IconBtn icon={MoreHorizontal} label="List options" data-more="1" onClick={(e: any) => openMenu(e.currentTarget, more())} /></div></header>
    {filt && <FilterBar v={v} f={p.filter} close={() => setFilt(false)} />}
    {(p.sort !== 'manual' && p.sort !== 'done' && !(v === 'planned' && p.sort === 'due') && !(v === 'due' && p.sort === 'due')) && <div class="sorted"><button type="button" onClick={() => A.setPref(v, { desc: !p.desc })}>Sorted by {SORTS[p.sort].toLowerCase()}, {p.desc ? 'reversed' : 'standard order'}<ChevronDown class={p.desc ? 'up' : ''} /></button><IconBtn icon={X} label="Remove sorting" onClick={() => A.setPref(v, { sort: 'manual', sort2: 'manual', desc: false })} /></div>}
    {canAdd && !phone && p.layout !== 'board' && <AddBar key={v} v={v} />}
    <div class={`scroll vbody ${p.layout}`} role="list" aria-label={name}>
      {(v === 'myday' || v === 'planned') && <Cleanup />}
      {out.hidden > 0 && <p class="hint">{plural(out.hidden, 'task')} hidden by filters</p>}
      {empty ? <Blank v={v} filtered={out.hidden > 0} /> : p.layout === 'grid' ? <Grid v={v} groups={out.groups} done={out.done} flat={flat} /> : p.layout === 'board' ? <Board v={v} groups={out.groups} row={row} l={l} sect={sect} /> : out.groups.map(g => { const shut = closed[v + g.key]; return <section key={g.key || '-'} class="tgroup">{g.title && <div class="ghrow" data-drop={g.set ? 'group-row' : undefined} data-id={g.key}><button type="button" class="gh" aria-expanded={!shut} onClick={() => toggle(g.key)}><ChevronDown class={shut ? 'shut' : ''} />{g.color && g.key !== 'earlier' && <i class="dot" style={{ background: g.color }} />}<span style={g.key === 'earlier' ? { color: g.color } : undefined}>{g.title}</span><small>{g.tasks.length}</small></button>{sect(g)}{g.section && canAdd && <IconBtn icon={Plus} label={`Add to ${g.title}`} onClick={(e: any) => { openPop(e.currentTarget, () => <AddBar v={v} small auto extra={{ section: g.key }} />, `Add to ${g.title}`); }} />}</div>}{!shut && <More items={g.tasks} render={row} step={Math.max(40, Math.ceil(300 / out.groups.length))} />}</section>; })}
      {out.done.length > 0 && p.layout === 'list' && <section class="tgroup"><div class="ghrow"><button type="button" class="gh" aria-expanded={!!closed[v + '#done']} onClick={() => toggle('#done')}><ChevronDown class={closed[v + '#done'] ? '' : 'shut'} />Completed<small>{out.done.length}</small></button></div>{closed[v + '#done'] && <More items={out.done} render={t => <TaskRow key={t.id} t={t} view={v} order={flat} still />} />}</section>}
    </div>
    {canAdd && phone && !A.sel.ids.size && <AddBar key={v} v={v} />}
  </main>;
}
function sectionMoves(id: string): Menu {
  const s = db().get(id)!, all = db().all('section').filter(x => x.list === s.list).sort((a, b) => a.order - b.order), i = all.findIndex(x => x.id === id), swap = (o?: any) => o && commit([{ id, type: 'section', f: { order: o.order } }, { id: o.id, type: 'section', f: { order: s.order } }], 'Section moved');
  return [i > 0 && { label: 'Move up', onClick: () => swap(all[i - 1]) }, i < all.length - 1 && { label: 'Move down', onClick: () => swap(all[i + 1]) }];
}
const Blank = ({ v, filtered }: { v: string; filtered: boolean }) => { const [a, b] = filtered ? ['Nothing matches', 'Try fewer filters.'] : EMPTY[v] || ['Nothing here yet', isSmart(v) || v.startsWith('filter/') ? 'Matching tasks show up here.' : 'Add the first task of this list.']; return <div class="empty"><svg viewBox="0 0 120 90" aria-hidden="true"><path class="e1" d="M8 74 C30 40 46 62 60 46 S96 34 112 74Z" /><path class="e2" d="M38 36 53 51" /><path class="e3" d="M53 51 82 18" /></svg><h2>{a}</h2><p class="soft">{b}</p></div>; };
function Grid({ v, groups, done, flat }: { v: string; groups: GroupOut[]; done: Task[]; flat: () => string[] }) {
  const cell = (e: any, c: () => void) => { e.stopPropagation(); c(); }, l = listOf(v);
  const row = (t: Task) => <tr key={t.id} class={`task ${t.done ? 'done' : ''} ${route.task === t.id ? 'open' : ''} ${A.sel.ids.has(t.id) ? 'sel' : ''}`} tabIndex={0} data-task={t.id} onClick={e => { if (e.shiftKey || e.ctrlKey || e.metaKey || A.sel.ids.size) select(t.id, e, flat()); else openTask(t.id); }} onContextMenu={e => { if (!settings().contextMenus) return; e.preventDefault(); const at = { x: e.clientX, y: e.clientY }; openMenu(at, taskMenu(A.sel.ids.has(t.id) ? [...A.sel.ids] : [t.id], () => at)); }}>
    <td><CheckCircle t={t} /></td><td class="ttitle"><Linked text={t.title} /></td>{!l && <td class="soft">{db().get(t.list)?.name}</td>}<td><button class={`cellb ${!t.done && t.due && t.due < S.today ? 'late' : ''}`} aria-label={`Due date: ${t.due ? dayLabel(t.due) : 'none'}`} onClick={e => cell(e, () => { openPop(e.currentTarget, c => <DuePicker due={t.due} time={t.dueTime} close={c} set={(d, tm) => A.setDue([t.id], d, tm)} />, 'Due date'); })}>{t.due ? dayLabel(t.due) : '–'}</button></td>
    <td><button class="cellb" aria-label="Priority" onClick={e => cell(e, () => { openMenu(e.currentTarget, [3, 2, 1, 0].map(n => ({ label: ['None', 'Low', 'Medium', 'High'][n], checked: (t.priority || 0) === n, onClick: () => A.patch(t.id, { priority: n }, 'Priority changed') }))); })}>{t.priority ? <><i class="dot" style={{ background: `var(--p${t.priority})` }} /> {['', 'Low', 'Medium', 'High'][t.priority]}</> : '–'}</button></td>
    <td><span class="meta">{(t.tags || []).map(x => db().get(x)).filter(x => x && !x.del).map(x => <span key={x!.id} class="tag" style={{ '--t': `var(--c-${x!.color})` }}>{x!.name}</span>)}</span></td><td><button type="button" class={`star ${t.star ? 'on' : ''}`} aria-pressed={!!t.star} aria-label="Important" onClick={e => cell(e, () => A.setStar([t.id], !t.star))}><Star /></button></td></tr>;
  return <div class="gridwrap"><table class="gridv"><thead><tr><th /><th>Title</th>{!l && <th>List</th>}<th>Due</th><th>Priority</th><th>Tags</th><th aria-label="Important" /></tr></thead>{groups.map(g => <tbody key={g.key}>{g.title && <tr class="gt"><th colSpan={7}>{g.title} <small>{g.tasks.length}</small></th></tr>}{g.tasks.slice(0, 500).map(row)}</tbody>)}{done.length > 0 && <tbody><tr class="gt"><th colSpan={7}>Completed <small>{done.length}</small></th></tr>{done.slice(0, 100).map(row)}</tbody>}</table></div>;
}
function Board({ v, groups, row, l, sect }: { v: string; groups: GroupOut[]; row: (t: Task) => any; l: string | null; sect: (g: GroupOut) => any }) {
  return <div class="board">{groups.map(g => <section key={g.key || '-'} class="col" data-drop={g.set ? 'group-row' : undefined} data-id={g.key}><div class="ghrow"><b class="grow clip">{g.title || (groups.length > 1 ? 'No section' : 'Tasks')}</b><small class="soft">{g.tasks.length}</small>{sect(g)}</div><div class="scroll grow">{g.tasks.map(row)}</div>{(g.section || !g.key) && v !== 'completed' && <AddBar v={v} small extra={g.section ? { section: g.key } : {}} />}</section>)}{l && <button type="button" class="btn ghost newcol" onClick={() => void A.addSection(l)}><Plus />Add section</button>}</div>;
}
