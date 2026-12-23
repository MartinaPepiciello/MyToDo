import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { ChevronLeft, ChevronRight, Plus, Search, X } from 'lucide-preact';
import { addDays, addMonths, dow, nextDow, startOfWeek, type Day } from '../shared/dates.ts';
import { COLORS, newId, normalizeRepeat, type Reminder, type Repeat, type Task } from '../shared/model.ts';
import { S, db, settings, uid } from './store.ts';
import { beforeLabel, fmt, laterToday, longDay, repeatLabel, timeLabel, wallLabel, weekdayName } from './format.ts';
import { newTag } from './actions.ts';
import { openPop, type Menu } from './ui.tsx';

export const HALF_HOURS = Array.from({ length: 48 }, (_, i) => `${String(i >> 1).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);
export function TimeSelect({ value, set, none, label }: { value: string | null; set: (t: string | null) => void; none?: string; label: string }) {
  const [custom, setCustom] = useState(false);
  if (custom) return <input type="time" class="field small" autofocus value={value || ''} aria-label={label} onChange={e => { if (e.currentTarget.value) set(e.currentTarget.value); }} />;
  const opts = value && !HALF_HOURS.includes(value) ? [...HALF_HOURS, value].sort() : HALF_HOURS;
  return <select class="field small" aria-label={label} value={value || ''} onChange={e => { const v = e.currentTarget.value; if (v === '?') setCustom(true); else set(v || null); }}>{none != null && <option value="">{none}</option>}{opts.map(t => <option key={t} value={t}>{timeLabel(t)}</option>)}<option value="?">Other time…</option></select>;
}
export function Month({ value, pick, from }: { value?: Day | null; pick: (d: Day) => void; from?: Day | null }) {
  const [m, setM] = useState((value || S.today).slice(0, 7) + '-01'), [focus, setFocus] = useState(value || S.today), grid = useRef<HTMLDivElement>(null), ws = settings().weekStart;
  const first = startOfWeek(m, ws), days = Array.from({ length: 42 }, (_, i) => addDays(first, i));
  const key = (e: KeyboardEvent) => {
    const d = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key]; const nx = d ? addDays(focus, d) : e.key === 'PageUp' ? addMonths(focus, -1) : e.key === 'PageDown' ? addMonths(focus, 1) : null;
    if (!nx) return; e.preventDefault(); e.stopPropagation(); setFocus(nx); setM(nx.slice(0, 7) + '-01'); setTimeout(() => grid.current?.querySelector<HTMLElement>(`[data-d="${nx}"]`)?.focus());
  };
  return <div class="month"><div class="row"><b class="grow">{fmt(m, { month: 'long', year: 'numeric' })}</b><button type="button" class="ib" aria-label="Previous month" onClick={() => setM(addMonths(m, -1))}><ChevronLeft /></button><button type="button" class="ib" aria-label="Next month" onClick={() => setM(addMonths(m, 1))}><ChevronRight /></button></div>
    <div class="mgrid" ref={grid} onKeyDown={key}>{Array.from({ length: 7 }, (_, i) => <span key={i} class="wd" aria-hidden="true">{weekdayName((i + ws) % 7, 'narrow')}</span>)}
      {days.map(d => <button type="button" key={d} data-d={d} tabIndex={d === focus ? 0 : -1} aria-label={longDay(d)} aria-current={d === S.today ? 'date' : undefined} aria-pressed={d === value} class={`${d.slice(0, 7) !== m.slice(0, 7) ? 'out' : ''} ${d === value ? 'sel' : ''} ${d === S.today ? 'now' : ''} ${from && value && d >= from && d < value ? 'span' : ''}`} onClick={() => pick(d)}>{Number(d.slice(8))}</button>)}</div></div>;
}
const quickDays = (): [string, Day][] => [['Today', S.today], ['Tomorrow', addDays(S.today, 1)], ['Next week', nextDow(S.today, settings().weekStart || 1)]];
export function DuePicker({ due, time, set, close, clear }: { due?: Day | null; time?: string | null; set: (d: Day | null, t?: string | null) => void; close: () => void; clear?: string }) {
  const [t, setT] = useState(time || null);
  return <div class="picker"><div class="chips">{quickDays().map(([l, d]) => <button type="button" key={l} class={`chip ${due === d ? 'on' : ''}`} onClick={() => { set(d, t); close(); }}>{l}<small>{fmt(d, { weekday: 'short' })}</small></button>)}</div>
    <Month value={due} pick={d => { set(d, t); close(); }} />
    <div class="row"><span class="grow soft">Time</span><TimeSelect label="Due time" value={t} none="Any time" set={v => { setT(v); set(due || S.today, v); }} /></div>
    {due && <button type="button" class="btn wide red" onClick={() => { set(null); close(); }}>{clear || 'Remove due date'}</button>}</div>;
}
export function DatePicker({ value, set, close, clear, from }: { value?: Day | null; set: (d: Day | null) => void; close: () => void; clear: string; from?: Day | null }) {
  return <div class="picker"><div class="chips">{quickDays().map(([l, d]) => <button type="button" key={l} class={`chip ${value === d ? 'on' : ''}`} onClick={() => { set(d); close(); }}>{l}</button>)}</div><Month value={value} from={from} pick={d => { set(d); close(); }} />{value && <button type="button" class="btn wide red" onClick={() => { set(null); close(); }}>{clear}</button>}</div>;
}
export function ReminderPicker({ t, add, close }: { t: Partial<Task>; add: (r: Reminder) => void; close: () => void }) {
  const [day, setDay] = useState<Day | null>(null), [time, setTime] = useState('09:00'), later = laterToday(), mon = nextDow(S.today, 1);
  const put = (r: Omit<Reminder, 'id'>) => { add({ id: newId(), ...r }); close(); };
  if (day) return <div class="picker"><Month value={day} pick={setDay} /><div class="row"><span class="grow soft">Time</span><TimeSelect label="Reminder time" value={time} set={v => setTime(v || '09:00')} /></div><button type="button" class="btn primary wide" onClick={() => put({ at: `${day}T${time}` })}>Remind me {wallLabel(`${day}T${time}`)}</button></div>;
  return <div class="picker menu">
    {later && <button type="button" class="mi" onClick={() => put({ at: later })}><span class="grow">Later today</span><kbd>{timeLabel(later.slice(11))}</kbd></button>}
    <button type="button" class="mi" onClick={() => put({ at: addDays(S.today, 1) + 'T09:00' })}><span class="grow">Tomorrow</span><kbd>{timeLabel('09:00')}</kbd></button>
    <button type="button" class="mi" onClick={() => put({ at: mon + 'T09:00' })}><span class="grow">Next week</span><kbd>{fmt(mon, { weekday: 'short' })} {timeLabel('09:00')}</kbd></button>
    {t.due && <><hr />{[0, 10, 60, 1440, 10080].filter(m => t.dueTime || m !== 10).map(m => <button type="button" class="mi" key={m} onClick={() => put({ before: m })}><span class="grow">{beforeLabel(m)}</span></button>)}</>}
    <hr /><button type="button" class="mi" onClick={() => setDay(t.due && t.due > S.today ? t.due : S.today)}><span class="grow">Pick a date and time</span></button></div>;
}
export function RepeatPicker({ value, due, set, close }: { value?: Repeat | null; due?: Day | null; set: (r: Repeat | null) => void; close: () => void }) {
  const d = due || S.today, [r, setR] = useState<Repeat | null>(null);
  const edit = (x: Partial<Repeat>) => setR(p => ({ ...p!, ...x }));
  if (!r) {
    const presets: [string, Repeat][] = [['Daily', { n: 1, unit: 'day' }], ['Weekdays', { n: 1, unit: 'week', days: [1, 2, 3, 4, 5] }], ['Weekly', { n: 1, unit: 'week', days: [dow(d)] }], ['Monthly', { n: 1, unit: 'month' }], ['Yearly', { n: 1, unit: 'year' }]];
    return <div class="picker menu">{presets.map(([l, p]) => <button type="button" class="mi" key={l} onClick={() => { set(p); close(); }}><span class="grow">{l}</span></button>)}<hr /><button type="button" class="mi" onClick={() => setR(value ? { ...value } : { n: 1, unit: 'week', days: [dow(d)] })}><span class="grow">Custom…</span></button>{value && <button type="button" class="mi red" onClick={() => { set(null); close(); }}><span class="grow">Stop repeating</span></button>}</div>;
  }
  const ends = r.until ? 'until' : r.count ? 'count' : 'never', ws = settings().weekStart;
  return <div class="picker"><div class="row"><span class="soft">Every</span><input type="number" class="field small num" min={1} max={999} value={r.n} aria-label="Interval" onInput={e => edit({ n: Math.max(1, Math.min(999, Number(e.currentTarget.value) || 1)) })} /><select class="field small grow" aria-label="Unit" value={r.unit} onChange={e => edit({ unit: e.currentTarget.value as Repeat['unit'], days: e.currentTarget.value === 'week' ? [dow(d)] : undefined, dom: undefined })}><option value="day">days</option><option value="week">weeks</option><option value="month">months</option><option value="year">years</option></select></div>
    {r.unit === 'week' && <div class="wdays">{Array.from({ length: 7 }, (_, i) => (i + ws) % 7).map(x => <button type="button" key={x} aria-pressed={!!r.days?.includes(x)} aria-label={weekdayName(x, 'long')} class={r.days?.includes(x) ? 'on' : ''} onClick={() => { const s = new Set(r.days); if (s.has(x)) { if (s.size > 1) s.delete(x); } else s.add(x); edit({ days: [...s] }); }}>{weekdayName(x, 'narrow')}</button>)}</div>}
    <div class="row"><span class="grow soft">Ends</span><select class="field small" aria-label="Ends" value={ends} onChange={e => { const v = e.currentTarget.value; edit({ until: v === 'until' ? addMonths(d, 3) : undefined, count: v === 'count' ? 10 : undefined }); }}><option value="never">Never</option><option value="until">On a date</option><option value="count">After a number of times</option></select></div>
    {ends === 'until' && <input type="date" class="field small" aria-label="End date" value={r.until} min={d} onChange={e => { if (e.currentTarget.value) edit({ until: e.currentTarget.value }); }} />}
    {ends === 'count' && <div class="row"><input type="number" class="field small num" min={1} max={999} aria-label="Number of times" value={r.count} onInput={e => edit({ count: Math.max(1, Number(e.currentTarget.value) || 1) })} /><span class="soft">times, including this one</span></div>}
    <label class="row"><span class="grow">Count from the day I complete it</span><input type="checkbox" class="switch" checked={!!r.after} onChange={e => edit({ after: e.currentTarget.checked || undefined })} /></label>
    <p class="soft small">{repeatLabel(normalizeRepeat(r, d))}</p><button type="button" class="btn primary wide" onClick={() => { set(r); close(); }}>Save repeat</button></div>;
}
export function TagPicker({ value, set }: { value: string[]; set: (ids: string[]) => void }) {
  const [q, setQ] = useState(''), [sel, setSel] = useState(value), tags = db().all('tag').filter(t => t.owner === uid() || sel.includes(t.id)).sort((a, b) => a.name.localeCompare(b.name));
  const hits = tags.filter(t => t.name.toLowerCase().includes(q.trim().toLowerCase())), put = (v: string[]) => { setSel(v); set(v); };
  const make = () => { const n = q.trim(); if (!n) return; const old = tags.find(t => t.name.toLowerCase() === n.toLowerCase()); const id = old?.id || newTag(n, COLORS[tags.length % COLORS.length]); if (!sel.includes(id)) put([...sel, id]); setQ(''); };
  return <div class="picker"><input autofocus class="field" placeholder="Find or create a tag" aria-label="Find or create a tag" value={q} onInput={e => setQ(e.currentTarget.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); make(); } }} />
    <div class="menu scrolly">{hits.map(t => <button type="button" class="mi" role="menuitemcheckbox" aria-checked={sel.includes(t.id)} key={t.id} onClick={() => put(sel.includes(t.id) ? sel.filter(x => x !== t.id) : [...sel, t.id])}><i class="dot" style={{ background: `var(--c-${t.color})` }} /><span class="grow">{t.name}</span>{sel.includes(t.id) && '✓'}</button>)}
      {q.trim() && !tags.some(t => t.name.toLowerCase() === q.trim().toLowerCase()) && <button type="button" class="mi" onClick={make}><Plus /><span class="grow">Create “{q.trim()}”</span></button>}{!tags.length && !q && <p class="soft small">No tags yet. Type a name to make one.</p>}</div></div>;
}
export const colorMenu = (value: string | null | undefined, set: (c: string | null) => void): Menu => [{ label: 'No color', checked: !value, onClick: () => set(null) }, ...COLORS.map(c => ({ label: c[0].toUpperCase() + c.slice(1), swatch: `var(--c-${c})`, checked: value === c, onClick: () => set(c) }))];

/* ---------- emoji ---------- */
let drawable: ((e: string) => boolean) | null = null;
/** Hides emoji too new for this device, which would show as empty boxes. */
function canDraw(e: string) {
  if (!drawable) {
    const c = document.createElement('canvas'); c.width = c.height = 20; const g = c.getContext('2d', { willReadFrequently: true })!; g.font = '16px "Segoe UI Emoji","Noto Color Emoji","Apple Color Emoji",sans-serif'; g.textBaseline = 'top';
    const px = (s: string) => { g.clearRect(0, 0, 20, 20); g.fillText(s, 0, 0); return g.getImageData(0, 0, 20, 20).data.join(); }, box = px('\u{1FFFE}'), box2 = px('\u{10FFFF}');
    drawable = s => { if (/^\p{RI}\p{RI}$/u.test(s) ? g.measureText(s).width > g.measureText('😀').width * 1.5 : g.measureText(s).width > g.measureText('😀').width * 1.4) return /^\p{RI}/u.test(s); const p = px(s); return p !== box && p !== box2; };
  }
  return drawable(e);
}
export function EmojiPicker({ value, set, close }: { value?: string; set: (e: string | null) => void; close: () => void }) {
  const [data, setData] = useState<[string, [string, string, number][]][]>([]), [q, setQ] = useState(''), [shown, setShown] = useState(2);
  useEffect(() => { void import('./emoji.json').then(m => setData((m.default as any).map(([g, es]: any) => [g, es.filter((x: any) => x[2] < 13 || canDraw(x[0]))]))); const t = setTimeout(() => setShown(99), 120); return () => clearTimeout(t); }, []);
  const hits = useMemo(() => { const w = q.trim().toLowerCase().split(/\s+/); return q.trim() ? data.flatMap(([, es]) => es.filter(e => w.every(x => e[1].includes(x)) || e[0] === q.trim())).slice(0, 200) : null; }, [q, data]);
  const own = q.trim() && /\p{Extended_Pictographic}|\p{RI}/u.test(q) ? q.trim() : null;
  const Grid = ({ es }: { es: [string, string, number][] }) => <div class="egrid">{es.map(e => <button type="button" key={e[0]} title={e[1]} aria-label={e[1]} class={e[0] === value ? 'on' : ''} onClick={() => { set(e[0]); close(); }}>{e[0]}</button>)}</div>;
  return <div class="picker emoji"><div class="searchbox"><Search /><input autofocus placeholder="Search, or type any emoji" aria-label="Search emoji" value={q} onInput={e => setQ(e.currentTarget.value)} /></div>
    <div class="scrolly tall">{own && <button type="button" class="btn wide" onClick={() => { set(own); close(); }}>Use {own}</button>}{hits ? (hits.length ? <Grid es={hits} /> : !own && <p class="soft small">No emoji found.</p>) : data.slice(0, shown).map(([g, es]) => <section key={g}><h3>{g}</h3><Grid es={es} /></section>)}</div>
    {value && <button type="button" class="btn wide" onClick={() => { set(null); close(); }}><X /> Remove emoji</button>}</div>;
}
export const pickEmoji = (at: HTMLElement | DOMRect, value: string | undefined, set: (e: string | null) => void) => openPop(at, c => <EmojiPicker value={value} set={set} close={c} />, 'Pick an emoji');
/** Finds another task, for "blocked by", "related" and "make a step of". */
export function TaskPicker({ pick, skip, close, hint }: { pick: (id: string) => void; skip: (t: Task) => boolean; close: () => void; hint: string }) {
  const [q, setQ] = useState(''), w = q.trim().toLowerCase();
  const hits = (db().all('task') as Task[]).filter(t => !t.done && !skip(t) && t.title.toLowerCase().includes(w)).sort((a, b) => (b.created || 0) - (a.created || 0)).slice(0, 40);
  return <div class="picker"><input autofocus class="field" placeholder={hint} aria-label={hint} value={q} onInput={e => setQ(e.currentTarget.value)} /><div class="menu scrolly">{hits.map(t => <button type="button" class="mi" key={t.id} onClick={() => { pick(t.id); close(); }}><span class="grow two">{t.title}<small>{db().get(t.list)?.name}{t.parent ? ` · step of ${db().get(t.parent)?.title}` : ''}</small></span></button>)}{!hits.length && <p class="soft small">No matching tasks.</p>}</div></div>;
}
