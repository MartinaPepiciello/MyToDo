// Everything you can do to tasks and lists. Each action is one undoable step.
import { addDays, nextDow, type Day } from '../shared/dates.ts';
import { LIST_THEMES, complete, copyTree, detach, duplicateList, firstDue, inboxId, inDay, isBlocked, mdKey, move, nest, newId, newTask, normalizeRepeat, promote, remove, reschedule, skip, stopTimer, uncomplete, type Op, type Repeat, type Task } from '../shared/model.ts';
import { S, api, commit, ctx, db, setSettings, settings, uid, undoStack, type Undo } from './store.ts';
import { confirmBox, oops, promptBox, toast } from './ui.tsx';
import { go, route, closeTask } from './route.ts';
import { dayLabel, plural } from './format.ts';

const T = (id: string) => db().get(id) as Task;
const live = (ids: string[]) => ids.map(T).filter(t => t && !t.del);
const op = (id: string, f: Record<string, any>): Op => ({ id, type: 'task', f });
/** When a task and its own steps are both selected, act on the task only. */
const roots = (ids: string[]) => { const s = new Set(ids); return ids.filter(id => { let t = T(id), n = 0; while (t?.parent && n++ < 10) { if (s.has(t.parent)) return false; t = T(t.parent); } return true; }); };
export const sel = { ids: new Set<string>(), anchor: '' };
export function clearSel() { sel.ids.clear(); sel.anchor = ''; commitView(); }
export let commitView = () => {};
export const setCommitView = (f: () => void) => { commitView = f; };

function done(ops: Op[], label: string, quiet = false) { const u = commit(ops, label); if (u && !quiet) toast(label, { undo: true }); return u; }
export function undo() {
  const u: Undo | undefined = undoStack.pop();
  if (!u) return toast('Nothing to undo');
  commit(u.ops); toast(`Undone: ${u.label}`);
}
const what = (ts: Task[]) => ts.length === 1 ? `“${ts[0].title.length > 40 ? ts[0].title.slice(0, 40) + '…' : ts[0].title}”` : plural(ts.length, 'task');

/* ---------- adding ---------- */
export function topOrder(list: string) { return Math.min(0, ...(db().all('task') as Task[]).filter(t => t.list === list && !t.parent).map(t => t.order)) - 1; }
export function endOrder(list: string) { return Math.max(0, ...(db().all('task') as Task[]).filter(t => t.list === list && !t.parent).map(t => t.order)) + 1; }
export function addTask(title: string, f: Partial<Task> = {}) {
  const list = f.list && db().get(f.list) ? f.list : inboxId(uid());
  const t = newTask({ ...f, title: title.trim().slice(0, 2000), list, order: settings().newOnTop ? topOrder(list) : endOrder(list) }, ctx());
  commit([t], 'Task added'); return t.id;
}
export function addStep(parent: string, title: string) {
  const p = T(parent), last = db().kids(parent).at(-1), s = newTask({ title: title.trim().slice(0, 2000), list: p.list, parent, order: (last?.order ?? 0) + 1 }, ctx());
  commit([s], 'Step added'); return s.id;
}

/* ---------- finishing ---------- */
let audio: AudioContext | null = null;
function chime() {
  if (!settings().sound) return;
  try {
    audio ||= new AudioContext(); void audio.resume(); const t = audio.currentTime;
    [[659.3, 0], [987.8, 0.09]].forEach(([hz, at]) => { const o = audio!.createOscillator(), g = audio!.createGain(); o.type = 'sine'; o.frequency.value = hz; g.gain.setValueAtTime(0, t + at); g.gain.linearRampToValueAtTime(0.12, t + at + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, t + at + 0.45); o.connect(g).connect(audio!.destination); o.start(t + at); o.stop(t + at + 0.5); });
  } catch { /* no sound available */ }
}
export function setDone(ids: string[], on: boolean) {
  const ts = live(ids).filter(t => !!t.done !== on); if (!ts.length) return;
  const waiting = on ? ts.filter(t => isBlocked(db(), t)) : [];
  const ops = ts.flatMap(t => on ? complete(db(), t.id, ctx()) : uncomplete(db(), t.id)), nx = ops.find(o => on && o.id.includes('~') && o.f.due && !o.f.parent);
  if (on) { chime(); navigator.vibrate?.(8); }
  done(ops, `${what(ts)} ${on ? 'completed' : 'reopened'}${nx && ts.length === 1 ? `. Next: ${dayLabel(nx.f.due)}` : ''}${waiting.length ? ' (it was waiting on another task)' : ''}`, ts.every(t => t.parent));
}
export const toggleDone = (id: string) => setDone([id], !T(id).done);
export async function del(ids: string[], ask = settings().confirmDelete) {
  const ts = live(roots(ids)); if (!ts.length) return false;
  if (ask && !await confirmBox(ts.length > 1 ? `Delete ${ts.length} tasks?` : ts[0].parent ? 'Delete this step?' : 'Delete this task?', `${what(ts)} will be deleted. You can restore it for 30 days from Settings.`)) return false;
  if (route.task && ts.some(t => t.id === route.task)) closeTask();
  sel.ids.clear(); done(ts.flatMap(t => remove(db(), t.id)), `${what(ts)} deleted`); return true;
}

/* ---------- changing ---------- */
export const patch = (id: string, f: Record<string, any>, label = 'Change') => commit([op(id, f)], label);
export const patchAll = (ids: string[], f: Record<string, any>, label: string) => done(live(ids).map(t => op(t.id, f)), label);
export function setStar(ids: string[], on: boolean) {
  const up = on && settings().starToTop;
  done(live(ids).map((t, i) => op(t.id, { star: on, ...(up && !t.parent ? { order: topOrder(t.list) - i } : {}) })), on ? 'Marked as important' : 'No longer important', ids.length === 1);
}
export function setDay(ids: string[], when: 'today' | 'tomorrow' | null) {
  const c = ctx(), k = mdKey(c.uid), tom = addDays(c.today, 1), auto = settings().dueInMyDay;
  const ts = live(ids);
  done(ts.map(t => op(t.id, { [k]: when === 'today' ? c.today : when === 'tomorrow' ? tom : auto && (t.due === c.today || t.due === tom) ? '-' + t.due : null })), when ? `${what(ts)} added to ${when === 'today' ? 'My Day' : 'Tomorrow'}` : `${what(ts)} removed from the day`);
}
export const isInDay = (t: Task, d: Day) => inDay(t, d, uid(), settings().dueInMyDay);
export function setDue(ids: string[], due: Day | null, time?: string | null) {
  const ts = live(ids);
  done(ts.map(t => op(t.id, { ...reschedule(t, due), ...(time !== undefined && due ? { dueTime: time } : {}) })), due ? `${what(ts)} due ${dayLabel(due).replace(/^(Today|Tomorrow|Yesterday)/, s => s.toLowerCase())}` : 'Due date removed', ids.length === 1 && route.task === ids[0]);
}
export const postpone = (ids: string[], to: 'tomorrow' | 'week' | 'monday') => setDue(ids, to === 'tomorrow' ? addDays(S.today, 1) : to === 'week' ? addDays(S.today, 7) : nextDow(S.today, 1));
export function setRepeat(id: string, r: Repeat | null) {
  const t = T(id); if (!r) return patch(id, { repeat: null }, 'Repeat removed');
  const due = t.due || firstDue(r, S.today); return patch(id, { due, repeat: normalizeRepeat(r, due) }, 'Repeat set');
}
export const skipTo = (id: string, mode: 'next' | 'current') => { const ops = skip(db(), id, ctx(), mode); if (!ops.length) return toast('This was the last one in the series.'); done(ops, `Moved to ${dayLabel(ops[0].f.due)}`); };
export const detachOne = (id: string) => done(detach(db(), id, ctx()), 'This one no longer repeats; the series continues separately');
export function moveTo(ids: string[], list: string) { const ts = live(roots(ids)).filter(t => t.list !== list || t.parent); if (!ts.length) return; const o = topOrder(list); done(ts.flatMap((t, i) => { const m = move(db(), t.id, list); m[0].f.order = o - ts.length + i; return m; }), `${what(ts)} moved to ${db().get(list)?.name}`); }
export function copyTo(ids: string[], list: string) { const ts = live(roots(ids)), o = endOrder(list); done(ts.flatMap((t, i) => copyTree(db(), t.id, ctx(), { list, root: { parent: null, order: o + i, ...(t.list === list ? {} : { section: null }) } })), `${what(ts)} copied to ${db().get(list)?.name}`); }
export const nestUnder = (id: string, under: string) => done(nest(db(), id, under), `Now a step of “${T(under).title}”`);
export const promoteStep = (id: string) => done(promote(db(), id), `“${T(id).title}” is now a task`);
export function toggleTimer(id: string) {
  const t = T(id), now = Date.now(); if (t.timer) return patch(id, stopTimer(t, now), 'Timer stopped');
  // One timer at a time.
  commit([...(db().all('task') as Task[]).filter(x => x.timer && x.createdBy === uid()).map(x => op(x.id, stopTimer(x, now))), op(id, { timer: now })], 'Timer started');
}

/* ---------- lists ---------- */
export const ordKey = () => `ord:${uid()}`, grpKey = () => `grp:${uid()}`;
export const myLists = () => db().all('list').filter(l => l.id !== inboxId(uid())).sort((a, b) => (a[ordKey()] ?? a.created / 1e12) - (b[ordKey()] ?? b.created / 1e12));
export const inbox = () => db().get(inboxId(uid()));
const lastOrd = () => Math.max(0, ...myLists().map(l => l[ordKey()] ?? 0), ...db().all('group').map(g => g.order ?? 0)) + 1;
export function newList(name: string, group?: string | null) { const id = newId(); commit([{ id, type: 'list', f: { name, theme: LIST_THEMES[(myLists().length + 1) % LIST_THEMES.length], created: Date.now(), [ordKey()]: lastOrd(), [grpKey()]: group || null } }], 'List created'); return id; }
export async function askNewList(group?: string) { const n = await promptBox('New list', '', 'Create', 'List name'); if (n) go('list/' + newList(n, group)); }
export async function askNewGroup(listId?: string) { const n = await promptBox('New group', '', 'Create', 'Group name'); if (!n) return; const id = newId(); commit([{ id, type: 'group', f: { name: n, order: lastOrd() } }, ...(listId ? [{ id: listId, type: 'list' as const, f: { [grpKey()]: id } }] : [])], 'Group created'); }
export async function renameList(id: string) {
  const title = route.view === 'list/' + id && document.querySelector<HTMLElement>('.vhead .hname'); if (title) return void setTimeout(() => title.click()); // on screen: edit it right there
  const n = await promptBox('Rename list', db().get(id)!.name, 'Rename', 'List name'); if (n) commit([{ id, type: 'list', f: { name: n } }], 'List renamed'); }
export const patchList = (id: string, f: Record<string, any>, label = 'List changed') => commit([{ id, type: 'list', f }], label);
export function dupList(id: string) { const d = duplicateList(db(), id, ctx(), db().get(id)!.name + ' copy'); done(d.ops, 'List duplicated'); go('list/' + d.id); }
export async function deleteList(id: string) {
  const l = db().get(id)!, ts = (db().all('task') as Task[]).filter(t => t.list === id), n = ts.filter(t => !t.parent).length;
  if (settings().confirmDelete && !await confirmBox(`Delete “${l.name}”?`, n ? `Its ${plural(n, 'task')} will be deleted too. You can undo this right after.` : 'The list is empty.')) return;
  if (route.view === 'list/' + id) go('myday');
  done([...ts.map(t => op(t.id, { del: true })), { id, type: 'list', f: { del: true } }], `List “${l.name}” deleted`);
}
export async function leaveList(id: string) { if (!await confirmBox(`Leave “${db().get(id)!.name}”?`, 'It disappears from your lists. The others keep it.', 'Leave')) return; try { await api('kick', { list: id }); go('myday'); } catch (e) { oops(e); } }
export function listFromTask(id: string) { const t = T(id), lid = newId(); const kids = db().kids(id); done([{ id: lid, type: 'list', f: { name: t.title.slice(0, 200), created: Date.now(), theme: 'lagoon', [ordKey()]: lastOrd() } }, ...(kids.length ? kids.flatMap(k => { const m = move(db(), k.id, lid); m[0].f.order = k.order; return m; }) : move(db(), id, lid)), ...(kids.length ? remove(db(), id).slice(0, 1) : [])], `List “${t.title.slice(0, 40)}” created`); go('list/' + lid); }
export async function addSection(list: string) { const n = await promptBox('New section', '', 'Add', 'Section name'); if (n) commit([{ id: newId(), type: 'section', f: { list, name: n, order: Math.max(0, ...db().all('section').filter(s => s.list === list).map(s => s.order || 0)) + 1 } }], 'Section added'); }
export function deleteSection(id: string) { done([...(db().all('task') as Task[]).filter(t => t.section === id).map(t => op(t.id, { section: null })), { id, type: 'section', f: { del: true } }], 'Section removed; its tasks stay in the list'); }
export function deleteGroup(id: string) { done([...myLists().filter(l => l[grpKey()] === id).map(l => ({ id: l.id, type: 'list' as const, f: { [grpKey()]: null } })), { id, type: 'group', f: { del: true } }], 'Group removed; its lists stay'); }
export function newTag(name: string, color: string) { const id = newId(); commit([{ id, type: 'tag', f: { name, color } }], 'Tag created'); return id; }
export function deleteTag(id: string) { done([...(db().all('task') as Task[]).filter(t => t.tags?.includes(id)).map(t => op(t.id, { tags: t.tags!.filter(x => x !== id) })), { id, type: 'tag', f: { del: true } }], 'Tag deleted'); }

/* ---------- a new day ---------- */
export function rollOverdue() {
  if (settings().overdue !== 'roll') return;
  const late = (db().all('task') as Task[]).filter(t => !t.done && t.due && t.due < S.today && !t.repeat);
  if (late.length) commit(late.map(t => op(t.id, reschedule(t, S.today))), 'Overdue tasks moved to today');
}
export const setPref = (view: string, f: Record<string, any>) => setSettings({ ['view:' + view]: { ...(settings()['view:' + view] || {}), ...f } });
