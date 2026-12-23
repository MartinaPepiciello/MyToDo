import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { ArrowLeft, Search, X } from 'lucide-preact';
import type { Task } from '../shared/model.ts';
import { db, itemsVer, local } from './store.ts';
import { IconBtn, Switch, narrow } from './ui.tsx';
import { TaskRow } from './tasks.tsx';
import { More } from './listview.tsx';
import { nav, route } from './route.ts';
import { themeOf, themeStyle } from './themes.tsx';

export function SearchView() {
  const [q, setQ] = useState(route.q.get('q') || ''), inp = useRef<HTMLInputElement>(null), hide = local.get('searchHideDone', false), ver = itemsVer();
  useLayoutEffect(() => { if (!route.task) inp.current?.focus(); }, []); // before the next key press, so fast typing after / is not lost
  const res = useMemo(() => {
    const w = q.trim().toLowerCase().split(/\s+/).filter(Boolean); if (!w.length) return null;
    const has = (s?: string) => !!s && w.every(x => s.toLowerCase().includes(x)), ts = (db().all('task') as Task[]).filter(t => !hide || !t.done).sort((a, b) => Number(!!a.done) - Number(!!b.done) || (b.created || 0) - (a.created || 0));
    return { Tasks: ts.filter(t => !t.parent && has(t.title)), Steps: ts.filter(t => t.parent && has(t.title)), Notes: ts.filter(t => has(t.note) && !has(t.title)) };
  }, [q, hide, ver]);
  const all = res ? Object.values(res).flat().map(t => t.id) : [];
  return <main class="main" style={themeStyle(themeOf('search'))}><header class="vhead"><IconBtn icon={ArrowLeft} label="Back" onClick={() => nav(narrow() ? '' : local.get('lastView', 'myday'), true)} /><div class="searchbox grow"><Search /><input ref={inp} value={q} placeholder="Search tasks, steps and notes" aria-label="Search tasks, steps and notes" enterkeyhint="search" onInput={e => setQ(e.currentTarget.value)} />{q && <IconBtn icon={X} label="Clear" onClick={() => { setQ(''); inp.current!.focus(); }} />}</div></header>
    <div class="scroll vbody"><Switch label="Hide completed tasks" on={hide} set={v => local.set('searchHideDone', v)} />{!res ? <div class="empty"><h2>Find anything</h2><p class="soft">Search looks through task titles, steps and notes in all your lists.</p></div> : !all.length ? <div class="empty"><h2>No results for “{q.trim()}”</h2><p class="soft">Check the spelling, or try a shorter word.</p></div> : Object.entries(res).filter(([, l]) => l.length).map(([n, l]) => <section class="tgroup" key={n}><div class="gh static">{n}<small>{l.length}</small></div><More items={l} step={80} render={t => <TaskRow key={t.id} t={t} view="search" order={() => all} still />} /></section>)}</div></main>;
}
