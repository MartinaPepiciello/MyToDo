import { addDays, diffDays, toUTC, type Day } from '../shared/dates.ts';
import { DEFAULT_TIME, reminderWall, type Reminder, type Repeat, type Task } from '../shared/model.ts';
import { S, settings } from './store.ts';

export const locale = () => { const l = settings().locale; return l === 'auto' ? undefined : l; };
const cache = new Map<string, Intl.DateTimeFormat>();
export function fmt(d: Day | Date, o: Intl.DateTimeFormatOptions) {
  const utc = typeof d === 'string', k = (locale() || '') + JSON.stringify(o) + utc;
  let f = cache.get(k); if (!f) cache.set(k, f = new Intl.DateTimeFormat(locale(), utc ? { ...o, timeZone: 'UTC' } : o));
  return f.format(utc ? toUTC(d) : d);
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const longDay = (d: Day) => cap(fmt(d, { weekday: 'long', day: 'numeric', month: 'long' }));
export function dayLabel(d: Day) {
  const n = diffDays(d, S.today);
  if (n === 0) return 'Today'; if (n === 1) return 'Tomorrow'; if (n === -1) return 'Yesterday';
  return cap(fmt(d, { weekday: 'short', day: 'numeric', month: 'short', ...(d.slice(0, 4) !== S.today.slice(0, 4) ? { year: 'numeric' } : {}) }));
}
export const timeLabel = (t: string) => { const [h, m] = t.split(':').map(Number); return fmt(new Date(2000, 0, 1, h, m), { hour: 'numeric', minute: '2-digit' }); };
export const wallLabel = (w: string) => `${dayLabel(w.slice(0, 10))}, ${timeLabel(w.slice(11, 16))}`;
export const dateTime = (ms: number) => fmt(new Date(ms), { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
export function dueLabel(t: Task) {
  if (!t.due) return '';
  const late = !t.done && t.due < S.today, d = dayLabel(t.due) + (t.dueTime ? ', ' + timeLabel(t.dueTime) : '');
  if (t.start && t.start < t.due && !late) return `${dayLabel(t.start)} – ${d}`;
  return late ? `Overdue, ${d}` : t.due === S.today || diffDays(t.due, S.today) === 1 ? d : `Due ${d}`;
}
export const beforeLabel = (m: number) => m === 0 ? 'When it is due' : m % 10080 === 0 ? `${m / 10080} week${m > 10080 ? 's' : ''} before` : m % 1440 === 0 ? `${m / 1440} day${m > 1440 ? 's' : ''} before` : m % 60 === 0 ? `${m / 60} hour${m > 60 ? 's' : ''} before` : `${m} minutes before`;
export function reminderLabel(t: Task, r: Reminder) { const w = reminderWall(t, r); return r.before != null ? beforeLabel(r.before) + (w ? ` (${wallLabel(w)})` : '') : w ? wallLabel(w) : ''; }
export function weekdayName(d: number, style: 'narrow' | 'short' | 'long' = 'short') { return fmt(addDays('2026-12-20', d), { weekday: style }); }
export function repeatLabel(r: Repeat) {
  const u = { day: 'day', week: 'week', month: 'month', year: 'year' }[r.unit];
  let s = r.unit === 'week' && r.n === 1 && r.days?.length === 5 && !r.days.includes(0) && !r.days.includes(6) ? 'Repeats every weekday' : r.n === 1 ? `Repeats every ${u}` : `Repeats every ${r.n} ${u}s`;
  if (r.unit === 'week' && r.days?.length && !s.endsWith('weekday')) { const w = settings().weekStart; s += ' on ' + [...r.days].sort((a, b) => (a - w + 7) % 7 - (b - w + 7) % 7).map(d => weekdayName(d, r.days!.length > 2 ? 'short' : 'long')).join(', '); }
  if (r.unit === 'month' && r.dom) s += ` on day ${r.dom}`;
  if (r.after) s += ', counted from completion';
  if (r.until) s += `, until ${dayLabel(r.until)}`;
  if (r.count) s += `, ${r.count} left`;
  return s;
}
export const minutes = (m: number) => m < 60 ? `${Math.round(m)} min` : `${Math.floor(m / 60)} h${Math.round(m % 60) ? ` ${Math.round(m % 60)} min` : ''}`;
export const bytes = (n: number) => n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`;
export const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
/** Next half hour, at least 2 hours away: "Later today". Null late in the evening. */
export function laterToday(): string | null { const d = new Date(); const h = d.getHours() + 3; return h > 23 ? null : `${S.today}T${String(h).padStart(2, '0')}:00`; }
export { DEFAULT_TIME };
