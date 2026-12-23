import { emit, local } from './store.ts';
import { narrow } from './ui.tsx';

export interface Route { view: string; task: string | null; q: URLSearchParams }
export function parse(h = location.hash): Route {
  const [path, qs] = h.replace(/^#\/?/, '').split('?'), m = path.match(/^(.*?)(?:\/t\/(.+))?$/)!;
  return { view: decodeURIComponent(m[1] || (narrow() ? 'home' : local.get('lastView', 'myday'))), task: m[2] ? decodeURIComponent(m[2]) : null, q: new URLSearchParams(qs) };
}
export let route = parse();
const set = () => { route = parse(); if (/^(myday|tomorrow|important|planned|due|all|completed|assigned|calendar|list\/|filter\/)/.test(route.view)) { if (local.get('lastView', '') !== route.view) local.set('lastView', route.view); } emit(); };
addEventListener('hashchange', set); addEventListener('popstate', set);
export function nav(to: string, replace = false) { const h = '#/' + to; if (h === location.hash) return; if (replace) { history.replaceState(null, '', h); set(); } else { location.hash = h; set(); } }
export const go = (view: string) => nav(view);
/** On a phone the task gets its own page, so the Back button closes it. */
export function openTask(id: string) { nav(`${route.view}/t/${encodeURIComponent(id)}`, !narrow() || !!route.task); }
export function closeTask() { if (!route.task) return; nav(route.view, true); }
export const back = () => { if (history.length > 1 && route.view !== 'home') { if (narrow()) nav(route.task ? route.view : '', true); else history.back(); } else nav(''); };
