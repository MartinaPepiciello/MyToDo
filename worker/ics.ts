import { addDays, addMinutes } from '../shared/dates.ts';
import type { Db, Repeat, Task } from '../shared/model.ts';

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const enc = new TextEncoder();
/** Lines over 75 bytes must be folded. */
const fold = (l: string) => { let out = '', n = 0; for (const ch of l) { const b = enc.encode(ch).length; if (n + b > 74) { out += '\r\n '; n = 1; } out += ch; n += b; } return out; };
const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]|\.\d+/g, '');
// No zone suffix: "9:00" stays 9:00 across daylight saving and wherever you are.
const local = (w: string) => w.replace(/[-:]/g, '') + '00';
const BY = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
function rrule(r: Repeat, timed: boolean) {
  let s = `RRULE:FREQ=${{ day: 'DAILY', week: 'WEEKLY', month: 'MONTHLY', year: 'YEARLY' }[r.unit]};INTERVAL=${r.n}`;
  if (r.unit === 'week' && r.days?.length) s += ';BYDAY=' + r.days.map(d => BY[d]).join(',');
  if (r.count) s += `;COUNT=${r.count}`; else if (r.until) s += `;UNTIL=${r.until.replaceAll('-', '')}${timed ? 'T235959' : ''}`;
  return s;
}
export function calendarFeed(db: Db, tz: string, origin: string) {
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//My ToDo//EN', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:My ToDo', `X-WR-TIMEZONE:${tz}`];
  for (const t of db.all('task') as Task[]) {
    if (!t.due || t.done) continue;
    L.push('BEGIN:VEVENT', `UID:${t.id}@my-todo`, `DTSTAMP:${stamp(t.created || Date.now())}`);
    if (t.dueTime) { const w = `${t.due}T${t.dueTime}`; L.push(`DTSTART:${local(w)}`, `DTEND:${local(addMinutes(w, t.estimate || 30))}`); }
    else L.push(`DTSTART;VALUE=DATE:${(t.start && t.start < t.due ? t.start : t.due).replaceAll('-', '')}`, `DTEND;VALUE=DATE:${addDays(t.due, 1).replaceAll('-', '')}`);
    // "After completion" repeats have no fixed calendar dates, so only the current one is shown.
    if (t.repeat && !t.repeat.after) L.push(rrule(t.repeat, !!t.dueTime));
    L.push(`SUMMARY:${esc(t.title)}`);
    const d = [db.get(t.list)?.name, t.note].filter(Boolean).join('\n'); if (d) L.push(`DESCRIPTION:${esc(d.slice(0, 2000))}`);
    L.push(`URL:${origin}/#/planned/t/${t.id}`, 'END:VEVENT');
  }
  L.push('END:VCALENDAR');
  return L.map(fold).join('\r\n') + '\r\n';
}
