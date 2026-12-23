// Dates are plain "YYYY-MM-DD" strings and times "HH:MM", so they mean the same day on every device.
export type Day = string;

const pad = (n: number) => String(n).padStart(2, '0');
export const toUTC = (d: Day) => { const [y, m, x] = d.split('-').map(Number); return Date.UTC(y, m - 1, x); };
export const fromUTC = (ms: number): Day => { const d = new Date(ms); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; };
export const addDays = (d: Day, n: number): Day => fromUTC(toUTC(d) + n * 864e5);
export const diffDays = (a: Day, b: Day) => Math.round((toUTC(a) - toUTC(b)) / 864e5);
export const dow = (d: Day) => new Date(toUTC(d)).getUTCDay();
export const daysInMonth = (y: number, m0: number) => new Date(Date.UTC(y, m0 + 1, 0)).getUTCDate();
export const isDay = (s: unknown): s is Day => typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s) && fromUTC(toUTC(s)) === s;
export const isTime = (s: unknown): s is string => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);

/** Adds months; `dom` keeps "the 31st" from drifting to the 28th after February. */
export function addMonths(d: Day, n: number, dom?: number): Day {
  const [y, m, x] = d.split('-').map(Number);
  const t = y * 12 + (m - 1) + n, yy = Math.floor(t / 12), mm = t - yy * 12;
  return `${yy}-${pad(mm + 1)}-${pad(Math.min(dom ?? x, daysInMonth(yy, mm)))}`;
}
export const startOfWeek = (d: Day, weekStart = 1): Day => addDays(d, -((dow(d) - weekStart + 7) % 7));
export const nextDow = (d: Day, target: number): Day => addDays(d, ((target - dow(d) + 6) % 7) + 1);

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function partsIn(ms: number, tz: string) {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    fmtCache.set(tz, f);
  }
  const p: Record<string, string> = {};
  for (const x of f.formatToParts(ms)) p[x.type] = x.value;
  return p;
}
export const validTz = (tz: unknown): tz is string => { try { new Intl.DateTimeFormat('en', { timeZone: tz as string }); return typeof tz === 'string' && !!tz; } catch { return false; } };
/** Wall-clock "YYYY-MM-DDTHH:MM" of an instant in a time zone. */
export function wallAt(ms: number, tz: string): string {
  const p = partsIn(ms, tz);
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
/** Instant of a wall-clock time in a time zone (handles daylight saving). */
export function wallToMs(wall: string, tz: string): number {
  const guess = Date.parse(wall + ':00Z');
  const off = (ms: number) => Date.parse(wallAt(ms, tz) + ':00Z') - Math.floor(ms / 6e4) * 6e4;
  let ms = guess - off(guess);
  ms = guess - off(ms);
  return ms;
}
export const addMinutes = (wall: string, min: number) => new Date(Date.parse(wall + ':00Z') + min * 6e4).toISOString().slice(0, 16);
