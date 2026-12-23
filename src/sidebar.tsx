import { useEffect, useRef } from 'preact/hooks';
import { CalendarCheck, CalendarDays, CalendarRange, CheckCircle2, ChevronDown, ChevronsDownUp, CloudOff, Filter as FilterI, FolderPlus, Home, Infinity as Inf, LoaderCircle, Menu as MenuI, CircleCheckBig, Plus, Search, Settings, Star, Sun, Sunrise, TriangleAlert, UserRound, Users } from 'lucide-preact';
import type { Ent } from '../shared/model.ts';
import { S, commit, db, local, members, settings, sync, useStore } from './store.ts';
import * as A from './actions.ts';
import { counts } from './view.ts';
import { go, nav, route } from './route.ts';
import { IconBtn, openMenu, promptBox, type Icon, type Menu } from './ui.tsx';
import { mouseDrag, touchRow } from './dnd.ts';
import { Avatar } from './tasks.tsx';
import { themeOf, themeStyle } from './themes.tsx';
import { listOptions } from './listview.tsx';

export const SMARTS: [string, string, Icon][] = [['myday', 'My Day', Sun], ['tomorrow', 'Tomorrow', Sunrise], ['important', 'Important', Star], ['planned', 'Planned', CalendarRange], ['due', 'Due Today', CalendarCheck], ['calendar', 'Calendar', CalendarDays], ['all', 'All', Inf], ['completed', 'Completed', CheckCircle2], ['assigned', 'Assigned to me', UserRound]];
export function SyncBadge() {
  const n = S.pending.length, [I, text, cls]: [Icon, string, string] = S.error ? [TriangleAlert, S.error, 'bad'] : S.status === 'offline' ? [CloudOff, n ? `Offline, ${n} change${n > 1 ? 's' : ''} saved here` : 'Offline', ''] : S.status === 'error' || S.status === 'auth' ? [TriangleAlert, S.status === 'auth' ? 'Signed out' : 'Sync problem, retrying', 'bad'] : S.status === 'ok' && !n ? [CircleCheckBig, 'Up to date', 'ok'] : [LoaderCircle, 'Syncing…', 'spin'];
  return <button type="button" class={`sync ${cls}`} title={S.lastSync ? `Last synced ${new Date(S.lastSync).toLocaleTimeString()}. Click to sync now.` : 'Click to sync now'} onClick={() => void sync()}><I /><span role="status">{text}</span></button>;
}
function Row({ to, icon: I, emoji, name, n, late, drop, id, drag, menu, theme, shared }: { to: string; icon?: Icon; emoji?: string; name: string; n?: number; late?: boolean; drop?: string; id?: string; drag?: boolean; menu?: () => Menu; theme?: [number, number]; shared?: number }) {
  const ref = useRef<HTMLAnchorElement>(null), d = () => ({ kind: 'list' as const, ids: [id!], label: name }), m = useRef(menu); m.current = menu;
  useEffect(() => { if (drag) return touchRow(ref.current!, () => ({ drag: d, onHold: () => { openMenu(ref.current!, m.current!(), name); } })); }, [name]);
  return <a ref={ref} href={'#/' + to} draggable={false} class={`srow ${route.view === to ? 'on' : ''}`} aria-current={route.view === to ? 'page' : undefined} data-drop={drop} data-id={id} style={theme ? themeStyle(theme) : undefined} onPointerDown={e => { if (drag) { if (e.pointerType !== 'touch') e.preventDefault(); mouseDrag2(e, d); } }} onContextMenu={e => { if (menu && settings().contextMenus) { e.preventDefault(); openMenu({ x: e.clientX, y: e.clientY }, menu()); } }}>
    <span class="sic">{emoji || (I ? <I /> : <i class="bars" />)}</span><span class="grow clip">{name}</span>{shared ? <span class="soft shr" title={`Shared with ${shared - 1}`}><Users />{shared}</span> : null}{n ? <span class={`cnt ${late ? 'late' : ''}`}>{n}</span> : null}</a>;
}
// Links swallow drags, so let the shared helper see the row itself.
const mouseDrag2 = (e: PointerEvent, d: () => any) => mouseDrag({ pointerType: e.pointerType, button: e.button, clientX: e.clientX, clientY: e.clientY, target: document.body } as any, d);

export const smartShown = (v: string, n: Record<string, number>) => { const c = settings(); if (v === 'myday') return true; const off = c['hide:' + v] ?? (v === 'assigned' ? !Object.keys(S.shared).length : false); return !off && !(c.autoHideEmpty && !n[v] && route.view !== v && v !== 'calendar'); };
function moveMenu(e: Ent): Menu {
  const g = e.type === 'list' ? e[A.grpKey()] || null : null, peers = order().filter(x => x.e.type === 'group' ? !g : (x.e[A.grpKey()] || null) === g), k = peers.findIndex(x => x.e.id === e.id);
  const swap = (d: number) => { const o = peers[k + d]; if (o) commit([{ id: e.id, type: e.type, f: { [ordField(e)]: o.at + d * 1e-4 } }], 'Moved'); };
  return [k > 0 && { label: 'Move up', onClick: () => swap(-1) }, k < peers.length - 1 && { label: 'Move down', onClick: () => swap(1) }];
}
const ordField = (e: Ent) => e.type === 'group' ? 'order' : A.ordKey();
/** Lists and groups in one order; a group's lists sit inside it. */
export function order() { return [...A.myLists().map(e => ({ e, at: (e[A.ordKey()] ?? (e.created || 0) / 1e13) as number })), ...db().all('group').map(e => ({ e, at: (e.order ?? 0) as number }))].sort((a, b) => a.at - b.at); }
export function dropList(id: string, t: { kind: string; id: string; pos: string }) {
  if (t.kind === 'group') { const last = A.myLists().filter(l => l[A.grpKey()] === t.id).at(-1); return commit([{ id, type: 'list', f: { [A.grpKey()]: t.id, [A.ordKey()]: (last?.[A.ordKey()] ?? 0) + 1 } }], 'List moved'); }
  const target = db().get(t.id); if (!target || target.type !== 'list' || target.id === A.inbox()?.id) return;
  const g = target[A.grpKey()] || null, peers = order().filter(x => x.e.id !== id && (x.e.type === 'group' ? !g : (x.e[A.grpKey()] || null) === g)), i = peers.findIndex(x => x.e.id === t.id) + (t.pos === 'after' ? 1 : 0), lo = peers[i - 1]?.at, hi = peers[i]?.at;
  commit([{ id, type: 'list', f: { [A.grpKey()]: g, [A.ordKey()]: lo == null ? (hi ?? 1) - 1 : hi == null ? lo + 1 : (lo + hi) / 2 } }], 'List moved');
}
export function Sidebar({ toggle }: { toggle?: () => void }) {
  useStore();
  const n = counts(), closed = local.get<Record<string, boolean>>('closedGroups', {}), all = order(), groups = new Set(db().all('group').map(g => g.id)), inb = A.inbox();
  const list = (l: Ent) => <Row key={l.id} to={'list/' + l.id} emoji={l.emoji} name={l.name} n={n['list/' + l.id]} drop="list" id={l.id} drag theme={themeOf('', l)} shared={members(l.id).length} menu={() => [...moveMenu(l), '-', ...listOptions(l.id)]} />;
  return <nav class="side" aria-label="Lists">
    <div class="shead">{toggle ? <IconBtn icon={MenuI} label="Hide the sidebar" onClick={toggle} /> : <img src="/icon.svg" width="30" height="30" alt="" />}<b class="grow">My ToDo</b><SyncBadge /></div>
    <button type="button" class="searchbox link" onClick={() => nav('search')}><Search /><span class="grow">Search</span><kbd>/</kbd></button>
    <div class="scroll grow">
      <div class="sgroup">{SMARTS.filter(([v]) => smartShown(v, n)).map(([v, name, I]) => <Row key={v} to={v} icon={I} name={name} n={v === 'calendar' || v === 'completed' ? 0 : n[v]} theme={themeOf(v)} drop={['myday', 'tomorrow', 'important', 'due'].includes(v) ? 'smart' : undefined} id={v} />)}
        {db().all('filter').sort((a, b) => a.order - b.order).map(f => <Row key={f.id} to={'filter/' + f.id} icon={FilterI} emoji={f.emoji} name={f.name} n={n['filter/' + f.id]} theme={themeOf('search')} menu={() => [{ label: 'Rename', onClick: async () => { const x = await promptBox('Rename smart list', f.name, 'Rename'); if (x) commit([{ id: f.id, type: 'filter', f: { name: x } }], 'Renamed'); } }, { label: 'Delete smart list', danger: true, onClick: () => { commit([{ id: f.id, type: 'filter', f: { del: true } }], 'Smart list deleted'); if (route.view === 'filter/' + f.id) go('myday'); } }]} />)}</div>
      <hr />
      <div class="sgroup">{inb && <Row to={'list/' + inb.id} icon={Home} emoji={inb.emoji} name={inb.name} n={n['list/' + inb.id]} drop="list" id={inb.id} theme={themeOf('', inb)} menu={() => listOptions(inb.id)} />}
        {all.filter(x => x.e.type === 'group' || !groups.has(x.e[A.grpKey()])).map(({ e }) => {
          if (e.type === 'list') return list(e);
          const inside = all.filter(x => x.e.type === 'list' && x.e[A.grpKey()] === e.id), shut = closed[e.id];
          const menu = (): Menu => [...moveMenu(e), '-', { label: 'New list here', onClick: () => void A.askNewList(e.id) }, { label: 'Rename group', onClick: async () => { const x = await promptBox('Rename group', e.name, 'Rename'); if (x) commit([{ id: e.id, type: 'group', f: { name: x } }], 'Group renamed'); } }, { label: 'Ungroup (keep the lists)', danger: true, onClick: () => A.deleteGroup(e.id) }];
          return <div key={e.id} class="grp"><button type="button" class="srow ghead" aria-expanded={!shut} data-drop="group" data-id={e.id} onClick={() => local.set('closedGroups', { ...closed, [e.id]: !shut })} onContextMenu={ev => { ev.preventDefault(); openMenu({ x: ev.clientX, y: ev.clientY }, menu(), e.name); }}><span class="sic"><ChevronsDownUp /></span><span class="grow clip">{e.name}</span><ChevronDown class={shut ? 'chev shut' : 'chev'} /></button>{!shut && <div class="inside">{inside.map(x => list(x.e))}{!inside.length && <p class="soft small pad">Drag lists here</p>}</div>}</div>;
        })}</div>
    </div>
    <div class="sfoot"><button type="button" class="srow grow" onClick={() => void A.askNewList()}><span class="sic"><Plus /></span>New list</button><IconBtn icon={FolderPlus} label="New group" onClick={() => void A.askNewGroup()} /><IconBtn icon={Settings} label="Settings" onClick={() => nav('settings')} /><button type="button" class="ib" aria-label="Account" title={S.me?.name} onClick={() => nav('settings?s=account')}><Avatar name={S.me?.name || '?'} /></button></div>
  </nav>;
}
