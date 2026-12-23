// The app's memory. Everything is read from here, changes show instantly, and syncing happens behind the scenes.
import { useEffect, useReducer } from 'preact/hooks';
import { memDb } from '../shared/csv.ts';
import { inverse, settingsId, type Ctx, type Db, type Ent, type Kind, type Op } from '../shared/model.ts';
import { withDefaults, type Settings } from '../shared/settings.ts';

export interface Me { id: string; name: string; user: string; created: number }
export interface Member { id: string; name: string; user: string; role: string }
export class ApiError extends Error { status: number; constructor(status: number, m: string) { super(m); this.status = status; } }
type Pending = { k: string; op: Op };
type Wire = { id: string; type: Kind; owner?: string; f: Record<string, any> };

/* ---------- device-only preferences ---------- */
export const local = {
  get<T>(k: string, d: T): T { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k: string, v: unknown) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage full or blocked */ } emit(); },
};

/* ---------- state ---------- */
export const S = {
  me: local.get<Me | null>('me', null),
  items: new Map<string, Ent>(), pending: [] as Pending[], cursor: 0, lists: [] as string[], shared: {} as Record<string, Member[]>, activity: 0,
  status: 'idle' as 'idle' | 'syncing' | 'ok' | 'offline' | 'error' | 'auth', lastSync: 0, ready: false, today: dayNow(), version: 0, error: '',
};
export function dayNow() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
export const nowWall = (plusMin = 0) => { const d = new Date(Date.now() + plusMin * 6e4); return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16); };

const subs = new Set<() => void>();
let queued = false;
export function emit() { S.version++; if (queued) return; queued = true; queueMicrotask(() => { queued = false; for (const f of [...subs]) f(); }); }
export function useStore() { const [, f] = useReducer<number, void>(x => x + 1, 0); useEffect(() => { const g = () => f(); subs.add(g); return () => { subs.delete(g); }; }, []); return S; }

let cached: Db | null = null, cachedFor: unknown = null, itemsVersion = 0;
export function db(): Db { if (cachedFor !== itemsVersion || !cached) { cached = memDb(S.items.values()); cachedFor = itemsVersion; } return cached; }
export const itemsVer = () => itemsVersion;
export const uid = () => S.me?.id || '';
export const settings = (): Settings => withDefaults(S.items.get(settingsId(uid())));
export const ctx = (): Ctx => ({ uid: uid(), now: Date.now(), today: S.today, weekStart: settings().weekStart });
export const members = (list: string): Member[] => S.shared[list] || [];

/* ---------- on-device database ---------- */
let idb: IDBDatabase | null = null;
const openDb = (name: string) => new Promise<IDBDatabase>((ok, no) => {
  const r = indexedDB.open(name, 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('items', { keyPath: 'id' }); r.result.createObjectStore('pending', { keyPath: 'k' }); r.result.createObjectStore('kv'); };
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
});
const wait = <T,>(r: IDBRequest<T>) => new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
function store(fn: (s: { items: IDBObjectStore; pending: IDBObjectStore; kv: IDBObjectStore }) => void, saved?: () => void) {
  if (!idb) return;
  const t = idb.transaction(['items', 'pending', 'kv'], 'readwrite');
  t.onabort = t.onerror = () => { S.error = 'This device is low on storage, so changes may not be kept while offline.'; emit(); };
  if (saved) t.oncomplete = saved;
  fn({ items: t.objectStore('items'), pending: t.objectStore('pending'), kv: t.objectStore('kv') });
}

// Writing to the database takes a moment. Until it is done a copy sits in localStorage, so closing the app right after an edit loses nothing.
const journal = { key: () => 'unsaved-' + uid(), read(): Pending[] { try { return JSON.parse(localStorage.getItem(this.key()) || '[]'); } catch { return []; } }, write(p: Pending[]) { try { if (p.length) localStorage.setItem(this.key(), JSON.stringify(p)); else localStorage.removeItem(this.key()); } catch { /* too big or blocked: the database still has it */ } } };
const toEnt = (w: Wire): Ent => ({ ...w.f, id: w.id, type: w.type, owner: w.owner });
function applyLocal(op: Op) {
  const e: Ent = { ...(S.items.get(op.id) || { id: op.id, type: op.type, owner: uid() }) };
  for (const k in op.f) if (op.f[k] == null) delete e[k]; else e[k] = op.f[k];
  S.items.set(op.id, e);
}

export async function load(me: Me) {
  S.me = me; local.set('me', me);
  S.items = new Map(); S.pending = []; S.cursor = 0; S.lists = []; S.shared = {};
  try {
    idb?.close(); idb = await openDb('mytodo-' + me.id);
    navigator.storage?.persist?.().catch(() => {});
    const t = idb.transaction(['items', 'pending', 'kv']);
    const [items, pend, state] = await Promise.all([wait(t.objectStore('items').getAll()), wait(t.objectStore('pending').getAll()), wait(t.objectStore('kv').get('state'))]);
    for (const w of items as Wire[]) S.items.set(w.id, toEnt(w));
    const have = new Set((pend as Pending[]).map(p => p.k)), left = journal.read().filter(p => !have.has(p.k));
    if (left.length) store(s => { for (const p of left) s.pending.put(p); }, () => forget(left)); else journal.write([]);
    S.pending = [...pend as Pending[], ...left].sort((a, b) => (a.op.ts || 0) - (b.op.ts || 0));
    for (const p of S.pending) { applyLocal(p.op); lastTs = Math.max(lastTs, p.op.ts || 0); }
    if (state) Object.assign(S, { cursor: state.cursor, lists: state.lists, shared: state.shared, activity: state.activity || 0 });
  } catch (e) { console.warn('Offline storage is unavailable', e); idb = null; }
  S.ready = S.cursor > 0; itemsVersion++; emit();
  connect(); void sync();
}

/* ---------- changes ---------- */
const forget = (ps: Pending[]) => { const k = new Set(ps.map(p => p.k)); journal.write(journal.read().filter(p => !k.has(p.k))); };
let lastTs = 0, offset = 0;
const nextTs = () => lastTs = Math.max(lastTs + 1, Date.now() + offset);
export interface Undo { label: string; ops: Op[] }
export const undoStack: Undo[] = [];
export function commit(ops: Op[], label?: string): Undo | null {
  if (!ops.length) return null;
  const back: Undo = { label: label || '', ops: inverse(id => S.items.get(id), ops) };
  const ts = nextTs(), added: Pending[] = [];
  for (const o of ops) { const op = { ...o, ts }; applyLocal(op); added.push({ k: `${ts}-${Math.random().toString(36).slice(2, 8)}-${added.length}`, op }); }
  S.pending.push(...added);
  if (idb) journal.write([...journal.read(), ...added]);
  store(s => { for (const p of added) s.pending.put(p); }, () => forget(added));
  if (label) { undoStack.push(back); if (undoStack.length > 50) undoStack.shift(); }
  itemsVersion++; emit(); soon();
  return back;
}
export const setSettings = (f: Record<string, any>) => { if ('appearance' in f) { try { localStorage.setItem('appearance', f.appearance); } catch { /* blocked */ } } commit([{ id: settingsId(uid()), type: 'settings', f }]); };

/* ---------- syncing ---------- */
export async function api<T = any>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(path.startsWith('/') ? path : '/api/' + path, body === undefined ? { signal: AbortSignal.timeout(20000) } : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(30000) });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, j.error || `The server answered with an error (${r.status}).`);
  return j;
}
let busy = false, again = false, timer: any, backoff = 2000;
export const soon = (ms = 250) => { clearTimeout(timer); timer = setTimeout(sync, ms); };
export async function sync(): Promise<void> {
  const me = S.me;
  if (!me) return;
  if (busy) { again = true; return; }
  if (!navigator.onLine) { S.status = 'offline'; emit(); return; }
  busy = true; S.status = 'syncing'; emit();
  try {
    let more = true;
    while (more) {
      again = false;
      const batch = S.pending.slice(0, 500);
      const r = await api('sync', { cursor: S.cursor, ops: batch.map(p => p.op) });
      if (S.me !== me) return;
      take(r, batch);
      more = r.more || again || S.pending.length > 0;
    }
    if (local.get('locked', false)) local.set('locked', false);
    S.status = 'ok'; S.lastSync = Date.now(); S.ready = true; backoff = 2000;
    navigator.serviceWorker?.controller?.postMessage('flush');
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) { S.status = 'auth'; local.set('locked', true); }
    else { S.status = e instanceof ApiError ? 'error' : 'offline'; soon(backoff); backoff = Math.min(backoff * 2, 60000); }
  } finally { busy = false; emit(); }
}
function take(r: any, batch: Pending[]) {
  const acked = new Set(batch.map(p => p.k));
  S.pending = S.pending.filter(p => !acked.has(p.k));
  offset = Math.abs(r.now - Date.now()) > 2000 ? r.now - Date.now() : 0;
  const drop: string[] = [], put: Wire[] = [];
  if (r.reset) { drop.push(...S.items.keys()); S.items.clear(); }
  for (const w of r.items as Wire[]) if (w.f.del) { drop.push(w.id); if (Object.keys(w.f).length > 1) S.items.set(w.id, toEnt(w)); else S.items.delete(w.id); } else { S.items.set(w.id, toEnt(w)); put.push(w); }
  for (const id of r.gone as string[]) { S.items.delete(id); drop.push(id); }
  const lists = new Set(r.lists as string[]), mine = new Set(S.pending.map(p => p.op.id));
  if (r.reset || S.lists.length !== lists.size || S.lists.some(l => !lists.has(l)))
    for (const e of S.items.values()) { const l = e.type === 'list' ? e.id : e.type === 'task' || e.type === 'section' ? e.list : null; if (l && !lists.has(l) && !mine.has(e.id) && !mine.has(l)) { S.items.delete(e.id); drop.push(e.id); } }
  if (r.items.length || drop.length) { for (const p of S.pending) applyLocal(p.op); itemsVersion++; }
  Object.assign(S, { cursor: r.cursor, lists: r.lists, shared: r.shared, activity: r.activity });
  store(s => {
    const gone = new Set(drop);
    for (const id of gone) s.items.delete(id);
    for (const w of put) s.items.put(w);
    for (const k of acked) s.pending.delete(k);
    s.kv.put({ cursor: S.cursor, lists: S.lists, shared: S.shared, activity: S.activity }, 'state');
  });
  emit();
}

/* ---------- live connection: the server says "something changed", we fetch it ---------- */
let ws: WebSocket | null = null, wsWait = 1000, heard = 0;
function connect() {
  if (!S.me || !navigator.onLine || document.hidden || (ws && ws.readyState < 2)) return;
  const w = ws = new WebSocket(location.origin.replace(/^http/, 'ws') + '/api/ws');
  w.onopen = () => { wsWait = 1000; heard = Date.now(); };
  w.onmessage = e => { heard = Date.now(); if (e.data === 'pong') return; try { const d = JSON.parse(e.data); if (busy) again = true; else if (d.seq >= S.cursor) soon(20); } catch { /* ignore */ } };
  w.onclose = () => { if (ws === w) { ws = null; setTimeout(connect, wsWait); wsWait = Math.min(wsWait * 2, 60000); } };
}
setInterval(() => {
  if (ws?.readyState === 1) { if (Date.now() - heard > 90000) ws.close(); else ws.send('ping'); }
  if (!document.hidden && Date.now() - S.lastSync > 3e5) void sync();
}, 40000);
addEventListener('online', () => { backoff = 2000; connect(); void sync(); });
addEventListener('offline', () => { S.status = 'offline'; emit(); });

/* ---------- the day changes ---------- */
export const onNewDay = new Set<() => void>();
export function checkDay() { const d = dayNow(); if (d !== S.today) { S.today = d; emit(); for (const f of onNewDay) f(); } }
setInterval(checkDay, 20000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { checkDay(); connect(); if (Date.now() - S.lastSync > 3000) void sync(); } });

/* ---------- account ---------- */
/** The password never leaves this device: the server only ever sees a slow, salted hash of it. */
export async function deriveKey(name: string, password: string) {
  const e = new TextEncoder(), k = await crypto.subtle.importKey('raw', e.encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
  const b = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: e.encode('mytodo:' + name.trim().toLowerCase()), iterations: 600_000 }, k, 256);
  return Array.from(new Uint8Array(b), x => x.toString(16).padStart(2, '0')).join('');
}
export async function signOut() {
  let endpoint: string | undefined;
  try { const s = await (await navigator.serviceWorker?.getRegistration())?.pushManager?.getSubscription(); endpoint = s?.endpoint; await s?.unsubscribe(); } catch { /* no push here */ }
  await api('logout', { endpoint });
  navigator.serviceWorker?.controller?.postMessage('signout');
  const id = uid(); S.me = null; ws?.close(); ws = null; idb?.close(); idb = null;
  indexedDB.deleteDatabase('mytodo-' + id);
  localStorage.removeItem('unsaved-' + id); localStorage.removeItem('me'); location.hash = '#/'; location.reload();
}
