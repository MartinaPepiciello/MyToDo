import { addDays, addMinutes, addMonths, diffDays, dow, isDay, startOfWeek, type Day } from './dates.ts';

export type Kind = 'list' | 'group' | 'section' | 'task' | 'tag' | 'filter' | 'settings';
export const KINDS: Kind[] = ['list', 'group', 'section', 'task', 'tag', 'filter', 'settings'];
export interface Op { id: string; type: Kind; f: Record<string, any>; ts?: number }

/** Everything that syncs is an Ent: an id, a type and a flat bag of fields. */
export interface Ent { id: string; type: Kind; owner?: string; [field: string]: any }
export interface Repeat { n: number; unit: 'day' | 'week' | 'month' | 'year'; days?: number[]; dom?: number; until?: Day; count?: number; after?: boolean }
export interface Reminder { id: string; at?: string; before?: number }
export interface FileRef { id: string; name: string; size: number; type: string }
export interface Task extends Ent {
  title: string; list: string; parent?: string | null; section?: string | null; order: number;
  done?: boolean; doneAt?: number | null; star?: boolean; priority?: number; due?: Day | null; dueTime?: string | null; start?: Day | null;
  reminders?: Reminder[]; repeat?: Repeat | null; note?: string; color?: string | null; tags?: string[]; progress?: number | null;
  estimate?: number | null; log?: { s: number; e: number }[]; timer?: number | null; blockedBy?: string[]; links?: string[];
  files?: FileRef[]; assignee?: string | null; created?: number; createdBy?: string; next?: string | null; rep?: Repeat | null;
}
export interface Db { get(id: string): Ent | undefined; kids(id: string): Task[]; all(type: Kind): Ent[] }
export interface Ctx { uid: string; now: number; today: Day; weekStart?: number }

export const MAX_DEPTH = 4;
export const newId = () => {
  const b = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(b, x => (x % 36).toString(36)).join('') + Date.now().toString(36).slice(-5);
};
export const inboxId = (uid: string) => `inbox:${uid}`;
export const settingsId = (uid: string) => `settings:${uid}`;
export const COLORS = ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink', 'brown', 'gray'] as const;
export const LIST_THEMES = ['lagoon', 'forest', 'iris', 'coral', 'amber', 'sky', 'rose', 'moss'];
export const PRIORITIES = ['none', 'low', 'medium', 'high'] as const;

/* ---------- My Day ---------- */
// md:<user> holds the day a task was picked for, or "-<day>" when it was taken off that day.
export const mdKey = (uid: string) => `md:${uid}`;
export function inDay(t: Ent, day: Day, uid: string, dueToo: boolean) {
  const md = t[mdKey(uid)];
  return md === day || (dueToo && t.due === day && md !== '-' + day);
}

/* ---------- Smart lists ---------- */
export const SMART = ['myday', 'tomorrow', 'important', 'planned', 'due', 'all', 'completed', 'assigned', 'calendar'] as const;
export type Smart = typeof SMART[number];
export const firstReminder = (t: Task) => (t.reminders || []).map(r => reminderWall(t, r)).filter(Boolean).sort()[0] as string | undefined;
export const planDate = (t: Task): Day | undefined => t.due || t.start || firstReminder(t)?.slice(0, 10) || undefined;
export function inSmart(t: Task, v: string, c: Ctx, dueInMyDay = true): boolean {
  switch (v) {
    case 'myday': return inDay(t, c.today, c.uid, dueInMyDay);
    case 'tomorrow': return inDay(t, addDays(c.today, 1), c.uid, dueInMyDay);
    case 'important': return !!t.star;
    case 'planned': case 'calendar': return !!planDate(t);
    case 'due': return t.due === c.today;
    case 'all': return !t.parent;
    case 'completed': return !t.parent && !!t.done;
    case 'assigned': return t.assignee === c.uid;
  }
  return false;
}

/* ---------- Filters (list filter bar + custom smart lists) ---------- */
export interface Filter { star?: boolean; tags?: string[]; colors?: string[]; priorities?: number[]; lists?: string[]; due?: string; text?: string; assignee?: string }
export const DUE_WINDOWS: Record<string, string> = { overdue: 'Overdue', today: 'Due today', tomorrow: 'Due tomorrow', week: 'Next 7 days', month: 'Next 30 days', any: 'Has a due date', none: 'No due date' };
export function dueWindow(due: Day | null | undefined, w: string, today: Day) {
  if (w === 'none') return !due;
  if (!due) return false;
  const d = diffDays(due, today);
  return w === 'any' || (w === 'overdue' ? d < 0 : w === 'today' ? d === 0 : w === 'tomorrow' ? d === 1 : w === 'week' ? d >= 0 && d <= 7 : w === 'month' ? d >= 0 && d <= 30 : true);
}
export function matches(t: Task, f: Filter, today: Day) {
  if (f.star && !t.star) return false;
  if (f.tags?.length && !f.tags.some(x => t.tags?.includes(x))) return false;
  if (f.colors?.length && !f.colors.includes(t.color || '')) return false;
  if (f.priorities?.length && !f.priorities.includes(t.priority || 0)) return false;
  if (f.lists?.length && !f.lists.includes(t.list)) return false;
  if (f.assignee && t.assignee !== f.assignee) return false;
  if (f.due && !dueWindow(t.due, f.due, today)) return false;
  if (f.text && !(t.title + '\n' + (t.note || '')).toLowerCase().includes(f.text.toLowerCase())) return false;
  return true;
}
export const filterSize = (f?: Filter) => f ? Object.values(f).filter(v => Array.isArray(v) ? v.length : v).length : 0;

/* ---------- Reminders ---------- */
export const DEFAULT_TIME = '09:00';
/** Wall-clock time of a reminder; relative ones hang off the due date. */
export function reminderWall(t: { due?: Day | null; dueTime?: string | null }, r: Reminder): string | undefined {
  if (r.at) return r.at;
  if (r.before == null || !t.due) return undefined;
  return addMinutes(`${t.due}T${t.dueTime || DEFAULT_TIME}`, -r.before);
}

/* ---------- Repeats ---------- */
function step(r: Repeat, d: Day, weekStart: number): Day {
  const n = Math.max(1, r.n | 0);
  if (r.unit === 'day') return addDays(d, n);
  if (r.unit === 'month') return addMonths(d, n, r.dom);
  if (r.unit === 'year') return addMonths(d, 12 * n, r.dom);
  const days = r.days?.length ? r.days : [dow(d)];
  const w0 = startOfWeek(d, weekStart);
  for (let i = 1; i <= 7 * n + 7; i++) {
    const x = addDays(d, i);
    if (days.includes(dow(x)) && (diffDays(startOfWeek(x, weekStart), w0) / 7) % n === 0) return x;
  }
  return addDays(d, 7 * n);
}
/** Next occurrence after `due`, optionally the first one on or after `notBefore`. Null when the series has ended. */
export function nextOccurrence(r: Repeat, due: Day, notBefore?: Day, weekStart = 1): { due: Day; repeat: Repeat } | null {
  let d = due, count = r.count;
  for (let i = 0; i < 20000; i++) {
    if (count != null && --count < 1) return null;
    d = step(r, d, weekStart);
    if (r.until && d > r.until) return null;
    if (!notBefore || d >= notBefore) return { due: d, repeat: count != null ? { ...r, count } : r };
  }
  return null;
}
export function normalizeRepeat(r: Repeat, due: Day): Repeat {
  const o: Repeat = { n: Math.min(999, Math.max(1, r.n | 0 || 1)), unit: r.unit };
  if (r.unit === 'week') o.days = r.days?.length ? [...new Set(r.days)].sort() : [dow(due)];
  if (r.unit === 'month' || r.unit === 'year') o.dom = r.dom ?? Number(due.slice(8));
  if (r.until && isDay(r.until)) o.until = r.until;
  if (r.count) o.count = Math.max(1, r.count | 0);
  if (r.after) o.after = true;
  return o;
}
/** First sensible due date when a repeat is set on a task that has none. */
export function firstDue(r: Repeat, today: Day): Day {
  if (r.unit !== 'week' || !r.days?.length) return today;
  for (let i = 0; i < 7; i++) if (r.days.includes(dow(addDays(today, i)))) return addDays(today, i);
  return today;
}
const DN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const isWeekdays = (d?: number[]) => d?.length === 5 && [1, 2, 3, 4, 5].every(x => d.includes(x));
/** Readable text that parseRepeat() reads back: "every 2 weeks on Mon, Fri until 2027-03-01". */
export function repeatText(r: Repeat): string {
  let s = r.unit === 'week' && r.n === 1 && isWeekdays(r.days) ? 'every weekday' : r.n === 1 ? `every ${r.unit}` : `every ${r.n} ${r.unit}s`;
  if (r.unit === 'week' && r.days?.length && s !== 'every weekday') s += ' on ' + [...r.days].sort((a, b) => (a + 6) % 7 - (b + 6) % 7).map(d => DN[d]).join(', ');
  if (r.until) s += ` until ${r.until}`;
  if (r.count) s += ` for ${r.count} times`;
  if (r.after) s += ' after completion';
  return s;
}
export function parseRepeat(text: string): Repeat | null {
  const s = text.trim().toLowerCase();
  if (!s) return null;
  const until = s.match(/until (\d{4}-\d\d-\d\d)/)?.[1], count = s.match(/(?:for )?(\d+) times/)?.[1];
  let r: Repeat | null = null;
  if (/week ?days?\b/.test(s)) r = { n: 1, unit: 'week', days: [1, 2, 3, 4, 5] };
  else {
    const m = s.match(/every (?:(\d+) )?(day|week|month|year)s?/);
    if (m) r = { n: Number(m[1] || 1), unit: m[2] as Repeat['unit'] };
    else if (/^daily/.test(s)) r = { n: 1, unit: 'day' };
    else if (/^weekly/.test(s)) r = { n: 1, unit: 'week' };
    else if (/^monthly/.test(s)) r = { n: 1, unit: 'month' };
    else if (/^(yearly|annually)/.test(s)) r = { n: 1, unit: 'year' };
    const on = s.match(/ on ([a-z, ]+?)(?= until| for \d| after|$)/)?.[1];
    if (r?.unit === 'week' && on) r.days = DN.flatMap((d, i) => on.includes(d.toLowerCase()) ? [i] : []);
  }
  if (!r || r.n < 1) return null;
  if (until && isDay(until)) r.until = until;
  if (count) r.count = Number(count);
  if (/after (completion|done)/.test(s)) r.after = true;
  return r;
}

/* ---------- Tree helpers ---------- */
export function descendants(db: Db, id: string): Task[] {
  const out: Task[] = [], seen = new Set([id]);
  const walk = (x: string) => { for (const k of db.kids(x)) if (!seen.has(k.id)) { seen.add(k.id); out.push(k); walk(k.id); } };
  walk(id);
  return out;
}
export function depthOf(db: Db, id: string) { let d = 0, t = db.get(id); while (t?.parent && d < 20) { d++; t = db.get(t.parent); } return d; }
export function heightOf(db: Db, id: string, guard = 0): number { const k = db.kids(id); return k.length && guard < 20 ? 1 + Math.max(...k.map(x => heightOf(db, x.id, guard + 1))) : 0; }
export function rootOf(db: Db, t: Task): Task { let x = t, i = 0; while (x.parent && i++ < 20) { const p = db.get(x.parent) as Task | undefined; if (!p) break; x = p; } return x; }
export function canNest(db: Db, id: string, under: string) {
  if (id === under || descendants(db, id).some(k => k.id === under)) return false;
  return depthOf(db, under) + 1 + heightOf(db, id) <= MAX_DEPTH;
}
export function stepCount(db: Db, id: string) { const k = db.kids(id); return { done: k.filter(x => x.done).length, total: k.length }; }
/** 0-100: the manual value when set, otherwise worked out from steps. Null when there is nothing to measure. */
export function progressOf(db: Db, t: Task, guard = 0): number | null {
  if (t.done) return 100;
  if (t.progress != null) return t.progress;
  const k = db.kids(t.id);
  if (!k.length || guard > 6) return null;
  return Math.round(k.reduce((s, x) => s + (progressOf(db, x, guard + 1) ?? 0), 0) / k.length);
}
export const isBlocked = (db: Db, t: Task) => !t.done && (t.blockedBy || []).some(id => { const b = db.get(id); return b && !b.del && !b.done; });
export const trackedMs = (t: Task, now: number) => (t.log || []).reduce((s, x) => s + x.e - x.s, 0) + (t.timer ? Math.max(0, now - t.timer) : 0);

/* ---------- Actions: each returns the field changes to apply ---------- */
export function newTask(f: Partial<Task> & { title: string; list: string }, c: Ctx): Op {
  return { id: f.id || newId(), type: 'task', f: strip({ order: 0, created: c.now, createdBy: c.uid, ...f }) };
}
const strip = (o: Record<string, any>) => { const { id, type, owner, ...f } = o; return f; };
const task = (id: string, f: Record<string, any>): Op => ({ id, type: 'task', f });
const shiftWall = (at: string, days: number) => addDays(at.slice(0, 10), days) + at.slice(10);

/** Fields that belong to one occurrence or one person and are not carried into copies. */
function clean(t: Task) {
  const f = strip(t);
  for (const k of Object.keys(f)) if (/^(md|mo):/.test(k)) delete f[k];
  for (const k of ['done', 'doneAt', 'doneBy', 'timer', 'log', 'next', 'rep', 'del']) delete f[k];
  return f;
}
export function copyTree(db: Db, id: string, c: Ctx, o: { list?: string; idFor?: (t: Task) => string; root?: Record<string, any>; shift?: number; keepDone?: boolean } = {}): Op[] {
  const t = db.get(id) as Task, idFor = o.idFor || (() => newId()), map = new Map<string, string>(), ops: Op[] = [];
  for (const x of [t, ...descendants(db, id)]) {
    const nid = idFor(x); map.set(x.id, nid);
    const f = clean(x), s = o.shift || 0;
    if (o.keepDone && x.done) { f.done = true; f.doneAt = x.doneAt; }
    f.created = c.now; f.createdBy = c.uid;
    if (o.list) { if (o.list !== x.list) { f.section = null; f.assignee = null; } f.list = o.list; }
    if (s) {
      if (f.due) f.due = addDays(f.due, s);
      if (f.start) f.start = addDays(f.start, s);
      if (f.reminders) f.reminders = f.reminders.map((r: Reminder) => r.at ? { ...r, at: shiftWall(r.at, s) } : r);
    }
    if (x !== t) f.parent = map.get(x.parent!) || nid;
    else Object.assign(f, o.root);
    ops.push(task(nid, f));
  }
  return ops;
}
const seriesId = (id: string) => id.split('~')[0];
/** Deterministic ids: two offline devices finishing the same occurrence create one next task, not two. */
function spawnNext(db: Db, t: Task, c: Ctx, notBefore?: Day) {
  const base = t.repeat!.after ? c.today : t.due || c.today;
  const nx = nextOccurrence(t.repeat!, base, notBefore, c.weekStart);
  if (!nx) return { ops: [] as Op[], id: null };
  const ops = copyTree(db, t.id, c, { idFor: x => `${seriesId(x.id)}~${nx.due.replaceAll('-', '')}`, shift: t.due ? diffDays(nx.due, t.due) : 0, root: { due: nx.due, repeat: nx.repeat, progress: null } });
  for (const o of ops) Object.assign(o.f, { del: false, done: false, doneAt: null });
  return { ops, id: ops[0].id };
}
export function complete(db: Db, id: string, c: Ctx): Op[] {
  const t = db.get(id) as Task;
  if (!t || t.done) return [];
  const f: Record<string, any> = { done: true, doneAt: c.now, doneBy: c.uid };
  if (t.timer) Object.assign(f, stopTimer(t, c.now));
  if (!t.repeat || t.parent) return [task(id, f)];
  const nx = spawnNext(db, t, c, t.repeat.after ? undefined : c.today);
  return [task(id, { ...f, repeat: null, rep: t.repeat, next: nx.id }), ...nx.ops];
}
export function uncomplete(db: Db, id: string): Op[] {
  const t = db.get(id) as Task;
  if (!t?.done) return [];
  const f: Record<string, any> = { done: false, doneAt: null, doneBy: null }, ops: Op[] = [];
  const nx = t.next ? db.get(t.next) as Task : undefined;
  if (nx && !nx.done && !nx.del) { ops.push(...remove(db, nx.id)); Object.assign(f, { repeat: t.rep, rep: null, next: null }); }
  return [task(id, f), ...ops];
}
/** Completed tasks old enough to delete, with their steps. Only in lists this person owns, so nobody empties someone else's list. */
export const oldDone = (db: Db, uid: string, days: number, now: number): Task[] => days > 0 ? (db.all('task') as Task[]).filter(t => !t.parent && t.done && !!t.doneAt && t.doneAt < now - days * 864e5 && db.get(t.list)?.owner === uid) : [];
export const remove = (db: Db, id: string): Op[] => [db.get(id) as Task, ...descendants(db, id)].filter(Boolean).map(t => task(t.id, { del: true }));
export function move(db: Db, id: string, list: string): Op[] {
  return [task(id, { list, parent: null, section: null, assignee: null }), ...descendants(db, id).map(k => task(k.id, { list, assignee: null }))];
}
export function nest(db: Db, id: string, under: string): Op[] {
  const p = db.get(under) as Task, last = db.kids(under).at(-1);
  return [task(id, { parent: under, list: p.list, section: null, repeat: null, order: (last?.order ?? 0) + 1 }), ...descendants(db, id).filter(k => k.list !== p.list).map(k => task(k.id, { list: p.list }))];
}
export function promote(db: Db, id: string): Op[] {
  const r = rootOf(db, db.get(id) as Task);
  return [task(id, { parent: null, section: r.section ?? null, order: r.order + 0.001 })];
}
/** Moves a repeating task to a later date without completing it. mode "current" = first occurrence from today on. */
export function skip(db: Db, id: string, c: Ctx, mode: 'next' | 'current'): Op[] {
  const t = db.get(id) as Task;
  if (!t?.repeat || !t.due) return [];
  const nx = nextOccurrence(t.repeat, t.due, mode === 'current' ? c.today : undefined, c.weekStart);
  if (!nx) return [];
  return [task(id, { repeat: nx.repeat, ...reschedule(t, nx.due) }), ...descendants(db, id).map(k => task(k.id, { done: false, doneAt: null, ...(k.due ? reschedule(k, addDays(k.due, diffDays(nx.due, t.due!))) : {}) }))];
}
/** Splits one occurrence off its series so it can be edited alone. */
export function detach(db: Db, id: string, c: Ctx): Op[] {
  const t = db.get(id) as Task;
  if (!t?.repeat) return [];
  const nx = spawnNext(db, { ...t, repeat: { ...t.repeat, after: false } }, c);
  if (nx.id && t.repeat.after) nx.ops[0].f.repeat = { ...nx.ops[0].f.repeat, after: true };
  return [task(id, { repeat: null }), ...nx.ops];
}
/** New due date; start date and fixed reminders move along by the same number of days. */
export function reschedule(t: Task, due: Day | null): Record<string, any> {
  if (!due) return { due: null, dueTime: null, repeat: null, reminders: (t.reminders || []).filter(r => r.at) };
  const f: Record<string, any> = { due };
  if (t.due && due !== t.due) {
    const s = diffDays(due, t.due);
    if (t.start) f.start = addDays(t.start, s);
    if (t.reminders?.some(r => r.at)) f.reminders = t.reminders.map(r => r.at ? { ...r, at: shiftWall(r.at, s) } : r);
  } else if (t.start && t.start > due) f.start = due;
  if (t.repeat && (t.repeat.unit === 'month' || t.repeat.unit === 'year')) f.repeat = { ...t.repeat, dom: Number(due.slice(8)) };
  return f;
}
export const stopTimer = (t: Task, now: number) => ({ timer: null, log: [...(t.log || []), { s: t.timer!, e: Math.max(t.timer!, now) }] });

/** What would put things back the way they were. */
export const inverse = (get: (id: string) => Ent | undefined, ops: Op[]): Op[] => {
  const first = new Map<string, Op>();
  for (const o of ops) {
    const e = get(o.id), p = first.get(o.id) || { id: o.id, type: o.type, f: e ? {} : { del: true } };
    if (e) for (const k of Object.keys(o.f)) if (!(k in p.f)) p.f[k] = e[k] ?? (k === 'del' ? false : null);
    first.set(o.id, p);
  }
  return [...first.values()];
};
export function duplicateList(db: Db, id: string, c: Ctx, name: string): { id: string; ops: Op[] } {
  const l = db.get(id)!, nid = newId(), secs = new Map<string, string>();
  const ops: Op[] = [{ id: nid, type: 'list', f: { name, emoji: l.emoji ?? null, theme: l.theme ?? null, bg: l.bg ?? null, created: c.now, [`ord:${c.uid}`]: (l[`ord:${c.uid}`] ?? 0) + 0.5, [`grp:${c.uid}`]: l[`grp:${c.uid}`] ?? null } }];
  for (const s of db.all('section')) if (s.list === id) { const n = newId(); secs.set(s.id, n); ops.push({ id: n, type: 'section', f: { list: nid, name: s.name, order: s.order } }); }
  for (const t of db.all('task') as Task[]) if (t.list === id && !t.parent) ops.push(...copyTree(db, t.id, c, { list: nid, keepDone: true, root: { section: t.section ? secs.get(t.section) ?? null : null } }));
  return { id: nid, ops };
}
