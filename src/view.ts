// Turns a view (My Day, a list, a saved filter...) into sorted groups of tasks.
import { addDays, diffDays, startOfWeek, type Day } from '../shared/dates.ts';
import { COLORS, PRIORITIES, SMART, inSmart, matches, mdKey, planDate, type Ent, type Filter, type Task } from '../shared/model.ts';
import { S, ctx, db, settings, uid } from './store.ts';
import { dayLabel, fmt } from './format.ts';
import { inbox, myLists } from './actions.ts';

export type Sort = 'manual' | 'star' | 'priority' | 'due' | 'myday' | 'alpha' | 'created' | 'list' | 'done';
export type Group = 'none' | 'section' | 'date' | 'list' | 'tag' | 'priority' | 'done';
export interface Prefs { sort: Sort; desc: boolean; sort2: Sort; group: Group; layout: 'list' | 'grid' | 'board'; showDone: boolean; filter: Filter }
export const SORTS: Record<Sort, string> = { manual: 'My order', star: 'Importance', priority: 'Priority', due: 'Due date', myday: 'Added to My Day', alpha: 'Alphabetically', created: 'Creation date', list: 'List', done: 'Completion date' };
export const GROUPS: Record<Group, string> = { none: 'No grouping', section: 'Section', date: 'Date', list: 'List', tag: 'Tag', priority: 'Priority', done: 'Completion date' };
export const isSmart = (v: string) => (SMART as readonly string[]).includes(v);
export const listOf = (v: string) => v.startsWith('list/') ? v.slice(5) : null;

export function prefs(v: string): Prefs {
  const p = settings()['view:' + v] || {};
  const base: Prefs = { sort: v === 'completed' ? 'done' : v === 'planned' || v === 'due' ? 'due' : 'manual', desc: false, sort2: 'manual', group: listOf(v) ? 'section' : v === 'planned' ? 'date' : v === 'all' ? 'list' : v === 'completed' ? 'done' : 'none', layout: 'list', showDone: v !== 'planned' && v !== 'important' && v !== 'all' && v !== 'due' && !v.startsWith('filter/'), filter: {} };
  return { ...base, ...p };
}
export const canGroup = (v: string): Group[] => ['none', ...(listOf(v) ? ['section' as const] : ['list' as const]), 'date', 'tag', 'priority', ...(v === 'completed' ? ['done' as const] : [])];

const moKey = () => `mo:${uid()}`;
const listRank = () => new Map([inbox(), ...myLists()].filter(Boolean).map((l, i) => [l!.id, i]));
function comparator(sort: Sort, desc: boolean, v: string): (a: Task, b: Task) => number {
  const s = desc ? -1 : 1, day = v === 'myday' || v === 'tomorrow', rank = listRank(), mo = moKey(), md = mdKey(uid());
  const by = (f: (t: Task) => any, empty: any) => (a: Task, b: Task) => { const x = f(a), y = f(b); if (x == null || y == null) return x == null && y == null ? 0 : x == null ? 1 : -1; void empty; return x < y ? -s : x > y ? s : 0; };
  switch (sort) {
    case 'star': return (a, b) => s * (Number(!!b.star) - Number(!!a.star));
    case 'priority': return (a, b) => s * ((b.priority || 0) - (a.priority || 0));
    case 'due': return by(t => { const d = planDate(t); return d ? d + (t.due === d ? t.dueTime || '99' : '99') : null; }, null);
    case 'myday': return by(t => t[md] && t[md][0] !== '-' ? t[md] : null, null);
    case 'alpha': { const c = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }); return (a, b) => s * c.compare(a.title, b.title); }
    case 'created': return (a, b) => s * ((b.created || 0) - (a.created || 0));
    case 'done': return (a, b) => s * ((b.doneAt || 0) - (a.doneAt || 0));
    case 'list': return (a, b) => s * ((rank.get(a.list) ?? 999) - (rank.get(b.list) ?? 999));
    default: return (a, b) => day ? (a[mo] ?? a.order) - (b[mo] ?? b.order) : listOf(v) ? a.order - b.order : (rank.get(a.list) ?? 999) - (rank.get(b.list) ?? 999) || a.order - b.order;
  }
}
export function sorter(v: string, p: Prefs) { const a = comparator(p.sort, p.desc, v), b = comparator(p.sort2, false, v); return (x: Task, y: Task) => a(x, y) || b(x, y) || x.order - y.order || (x.id < y.id ? -1 : 1); }

export function inView(t: Task, v: string): boolean {
  const l = listOf(v); if (l) return t.list === l && !t.parent;
  if (v.startsWith('filter/')) { const f = db().get(v.slice(7)); return !!f && !t.parent && matches(t, f.filter || {}, S.today); }
  return inSmart(t, v, ctx(), settings().dueInMyDay);
}
export interface GroupOut { key: string; title: string; tasks: Task[]; section?: Ent; color?: string; set?: (t: Task) => Record<string, any> }
export interface ViewOut { groups: GroupOut[]; done: Task[]; total: number; hidden: number }

export function build(v: string): ViewOut {
  const p = prefs(v), all = (db().all('task') as Task[]).filter(t => inView(t, v)), shown = all.filter(t => matches(t, p.filter, S.today)), cmp = sorter(v, p);
  const onlyDone = v === 'completed', open = shown.filter(t => onlyDone || !t.done).sort(cmp);
  const done = onlyDone || !p.showDone ? [] : shown.filter(t => t.done && (v !== 'myday' || true)).sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0));
  return { groups: grouped(v, p.group, open), done, total: all.length, hidden: all.length - shown.length };
}
function grouped(v: string, g: Group, ts: Task[]): GroupOut[] {
  const pick = (f: (t: Task) => boolean) => ts.filter(f), c = S.today;
  if (g === 'section') {
    const l = listOf(v), secs = db().all('section').filter(s => s.list === l).sort((a, b) => a.order - b.order), known = new Set(secs.map(s => s.id));
    return [{ key: '', title: '', tasks: pick(t => !t.section || !known.has(t.section)), set: () => ({ section: null }) }, ...secs.map(s => ({ key: s.id, title: s.name, section: s, tasks: pick(t => t.section === s.id), set: () => ({ section: s.id }) }))];
  }
  if (g === 'date') {
    const d = (t: Task) => planDate(t), t2 = addDays(c, 2), t6 = addDays(c, 6);
    const to = (x: Day) => (t: Task) => t.due === x ? {} : { due: x };
    return [
      { key: 'earlier', title: 'Earlier', color: 'var(--late)', tasks: pick(t => !!d(t) && d(t)! < c) }, { key: 'today', title: 'Today', tasks: pick(t => d(t) === c), set: to(c) }, { key: 'tomorrow', title: 'Tomorrow', tasks: pick(t => d(t) === addDays(c, 1)), set: to(addDays(c, 1)) },
      { key: 'week', title: `${dayLabel(t2)} to ${dayLabel(t6)}`, tasks: pick(t => !!d(t) && d(t)! >= t2 && d(t)! <= t6) }, { key: 'later', title: 'Later', tasks: pick(t => !!d(t) && d(t)! > t6) }, { key: 'none', title: 'No date', tasks: pick(t => !d(t)) },
    ].filter(x => x.tasks.length);
  }
  if (g === 'list') return [inbox(), ...myLists()].filter(Boolean).map(l => ({ key: l!.id, title: (l!.emoji ? l!.emoji + ' ' : '') + l!.name, tasks: pick(t => t.list === l!.id) })).filter(x => x.tasks.length);
  if (g === 'priority') return [3, 2, 1, 0].map(n => ({ key: String(n), title: ['No priority', 'Low', 'Medium', 'High'][n], tasks: pick(t => (t.priority || 0) === n), set: () => ({ priority: n }) })).filter(x => x.tasks.length);
  if (g === 'tag') {
    const tags = db().all('tag').filter(x => ts.some(t => t.tags?.includes(x.id))).sort((a, b) => a.name.localeCompare(b.name)), ids = new Set(tags.map(x => x.id));
    return [...tags.map(x => ({ key: x.id, title: x.name, color: `var(--c-${x.color})`, tasks: pick(t => !!t.tags?.includes(x.id)), set: (t: Task) => t.tags?.includes(x.id) ? {} : { tags: [...(t.tags || []), x.id] } })), { key: 'none', title: 'No tag', tasks: pick(t => !t.tags?.some(x => ids.has(x))), set: () => ({ tags: [] }) }].filter(x => x.tasks.length);
  }
  if (g === 'done') {
    const ws = settings().weekStart, day = (t: Task) => { const d = new Date(t.doneAt || 0); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    const w = startOfWeek(c, ws), m = new Map<string, GroupOut>();
    for (const t of ts) {
      const d = day(t), [key, title] = d >= w ? [d, dayLabel(d)] : diffDays(w, d) <= 7 ? ['lastweek', 'Last week'] : [d.slice(0, 7), fmt(d.slice(0, 7) + '-01', { month: 'long', year: 'numeric' })];
      if (!m.has(key)) m.set(key, { key, title, tasks: [] }); m.get(key)!.tasks.push(t);
    }
    return [...m.values()];
  }
  return [{ key: '', title: '', tasks: ts }];
}
export function counts() {
  const out: Record<string, number> = {}, late = { n: 0 }, c = ctx(), dueToo = settings().dueInMyDay, filters = db().all('filter');
  for (const t of db().all('task') as Task[]) {
    if (t.done) { if (!t.parent) out.completed = (out.completed || 0) + 1; continue; }
    if (!t.parent) out['list/' + t.list] = (out['list/' + t.list] || 0) + 1;
    for (const s of SMART) if (s !== 'completed' && inSmart(t, s, c, dueToo)) out[s] = (out[s] || 0) + 1;
    if (!t.parent) for (const f of filters) if (matches(t, f.filter || {}, S.today)) out['filter/' + f.id] = (out['filter/' + f.id] || 0) + 1;
    if (t.due && t.due < c.today) late.n++;
  }
  return { ...out, late: late.n } as Record<string, number>;
}

/* ---------- moving by hand ---------- */
/** New positions so `ids` land right before `before` (or at the end) of `row`. */
export function reorder(v: string, row: Task[], ids: string[], before: string | null): Map<string, Record<string, any>> {
  const key = v === 'myday' || v === 'tomorrow' ? moKey() : 'order', at = (t: Task): number => key === 'order' ? t.order : t[key] ?? t.order;
  const rest = row.filter(t => !ids.includes(t.id)), i = before ? rest.findIndex(t => t.id === before) : rest.length, out = new Map<string, Record<string, any>>();
  const lo = i > 0 ? at(rest[i - 1]) : null, hi = i < rest.length && i >= 0 ? at(rest[i]) : null;
  if (lo != null && hi != null && hi - lo < 1e-6) { // no room left between neighbours: number the row afresh
    const full = [...rest.slice(0, i).map(t => t.id), ...ids, ...rest.slice(i).map(t => t.id)]; full.forEach((id, n) => out.set(id, { [key]: n + 1 })); return out;
  }
  ids.forEach((id, n) => out.set(id, { [key]: lo == null && hi == null ? n + 1 : lo == null ? hi! - ids.length + n : hi == null ? lo + n + 1 : lo + (hi - lo) * (n + 1) / (ids.length + 1) }));
  return out;
}
export { COLORS, PRIORITIES };
