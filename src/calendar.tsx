import { useEffect, useState } from 'preact/hooks';
import { ArrowLeft, ChevronLeft, ChevronRight, Menu as MenuI, Plus } from 'lucide-preact';
import { addDays, addMonths, startOfWeek, type Day } from '../shared/dates.ts';
import { nextOccurrence, planDate, type Task } from '../shared/model.ts';
import { S, db, local, settings } from './store.ts';
import { fmt, longDay, timeLabel, weekdayName } from './format.ts';
import { IconBtn, narrow, openMenu, openPop } from './ui.tsx';
import { TaskRow, taskMenu } from './tasks.tsx';
import { AddBar } from './listview.tsx';
import { mouseDrag } from './dnd.ts';
import { nav, openTask, route } from './route.ts';
import { themeOf, themeStyle } from './themes.tsx';

interface Ev { t: Task; ghost?: boolean; first: boolean }
export function CalendarView({ openSide }: { openSide?: () => void }) {
  const [tall, setTall] = useState(innerHeight);
  useEffect(() => { const f = () => setTall(innerHeight); addEventListener('resize', f); return () => removeEventListener('resize', f); }, []);
  const phone = narrow(), mode = local.get<'month' | 'week'>('calMode', 'month'), [at, setAt] = useState<Day>(S.today), [day, setDay] = useState<Day>(S.today), ws = settings().weekStart, showDone = local.get('calDone', true);
  const from = startOfWeek(mode === 'month' ? at.slice(0, 7) + '-01' : at, ws), n = mode === 'week' ? 7 : 42, days = Array.from({ length: n }, (_, i) => addDays(from, i)), to = days[n - 1], map = new Map<Day, Ev[]>();
  const put = (d: Day, e: Ev) => { if (d >= from && d <= to) (map.get(d) || map.set(d, []).get(d)!).push(e); };
  for (const t of db().all('task') as Task[]) {
    const d = planDate(t); if (!d || (t.done && !showDone)) continue;
    if (t.start && t.due && t.start < t.due) { for (let x = t.start > from ? t.start : from; x <= t.due && x <= to; x = addDays(x, 1)) put(x, { t, first: x === t.start || x === from }); } else put(d, { t, first: true });
    if (t.repeat && t.due && !t.done && !t.repeat.after) { let r = t.repeat, x = t.due; for (let i = 0; i < 60; i++) { const nx = nextOccurrence(r, x, x < from ? from : undefined, ws); if (!nx || nx.due > to) break; r = nx.repeat; x = nx.due; put(x, { t, ghost: true, first: true }); } }
  }
  for (const l of map.values()) l.sort((a, b) => Number(!!a.t.done) - Number(!!b.t.done) || (a.t.dueTime || '99').localeCompare(b.t.dueTime || '99') || a.t.order - b.t.order);
  const move = (k: number) => setAt(mode === 'month' ? addMonths(at.slice(0, 7) + '-01', k) : addDays(at, 7 * k)), room = mode === 'week' ? 40 : Math.max(2, Math.floor(((tall - 128) / 6 - 30) / 23.5));
  const add = (d: Day, el: HTMLElement) => { openPop(el, () => <AddBar v="planned" small auto extra={{ due: d }} />, longDay(d)); };
  const chip = (e: Ev) => <button type="button" key={e.t.id + (e.ghost ? 'g' : '')} class={`ev ${e.ghost ? 'ghosted' : ''} ${e.t.done ? 'done' : ''} ${!e.t.done && !e.ghost && e.t.due && e.t.due < S.today ? 'late' : ''} ${route.task === e.t.id ? 'open' : ''}`} style={e.t.color ? { '--t': `var(--c-${e.t.color})` } : undefined} title={e.t.title + (e.ghost ? ' (upcoming repeat)' : '')} onPointerDown={p => { if (!e.ghost) mouseDrag(p, () => ({ kind: 'task', ids: [e.t.id], label: e.t.title })); }} onClick={x => { x.stopPropagation(); openTask(e.t.id); }} onContextMenu={x => { x.preventDefault(); x.stopPropagation(); const p = { x: x.clientX, y: x.clientY }; openMenu(p, taskMenu([e.t.id], () => p)); }}>{e.t.dueTime && <small>{timeLabel(e.t.dueTime)} </small>}{e.t.title}</button>;
  return <main class="main cal" style={themeStyle(themeOf('calendar'))}><header class="vhead">{phone ? <IconBtn icon={ArrowLeft} label="Back to lists" onClick={() => nav('', true)} /> : openSide && <IconBtn icon={MenuI} label="Show the sidebar" onClick={openSide} />}<h1 class="grow">{fmt(mode === 'month' ? at : days[3], { month: 'long', year: 'numeric' })}</h1><div class="tools"><IconBtn icon={ChevronLeft} label="Previous" onClick={() => move(-1)} /><button class="btn ghost" onClick={() => { setAt(S.today); setDay(S.today); }}>Today</button><IconBtn icon={ChevronRight} label="Next" onClick={() => move(1)} /><div class="seg" role="group" aria-label="Range">{(['month', 'week'] as const).map(m => <button key={m} aria-pressed={mode === m} class={mode === m ? 'on' : ''} onClick={() => local.set('calMode', m)}>{m === 'month' ? 'Month' : 'Week'}</button>)}</div></div></header>
    <div class={`calgrid ${mode}`}>{Array.from({ length: 7 }, (_, i) => <div key={i} class="cwd">{weekdayName((i + ws) % 7, phone ? 'narrow' : 'short')}</div>)}
      {days.map(d => { const evs = map.get(d) || []; return <div key={d} class={`cday ${d.slice(0, 7) !== at.slice(0, 7) && mode === 'month' ? 'out' : ''} ${d === S.today ? 'now' : ''} ${phone && d === day ? 'sel' : ''}`} data-drop="day" data-id={d} onClick={() => { if (phone) setDay(d); }} onDblClick={e => { if (!phone) add(d, e.currentTarget); }}><div class="cnum"><button type="button" aria-label={`${longDay(d)}, ${evs.length} tasks`} onClick={() => setDay(d)}>{Number(d.slice(8))}</button>{!phone && <IconBtn icon={Plus} label={`Add a task on ${longDay(d)}`} onClick={(e: any) => add(d, e.currentTarget)} />}</div>
        {phone ? <div class="dots">{evs.slice(0, 4).map((e, i) => <i key={i} class={e.t.done ? 'done' : ''} style={e.t.color ? { background: `var(--c-${e.t.color})` } : undefined} />)}</div> : <>{evs.slice(0, evs.length > room ? room - 1 : room).map(chip)}{evs.length > room && <button type="button" class="ev more" onClick={e => { openPop(e.currentTarget, () => <div class="picker evlist">{evs.map(chip)}</div>, longDay(d)); }}>+{evs.length - room + 1} more</button>}</>}</div>; })}</div>
    {phone && <><div class="scroll vbody"><h2 class="daytitle">{longDay(day)}</h2>{(map.get(day) || []).map(e => <TaskRow key={e.t.id} t={e.t} view="calendar" order={() => (map.get(day) || []).map(x => x.t.id)} still />)}{!map.get(day)?.length && <p class="soft pad">Nothing on this day.</p>}</div><AddBar key={day} v="planned" extra={{ due: day }} /></>}</main>;
}
