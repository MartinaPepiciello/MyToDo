import { DurableObject } from 'cloudflare:workers';
import { addDays, validTz, wallAt, wallToMs } from '../shared/dates.ts';
import { KINDS, complete, inDay, inboxId, inverse, newId, oldDone, reminderWall, remove, settingsId, type Ctx, type Db, type Ent, type Kind, type Op, type Task } from '../shared/model.ts';
import { memDb } from '../shared/csv.ts';
import { withDefaults } from '../shared/settings.ts';
import { newVapid, sendPush, type Vapid } from './push.ts';
import { calendarFeed } from './ics.ts';
import { handleMcp } from './mcp.ts';
import { handleOauth } from './oauth.ts';
import type { Env } from './index.ts';

interface Item { id: string; type: Kind; scope: string; owner: string; seq: number; f: Record<string, any>; t: Record<string, number> }
export interface User { id: string; name: string; display: string; created: number }
export interface Token { id: string; uid: string; name: string; scope: 'read' | 'write'; lists: string[] | null; client: string | null; created: number; used: number | null }

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, name TEXT, display TEXT, salt TEXT, hash TEXT, recovery TEXT, cal TEXT, created INTEGER) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS sessions(h TEXT PRIMARY KEY, uid TEXT, seen INTEGER, label TEXT) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS items(id TEXT PRIMARY KEY, type TEXT, scope TEXT, owner TEXT, seq INTEGER, f TEXT, t TEXT) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS gone(seq INTEGER PRIMARY KEY, id TEXT, scope TEXT);
CREATE TABLE IF NOT EXISTS members(list TEXT, uid TEXT, role TEXT, PRIMARY KEY(list, uid)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS invites(token TEXT PRIMARY KEY, uid TEXT, list TEXT, created INTEGER) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS files(id TEXT PRIMARY KEY, uid TEXT, name TEXT, type TEXT, size INTEGER, created INTEGER) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS chunks(id TEXT, n INTEGER, data BLOB, PRIMARY KEY(id, n));
CREATE TABLE IF NOT EXISTS push(endpoint TEXT PRIMARY KEY, uid TEXT, p256dh TEXT, auth TEXT, label TEXT, created INTEGER) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS activity(id INTEGER PRIMARY KEY, uid TEXT, ts INTEGER, token TEXT, agent TEXT, summary TEXT, undo TEXT, undone INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS tokens(id TEXT PRIMARY KEY, uid TEXT, name TEXT, scope TEXT, lists TEXT, hash TEXT, refresh TEXT, expires INTEGER, client TEXT, created INTEGER, used INTEGER) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS clients(id TEXT PRIMARY KEY, name TEXT, uris TEXT, created INTEGER) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS codes(h TEXT PRIMARY KEY, data TEXT, exp INTEGER) WITHOUT ROWID;
`;
const DAY = 864e5, KEEP_DELETED = 30 * DAY, MAX_FILE = 25 * 1024 * 1024, MAX_ACCOUNT = 250 * 1024 * 1024, CHUNK = 1.5 * 1024 * 1024;

export class HttpError extends Error { status: number; constructor(status: number, msg: string) { super(msg); this.status = status; } }
export const json = (o: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers } });
export const secret = (n = 24) => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => b.toString(16).padStart(2, '0')).join('');
export const sha = async (s: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))), b => b.toString(16).padStart(2, '0')).join('');
const same = (a: string, b: string) => { let d = a.length ^ b.length; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i % (b.length || 1)); return d === 0; };

export class Hub extends DurableObject<Env> {
  sql = this.ctx.storage.sql;
  items = new Map<string, Item>();
  users = new Map<string, User>();
  members = new Map<string, Map<string, string>>();
  gone: { seq: number; id: string; scope: string }[] = [];
  seq = 0;
  minSeq = 0;
  origin = '';
  fails = new Map<string, { n: number; until: number }>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql.exec(SCHEMA);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    for (const r of this.sql.exec('SELECT id, name, display, created FROM users')) this.users.set(r.id as string, r as any);
    for (const r of this.sql.exec('SELECT * FROM members')) this.memberMap(r.list as string).set(r.uid as string, r.role as string);
    for (const r of this.sql.exec('SELECT * FROM items') as Iterable<any>) this.items.set(r.id, { ...r, f: JSON.parse(r.f), t: JSON.parse(r.t) });
    this.gone = this.sql.exec('SELECT * FROM gone ORDER BY seq').toArray() as any;
    this.seq = Number(this.meta('seq') || 0);
    for (const i of this.items.values()) if (i.seq > this.seq) this.seq = i.seq;
    for (const g of this.gone) if (g.seq > this.seq) this.seq = g.seq;
    this.minSeq = Number(this.meta('minSeq') || 0);
    this.origin = this.meta('origin') || '';
  }

  /* ---------- small helpers ---------- */
  meta(k: string): string | undefined { return this.sql.exec('SELECT v FROM meta WHERE k = ?', k).toArray()[0]?.v as string | undefined; }
  setMeta(k: string, v: string) { this.sql.exec('INSERT OR REPLACE INTO meta VALUES(?, ?)', k, v); }
  memberMap(list: string) { let m = this.members.get(list); if (!m) this.members.set(list, m = new Map()); return m; }
  settings(uid: string) { return withDefaults(this.items.get(settingsId(uid))?.f); }
  tz(uid: string) { const tz = this.settings(uid).tz; return validTz(tz) ? tz : 'UTC'; }
  today(uid: string) { return wallAt(Date.now(), this.tz(uid)).slice(0, 10); }
  ctxFor(uid: string): Ctx { return { uid, now: Date.now(), today: this.today(uid), weekStart: this.settings(uid).weekStart }; }
  /** Someone else's tag is visible only while it is on a task in a list you share with them. */
  sharedTags = new Map<string, { seq: number; ids: Set<string> }>();
  tagsSeenBy(uid: string) {
    let c = this.sharedTags.get(uid);
    if (!c || c.seq !== this.seq) {
      c = { seq: this.seq, ids: new Set() };
      for (const i of this.items.values()) if (i.type === 'task' && !i.f.del && i.f.tags?.length) { const m = this.members.get(i.f.list); if (m && m.size > 1 && m.has(uid)) for (const t of i.f.tags) { const o = this.items.get(t)?.owner; if (o && m.has(o)) c.ids.add(t); } }
      this.sharedTags.set(uid, c);
    }
    return c.ids;
  }
  sees(uid: string, i: { id: string; scope: string; type: Kind }) {
    const id = i.scope.slice(2);
    return i.scope[0] === 'l' ? !!this.members.get(id)?.has(uid) : id === uid || (i.type === 'tag' && this.tagsSeenBy(uid).has(i.id));
  }
  listsOf(uid: string) { const out: string[] = []; for (const [l, m] of this.members) if (m.has(uid)) out.push(l); return out; }
  ent(i: Item): Ent { return { ...i.f, id: i.id, type: i.type, owner: i.owner }; }
  /** Everything a person (and, for agents, a set of lists) may see. Always the current state. */
  db(uid: string, lists?: string[] | null): Db {
    const out: Ent[] = [];
    for (const i of this.items.values()) if (this.sees(uid, i) && (!lists || i.scope[0] === 'u' || lists.includes(i.scope.slice(2)))) out.push(this.ent(i));
    return memDb(out);
  }
  person(uid: string) { const u = this.users.get(uid); return u ? { id: u.id, name: u.display, user: u.name } : null; }

  /* ---------- writing ---------- */
  save(i: Item) {
    i.seq = ++this.seq;
    this.sql.exec('INSERT OR REPLACE INTO items VALUES(?, ?, ?, ?, ?, ?, ?)', i.id, i.type, i.scope, i.owner, i.seq, JSON.stringify(i.f), JSON.stringify(i.t));
  }
  /** Applies field changes; for each field the latest edit wins. Returns ids that were refused. */
  apply(uid: string, ops: Op[], canList: (id: string) => boolean = () => true): { refused: string[]; changed: string[] } {
    const now = Date.now(), refused: string[] = [], dirty = new Map<string, Item>(), touched = new Set<string>();
    let alarms = false;
    this.ctx.storage.transactionSync(() => {
      for (const op of ops) {
        const r = this.applyOne(uid, op, now, canList, dirty, touched);
        if (!r) refused.push(String(op?.id));
        else if (['due', 'dueTime', 'reminders', 'done', 'del', 'assignee', 'list', 'tz', 'dueNotify', 'planNotify', 'planTime'].some(k => k in op.f)) alarms = true;
      }
      for (const i of dirty.values()) this.save(i);
    });
    if (dirty.size) { this.poke(touched); if (alarms) this.schedule(); }
    if (ops.some(o => o?.type === 'settings' && o.f && 'keepDone' in o.f)) this.dropOldDone(uid, now);
    return { refused, changed: [...dirty.keys()] };
  }
  applyOne(uid: string, op: Op, now: number, canList: (id: string) => boolean, dirty: Map<string, Item>, touched: Set<string>): boolean {
    if (!op || typeof op.id !== 'string' || !/^[\w:~.-]{1,200}$/.test(op.id) || !KINDS.includes(op.type) || !op.f || typeof op.f !== 'object') return false;
    let i = this.items.get(op.id);
    if (i && (i.type !== op.type || !this.sees(uid, i) || (i.scope[0] === 'u' && i.owner !== uid))) return false;
    const inList = op.type === 'task' || op.type === 'section', list = inList ? op.f.list ?? i?.f.list : op.type === 'list' ? op.id : null;
    if (inList && (typeof list !== 'string' || !this.members.get(list)?.has(uid) || (i && !canList(i.f.list)))) return false;
    if (list && (i || inList) && !canList(list)) return false;
    if (op.type === 'settings' && op.id !== settingsId(uid)) return false;
    if (op.id.startsWith('inbox:') && (op.id !== inboxId(uid) || op.f.del)) return false;
    if (op.type === 'list' && op.f.del && i && this.members.get(op.id)?.get(uid) !== 'owner') return false;
    if (JSON.stringify(op.f).length > 400_000) return false;
    const scope = list ? `l:${list}` : `u:${uid}`;
    if (!i) {
      i = { id: op.id, type: op.type, scope, owner: uid, seq: 0, f: {}, t: {} };
      this.items.set(op.id, i);
      if (op.type === 'list') { this.memberMap(op.id).set(uid, 'owner'); this.sql.exec("INSERT OR REPLACE INTO members VALUES(?, ?, 'owner')", op.id, uid); }
      dirty.set(i.id, i);
    }
    const ts = Math.min(Number(op.ts) || now, now + 60_000);
    for (const [k, v] of Object.entries(op.f)) {
      if (k.length > 80 || k === '__proto__' || k === 'id' || k === 'type' || k === 'owner') continue;
      const personal = k.match(/^(?:md|mo|ord|grp):(.+)$/);
      if (personal && personal[1] !== uid) continue;
      if (ts < (i.t[k] || 0)) continue;
      i.t[k] = ts;
      if (v == null) delete i.f[k]; else i.f[k] = v;
      dirty.set(i.id, i);
    }
    const nowScope = inList ? `l:${i.f.list}` : i.scope;
    if (nowScope !== i.scope) {
      const g = { seq: ++this.seq, id: i.id, scope: i.scope };
      this.gone.push(g); this.sql.exec('INSERT INTO gone VALUES(?, ?, ?)', g.seq, g.id, g.scope);
      touched.add(i.scope); i.scope = nowScope;
    }
    touched.add(i.scope);
    // Tags on a shared task travel with it, so the other people get their names and colors.
    if (op.type === 'task' && i.f.tags?.length && ('tags' in op.f || 'list' in op.f || 'del' in op.f) && this.members.get(i.f.list)!.size > 1) for (const t of i.f.tags) { const g = this.items.get(t); if (g?.type === 'tag') dirty.set(t, g); }
    if (op.type === 'list' && i.f.del) this.sql.exec('DELETE FROM invites WHERE list = ?', op.id);
    return true;
  }
  poke(scopes?: Set<string>, to?: string[]) {
    const who = new Set(to);
    for (const s of scopes || []) if (s[0] === 'u') who.add(s.slice(2)); else for (const u of this.members.get(s.slice(2))?.keys() || []) who.add(u);
    for (const u of who) for (const ws of this.ctx.getWebSockets(u)) try { ws.send(JSON.stringify({ seq: this.seq })); } catch { /* closing */ }
  }
  /** Same as apply(), but remembers who did it and how to undo it. */
  applyAsAgent(tok: Token, ops: Op[], summary: string) {
    const back = inverse(id => { const i = this.items.get(id); return i && this.ent(i); }, ops);
    const r = this.apply(tok.uid, ops, tok.lists ? id => tok.lists!.includes(id) : undefined);
    const undo = back.filter(o => r.changed.includes(o.id)).map(o => ({ ...o, was: Object.fromEntries(Object.keys(o.f).map(k => [k, this.items.get(o.id)?.t[k] || 0])) }));
    if (undo.length) this.log(tok, summary, undo);
    return r;
  }
  log(tok: Token, summary: string, undo: unknown[] | null) {
    this.sql.exec('INSERT INTO activity(uid, ts, token, agent, summary, undo) VALUES(?, ?, ?, ?, ?, ?)', tok.uid, Date.now(), tok.id, tok.name, summary.slice(0, 500), undo ? JSON.stringify(undo) : null);
    this.poke(undefined, [tok.uid]);
  }
  activity(uid: string, limit = 100, token?: string) {
    return this.sql.exec('SELECT id, ts, agent, summary, undone, undo IS NOT NULL AS canUndo FROM activity WHERE uid = ?1 AND (?2 IS NULL OR token = ?2) ORDER BY id DESC LIMIT ?3', uid, token ?? null, limit).toArray();
  }
  undoActivity(uid: string, id: number, token?: string, canList?: (id: string) => boolean) {
    const a = this.sql.exec('SELECT * FROM activity WHERE id = ? AND uid = ?', id, uid).toArray()[0] as any;
    if (!a || !a.undo || (token && a.token !== token)) throw new HttpError(404, 'Nothing to undo there.');
    if (a.undone) throw new HttpError(409, 'That was already undone.');
    let kept = 0;
    const ops: Op[] = (JSON.parse(a.undo) as (Op & { was: Record<string, number> })[]).map(o => {
      const i = this.items.get(o.id), f: Record<string, any> = {};
      for (const k in o.f) if (i && (i.t[k] || 0) === o.was[k]) f[k] = o.f[k]; else kept++;
      return { id: o.id, type: o.type, f };
    }).filter(o => Object.keys(o.f).length);
    this.apply(uid, ops, canList);
    this.sql.exec('UPDATE activity SET undone = 1 WHERE id = ?', id);
    this.poke(undefined, [uid]);
    return { restored: ops.length, keptNewerEdits: kept };
  }

  /* ---------- sharing ---------- */
  /** The person who set up the app. Only their invitations let new people in. */
  isAdmin(uid: string) { const me = this.users.get(uid); return !!me && [...this.users.values()].every(u => u.created >= me.created); }
  /** Invitations work once and for 14 days. With a list, the person also joins that list. */
  invite(token: string) { return this.sql.exec('SELECT * FROM invites WHERE token = ? AND created > ?', token, Date.now() - 14 * DAY).toArray()[0] as { token: string; uid: string; list: string | null } | undefined; }
  newInvite(uid: string, list: string | null) { const t = secret(16); this.sql.exec('INSERT INTO invites VALUES(?, ?, ?, ?)', t, uid, list, Date.now()); return `${this.origin}/#/join/${t}`; }
  shareInfo(uid: string, list: string, link: string | null = null) {
    const m = this.members.get(list);
    if (!m?.has(uid)) throw new HttpError(404, 'List not found');
    const open = m.get(uid) === 'owner' ? Number(this.sql.exec('SELECT COUNT(*) AS n FROM invites WHERE list = ? AND created > ?', list, Date.now() - 14 * DAY).one().n) : 0;
    return { link, open, admin: this.isAdmin(uid), members: [...m].map(([id, role]) => ({ ...this.person(id), role })) };
  }
  mustOwn(uid: string, list: string) {
    if (this.members.get(list)?.get(uid) !== 'owner' || this.items.get(list)?.f.del) throw new HttpError(403, 'Only the list owner can do that.');
    if (list.startsWith('inbox:')) throw new HttpError(400, 'The Tasks list cannot be shared.');
  }
  share(uid: string, list: string) {
    this.mustOwn(uid, list);
    return this.shareInfo(uid, list, this.newInvite(uid, list));
  }
  unshare(uid: string, list: string) {
    this.mustOwn(uid, list);
    this.sql.exec('DELETE FROM invites WHERE list = ?', list);
    for (const u of [...this.members.get(list)!.keys()]) if (u !== uid) this.dropMember(list, u);
    return this.shareInfo(uid, list);
  }
  dropMember(list: string, uid: string) {
    if (this.members.get(list)?.get(uid) === 'owner') throw new HttpError(400, 'The owner cannot leave. Delete the list instead.');
    this.members.get(list)?.delete(uid);
    this.sql.exec('DELETE FROM members WHERE list = ? AND uid = ?', list, uid);
    this.seq++; this.setMeta('seq', String(this.seq));
    this.poke(new Set([`l:${list}`]), [uid]);
    this.schedule();
  }
  join(uid: string, token: string) {
    const inv = this.invite(token), list = inv?.list;
    if (inv && !list) return { list: null, name: '' }; // an invitation to the app itself, opened by someone who is already in
    const l = list && this.items.get(list);
    if (!l || l.f.del) throw new HttpError(404, 'This invitation link no longer works.');
    if (!this.members.get(list)!.has(uid)) {
      this.ctx.storage.transactionSync(() => {
        this.sql.exec('DELETE FROM invites WHERE token = ?', token);
        this.memberMap(list).set(uid, 'member');
        this.sql.exec("INSERT INTO members VALUES(?, ?, 'member')", list, uid);
        // Bump what just became visible so every device picks it up on its next sync.
        for (const i of this.items.values()) if (i.scope === `l:${list}` || (i.type === 'tag' && this.members.get(list)!.has(i.owner))) this.save(i);
      });
      this.poke(new Set([`l:${list}`])); this.schedule();
    }
    return { list, name: l.f.name };
  }

  /* ---------- sync ---------- */
  sync(uid: string, body: any) {
    const ops: Op[] = Array.isArray(body.ops) ? body.ops.slice(0, 1000) : [];
    const pushed = new Set(ops.map(o => String(o?.id)));
    if (ops.length) this.apply(uid, ops);
    let cursor = Number(body.cursor) || 0;
    const reset = cursor > 0 && (cursor < this.minSeq || cursor > this.seq);
    if (reset) cursor = 0;
    const out: any[] = [], gone: string[] = [], LIMIT = 3000;
    const fresh = [...this.items.values()].filter(i => (i.seq > cursor || pushed.has(i.id)) && this.sees(uid, i) && (cursor || !i.f.del || pushed.has(i.id))).sort((a, b) => a.seq - b.seq);
    let upTo = this.seq, more = false;
    for (const i of fresh) {
      if (i.seq > cursor && out.length >= LIMIT) { more = true; break; }
      out.push(i.f.del && !pushed.has(i.id) ? { id: i.id, type: i.type, f: { del: true } } : { id: i.id, type: i.type, owner: i.owner, f: i.f });
      if (out.length >= LIMIT) upTo = Math.max(cursor, i.seq);
    }
    if (!more) upTo = this.seq;
    const sent = new Set(out.map(o => o.id));
    for (const id of pushed) { const i = this.items.get(id); if (!sent.has(id) && (!i || !this.sees(uid, i))) gone.push(id); }
    if (cursor) for (const g of this.gone) if (g.seq > cursor && g.seq <= upTo && this.sees(uid, { ...g, type: 'task' })) { const i = this.items.get(g.id); if (!i || !this.sees(uid, i)) gone.push(g.id); }
    const lists = this.listsOf(uid), shared: Record<string, any[]> = {};
    for (const l of lists) { const m = this.members.get(l)!; if (m.size > 1) shared[l] = [...m].map(([id, role]) => ({ ...this.person(id), role })); }
    const act = this.sql.exec('SELECT MAX(id) AS n FROM activity WHERE uid = ?', uid).one().n || 0;
    return { items: out, gone, cursor: upTo, more, reset, lists, shared, now: Date.now(), activity: act };
  }

  /* ---------- reminders ---------- */
  *fires(from: number, to: number): Generator<{ at: number; uid: string; kind: 'reminder' | 'due' | 'plan'; task?: Item }> {
    const tzs = new Map<string, string>();
    const tz = (u: string) => { let z = tzs.get(u); if (!z) tzs.set(u, z = this.tz(u)); return z; };
    for (const i of this.items.values()) {
      if (i.type !== 'task' || i.f.done || i.f.del || !i.f.reminders?.length) continue;
      const m = this.members.get(i.f.list); if (!m) continue;
      const who = i.f.assignee && m.has(i.f.assignee) ? [i.f.assignee] : [...m.keys()];
      for (const r of i.f.reminders) {
        const wall = reminderWall(i.f, r); if (!wall) continue;
        const rough = Date.parse(wall + ':00Z');
        if (!(rough > from - DAY && rough < to + DAY)) continue;
        for (const uid of who) { const at = wallToMs(wall, tz(uid)); if (at >= from && at <= to) yield { at, uid, kind: 'reminder', task: i }; }
      }
    }
    for (const uid of this.users.keys()) {
      const s = this.settings(uid);
      for (const [on, time, kind] of [[s.dueNotify, s.dueTime, 'due'], [s.planNotify, s.planTime, 'plan']] as const) {
        if (!on || !/^\d\d:\d\d$/.test(time)) continue;
        for (let d = wallAt(from, tz(uid)).slice(0, 10), n = 0; n < 3; d = addDays(d, 1), n++) { const at = wallToMs(`${d}T${time}`, tz(uid)); if (at >= from && at <= to) { yield { at, uid, kind }; break; } }
      }
    }
  }
  nextFire(after: number) {
    let best = Infinity;
    // Near reminders are the common case; look a year out only when there are none.
    for (const span of [2 * DAY, 400 * DAY]) { for (const f of this.fires(after, after + span)) if (f.at < best) best = f.at; if (best < Infinity) break; }
    return best;
  }
  schedule(force = false) {
    const now = Date.now(), pending = Number(this.meta('alarm') || 0);
    if (!force && pending && pending <= now && now - pending < 3e5) return; // due right now: let it run
    const at = Math.min(this.nextFire(now + 1), Number(this.meta('swept') || now) + DAY);
    if (at === pending && !force) return;
    this.setMeta('alarm', String(at));
    this.ctx.waitUntil(this.ctx.storage.setAlarm(at));
  }
  async alarm() {
    const now = Date.now(), from = Number(this.meta('alarm') || now), jobs: Promise<unknown>[] = [];
    // Claim this window first so a retry can never send the same reminder twice.
    const due = from <= now ? [...this.fires(Math.max(from, now - DAY), now)] : [];
    if (now - Number(this.meta('swept') || 0) >= DAY - 6e4) { for (const u of this.users.keys()) this.dropOldDone(u, now); this.sweep(now); this.setMeta('swept', String(now)); }
    this.schedule(true);
    for (const f of due) {
      const s = this.settings(f.uid), base = { silent: s.silent, vibrate: s.vibrate };
      if (f.kind === 'reminder') {
        const t = f.task!.f, parent = t.parent && this.items.get(t.parent)?.f.title;
        const when = t.due ? (t.due === this.today(f.uid) ? `Due today${t.dueTime ? ' at ' + t.dueTime : ''}` : `Due ${t.due}${t.dueTime ? ' ' + t.dueTime : ''}`) : '';
        jobs.push(this.notify(f.uid, { ...base, kind: 'reminder', id: f.task!.id, title: t.title, body: [parent, this.items.get(t.list)?.f.name, when].filter(Boolean).join(' · ') }));
      } else {
        const today = this.today(f.uid), tasks = [...this.items.values()].filter(i => i.type === 'task' && !i.f.done && !i.f.del && this.members.get(i.f.list)?.has(f.uid));
        if (f.kind === 'due') {
          const d = tasks.filter(i => i.f.due === today), o = tasks.filter(i => i.f.due && i.f.due < today).length;
          if (d.length || o) jobs.push(this.notify(f.uid, { ...base, kind: 'due', title: d.length ? `${d.length} task${d.length > 1 ? 's' : ''} due today` : `${o} overdue task${o > 1 ? 's' : ''}`, body: d.slice(0, 5).map(i => i.f.title).join('\n') + (d.length && o ? `\n+ ${o} overdue` : '') }));
        } else {
          const n = tasks.filter(i => inDay(this.ent(i), today, f.uid, s.dueInMyDay)).length;
          jobs.push(this.notify(f.uid, { ...base, kind: 'plan', title: 'Plan your day', body: n ? `${n} task${n > 1 ? 's are' : ' is'} already in My Day.` : 'My Day is empty. Pick what matters today.' }));
        }
      }
    }
    await Promise.allSettled(jobs);
  }
  async vapid(): Promise<Vapid> {
    const v = this.meta('vapid'); if (v) return JSON.parse(v);
    const n = await newVapid(), again = this.meta('vapid');
    if (again) return JSON.parse(again);
    this.setMeta('vapid', JSON.stringify(n)); return n;
  }
  async notify(uid: string, payload: object) {
    const v = await this.vapid(), subs = this.sql.exec('SELECT * FROM push WHERE uid = ?', uid).toArray() as any[];
    let ok = 0;
    await Promise.allSettled(subs.map(async s => { if (await sendPush(v, s, payload, this.origin || 'https://example.com')) ok++; else this.sql.exec('DELETE FROM push WHERE endpoint = ?', s.endpoint); }));
    return ok;
  }
  /** The "delete completed tasks" setting. They go to Recently deleted; one that was restored from there gets the full time again. */
  dropOldDone(uid: string, now: number) {
    const days = Number(this.settings(uid).keepDone) || 0; if (days <= 0) return;
    const db = this.db(uid), ops = oldDone(db, uid, days, now).filter(t => (this.items.get(t.id)!.t.del || 0) < now - days * DAY).flatMap(t => remove(db, t.id));
    if (ops.length) this.apply(uid, ops);
  }
  /** Once a day: permanently drop things deleted over 30 days ago, and files nothing points to. */
  sweep(now: number) {
    const used = new Set<string>();
    let cut = 0;
    this.ctx.storage.transactionSync(() => {
      for (const i of this.items.values()) {
        if (i.f.del && now - (i.t.del || 0) > KEEP_DELETED) {
          this.items.delete(i.id); this.sql.exec('DELETE FROM items WHERE id = ?', i.id); cut = Math.max(cut, i.seq);
          if (i.type === 'list') { this.members.delete(i.id); this.sql.exec('DELETE FROM members WHERE list = ?', i.id); }
          continue;
        }
        for (const x of i.f.files || []) used.add(x.id);
        if (i.f.bg) used.add(i.f.bg);
      }
      for (const r of this.sql.exec('SELECT id FROM files WHERE created < ?', now - 2 * DAY).toArray()) if (!used.has(r.id as string)) { this.sql.exec('DELETE FROM chunks WHERE id = ?', r.id); this.sql.exec('DELETE FROM files WHERE id = ?', r.id); }
      if (this.gone.length > 5000) { cut = Math.max(cut, this.gone[this.gone.length - 2001].seq); this.gone = this.gone.slice(-2000); this.sql.exec('DELETE FROM gone WHERE seq <= ?', cut); }
      if (cut) { this.minSeq = Math.max(this.minSeq, cut); this.setMeta('minSeq', String(this.minSeq)); this.setMeta('seq', String(this.seq)); }
      this.sql.exec('DELETE FROM codes WHERE exp < ?', now);
      this.sql.exec('DELETE FROM invites WHERE created < ?', now - 14 * DAY);
      this.sql.exec('DELETE FROM sessions WHERE seen < ?', now - 400 * DAY);
      this.sql.exec('DELETE FROM activity WHERE ts < ?', now - 180 * DAY);
      this.sql.exec('DELETE FROM clients WHERE created < ? AND id NOT IN (SELECT client FROM tokens WHERE client IS NOT NULL)', now - DAY);
    });
  }

  /* ---------- accounts ---------- */
  async session(req: Request): Promise<{ uid: string; h: string } | null> {
    const tok = req.headers.get('Cookie')?.match(/(?:^|; )todo_session=([0-9a-f]{48})/)?.[1];
    if (!tok) return null;
    const h = await sha(tok), r = this.sql.exec('SELECT uid, seen FROM sessions WHERE h = ?', h).toArray()[0] as any;
    if (!r) return null;
    if (Date.now() - r.seen > DAY) this.sql.exec('UPDATE sessions SET seen = ? WHERE h = ?', Date.now(), h);
    return { uid: r.uid, h };
  }
  async startSession(uid: string, req: Request) {
    const tok = secret(24), ua = req.headers.get('User-Agent') || '';
    const label = `${/Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser'} on ${/Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'device'}`;
    this.sql.exec('INSERT INTO sessions VALUES(?, ?, ?, ?)', await sha(tok), uid, Date.now(), label);
    return `todo_session=${tok}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${400 * 86400}`;
  }
  throttle(key: string, failed?: boolean) {
    const now = Date.now(), f = this.fails.get(key);
    if (failed == null) { if (f && f.n >= 8 && f.until > now) throw new HttpError(429, 'Too many attempts. Wait 15 minutes and try again.'); return; }
    if (!failed) this.fails.delete(key);
    else { if (this.fails.size > 5000) this.fails.clear(); this.fails.set(key, { n: f && f.until > now ? f.n + 1 : 1, until: now + 15 * 6e4 }); }
  }
  async setKey(uid: string, key: string) { const salt = secret(16); this.sql.exec('UPDATE users SET salt = ?, hash = ? WHERE id = ?', salt, await sha(salt + key), uid); }
  async auth(path: string, body: any, req: Request) {
    const ip = req.headers.get('CF-Connecting-IP') || 'local';
    const name = String(body.name || '').trim().toLowerCase(), key = String(body.key || '');
    if (!/^[^\s:]{2,60}$/.test(name)) throw new HttpError(400, 'Usernames need 2 to 60 characters and no spaces.');
    if (!/^[0-9a-f]{64}$/.test(key)) throw new HttpError(400, 'Bad password data.');
    const row = this.sql.exec('SELECT * FROM users WHERE name = ?', name).toArray()[0] as any;
    this.throttle('u' + name); this.throttle('i' + ip);
    const fail = (msg: string): never => { this.throttle('u' + name, true); this.throttle('i' + ip, true); throw new HttpError(401, msg); };
    let extra = {}, uid: string;
    if (path === 'login') {
      if (!row || !same(await sha(row.salt + key), row.hash)) fail('Wrong username or password.');
      uid = row.id;
    } else if (path === 'recover') {
      const code = String(body.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (!row || !same(await sha(code), row.recovery || '')) fail('That username and recovery code do not match.');
      uid = row.id; await this.setKey(uid, key);
      this.sql.exec('DELETE FROM sessions WHERE uid = ?', uid);
      extra = { recovery: await this.newRecovery(uid) };
    } else {
      const local = !this.env.SETUP_KEY && new URL(req.url).hostname === 'localhost'; // on your own computer no key is needed
      const setup = local || (!!this.env.SETUP_KEY && same(await sha(String(body.setup || '')), await sha(this.env.SETUP_KEY)));
      const allowed = () => { if (!this.users.size) { if (!setup) fail('This app has not been set up yet. Open the setup link to create the first account.'); return; } const i = this.invite(String(body.invite || '')); if (!i) fail('New accounts need an invitation.'); if (!this.isAdmin(i!.uid)) fail('This link is for someone who already has an account. Sign in to open the list.'); return i; };
      allowed();
      if (row) throw new HttpError(409, 'That username is taken.');
      uid = newId();
      const display = String(body.display || body.name).trim().slice(0, 60), created = Date.now(), salt = secret(16), hash = await sha(salt + key);
      // Re-check after the await above: two simultaneous sign-ups must not both win.
      if ([...this.users.values()].some(u => u.name === name)) throw new HttpError(409, 'That username is taken.');
      const inv = allowed();
      if (inv && !inv.list) this.sql.exec('DELETE FROM invites WHERE token = ?', inv.token);
      this.sql.exec('INSERT INTO users VALUES(?, ?, ?, ?, ?, NULL, NULL, ?)', uid, name, display, salt, hash, created);
      this.users.set(uid, { id: uid, name, display, created });
      this.apply(uid, [{ id: inboxId(uid), type: 'list', f: { name: 'Tasks', created, [`ord:${uid}`]: 0 } }, { id: settingsId(uid), type: 'settings', f: { tz: validTz(body.tz) ? body.tz : 'UTC' } }]);
      const joined = inv?.list ? this.join(uid, inv.token).list : null; // before any await, so one link never lets two people in
      extra = { recovery: await this.newRecovery(uid), list: joined };
    }
    this.throttle('u' + name, false);
    return json({ me: this.me(uid), ...extra }, 200, { 'Set-Cookie': await this.startSession(uid, req) });
  }
  async newRecovery(uid: string) {
    const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789', c = Array.from(crypto.getRandomValues(new Uint32Array(20)), x => A[x % A.length]).join('');
    this.sql.exec('UPDATE users SET recovery = ? WHERE id = ?', await sha(c), uid);
    return c.match(/.{5}/g)!.join('-');
  }
  me(uid: string) { const u = this.users.get(uid)!; return { id: u.id, name: u.display, user: u.name, created: u.created }; }

  /* ---------- requests ---------- */
  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url), p = url.pathname;
    if (url.origin !== this.origin && !/^\/(cal|\.well-known)/.test(p)) { this.origin = url.origin; this.setMeta('origin', url.origin); }
    try {
      if (p === '/mcp' || p.startsWith('/mcp/')) return await handleMcp(this, req, url);
      if (p.startsWith('/oauth/') || p.startsWith('/.well-known/')) return await handleOauth(this, req, url);
      if (p.startsWith('/cal/')) {
        const u = this.sql.exec('SELECT id FROM users WHERE cal = ?', p.slice(5).replace(/\.ics$/, '')).toArray()[0];
        if (!u) return new Response('Not found', { status: 404 });
        return new Response(calendarFeed(this.db(u.id as string), this.tz(u.id as string), url.origin), { headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'private, max-age=300' } });
      }
      return await this.api(req, url, p.slice(5));
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error(p, e instanceof Error ? e.stack : e);
      return json({ error: 'Something went wrong on the server.' }, 500);
    }
  }
  async api(req: Request, url: URL, path: string): Promise<Response> {
    const m = req.method, origin = req.headers.get('Origin');
    if (m !== 'GET' && origin && origin !== url.origin) throw new HttpError(403, 'Cross-site request refused.');
    const body: any = m !== 'GET' && !path.startsWith('files') ? await req.json().catch(() => ({})) || {} : {};
    if (m === 'POST' && (path === 'login' || path === 'signup' || path === 'recover')) return this.auth(path, body, req);
    const s = await this.session(req);
    if (path === 'hello') return json({ me: s && this.me(s.uid) });
    if (path.startsWith('invite/')) return json({ ok: !!this.invite(path.slice(7)) });
    if (!s) throw new HttpError(401, 'Please sign in.');
    const { uid } = s, key = `${m} ${path}`;
    switch (key) {
      case 'POST sync': return json(this.sync(uid, body));
      case 'GET ws': {
        if (req.headers.get('Upgrade') !== 'websocket') throw new HttpError(426, 'WebSocket expected');
        if (origin && origin !== url.origin) throw new HttpError(403, 'Cross-site request refused.');
        const pair = new WebSocketPair(); this.ctx.acceptWebSocket(pair[1], [uid]);
        return new Response(null, { status: 101, webSocket: pair[0] });
      }
      case 'POST logout': this.sql.exec('DELETE FROM sessions WHERE h = ?', s.h); if (body.endpoint) this.sql.exec('DELETE FROM push WHERE endpoint = ? AND uid = ?', body.endpoint, uid); return json({ ok: 1 }, 200, { 'Set-Cookie': 'todo_session=; Path=/; Max-Age=0' });
      case 'POST profile': { const d = String(body.name || '').trim().slice(0, 60); if (!d) throw new HttpError(400, 'Name is empty.'); this.users.get(uid)!.display = d; this.sql.exec('UPDATE users SET display = ? WHERE id = ?', d, uid); return json({ me: this.me(uid) }); }
      case 'POST password': {
        const r = this.sql.exec('SELECT salt, hash FROM users WHERE id = ?', uid).one() as any;
        this.throttle('p' + uid);
        if (!same(await sha(r.salt + String(body.old)), r.hash)) { this.throttle('p' + uid, true); throw new HttpError(403, 'The current password is wrong.'); }
        if (!/^[0-9a-f]{64}$/.test(String(body.key))) throw new HttpError(400, 'Bad password data.');
        await this.setKey(uid, body.key); this.sql.exec('DELETE FROM sessions WHERE uid = ? AND h != ?', uid, s.h); return json({ ok: 1 });
      }
      case 'POST recovery': return json({ recovery: await this.newRecovery(uid) });
      case 'POST invite': if (!this.isAdmin(uid)) throw new HttpError(403, 'Only the person who set up the app can invite new people.'); return json({ link: this.newInvite(uid, null) });
      case 'POST join': return json(this.join(uid, String(body.token)));
      case 'POST share': return json(this.share(uid, String(body.list)));
      case 'POST shareinfo': return json(this.shareInfo(uid, String(body.list)));
      case 'POST unshare': return json(this.unshare(uid, String(body.list)));
      case 'POST kick': { const who = String(body.uid || uid); if (who !== uid) this.mustOwn(uid, String(body.list)); this.dropMember(String(body.list), who); return json({ ok: 1 }); }
      case 'GET trash': return json({ items: [...this.items.values()].filter(i => i.f.del && (i.type === 'task' || i.type === 'list') && this.sees(uid, i)).sort((a, b) => b.t.del - a.t.del).slice(0, 3000).map(i => ({ ...this.ent(i), at: i.t.del, listName: this.items.get(i.f.list)?.f.name, listGone: !!this.items.get(i.f.list)?.f.del })) });
      case 'GET info': { const cal = this.sql.exec('SELECT cal FROM users WHERE id = ?', uid).one().cal; return json({ admin: this.isAdmin(uid), bytes: this.usedBy(uid), cal: cal ? `${url.origin}/cal/${cal}.ics` : null, vapid: (await this.vapid()).pub, devices: this.sql.exec('SELECT label, created FROM push WHERE uid = ?', uid).toArray(), sessions: this.sql.exec('SELECT label, seen, h = ? AS here FROM sessions WHERE uid = ? ORDER BY seen DESC', s.h, uid).toArray() }); }
      case 'POST calreset': this.sql.exec('UPDATE users SET cal = ? WHERE id = ?', secret(16), uid); return json({ ok: 1 });
      case 'POST caloff': this.sql.exec('UPDATE users SET cal = NULL WHERE id = ?', uid); return json({ ok: 1 });
      case 'POST push': {
        if (!(url.hostname === 'localhost' ? /^https?:\/\// : /^https:\/\//).test(String(body.endpoint)) || !body.p256dh || !body.auth) throw new HttpError(400, 'Bad subscription');
        this.sql.exec('INSERT OR REPLACE INTO push VALUES(?, ?, ?, ?, ?, ?)', body.endpoint, uid, String(body.p256dh), String(body.auth), String(body.label || '').slice(0, 80), Date.now());
        return json({ ok: 1 });
      }
      case 'POST pushoff': this.sql.exec('DELETE FROM push WHERE endpoint = ? AND uid = ?', String(body.endpoint), uid); return json({ ok: 1 });
      case 'POST pushtest': return json({ sent: await this.notify(uid, { kind: 'test', title: 'Notifications work', body: 'Reminders will look like this.' }) });
      case 'POST act': return json(this.act(uid, body));
      case 'GET activity': return json({ items: this.activity(uid) });
      case 'POST undo': return json(this.undoActivity(uid, Number(body.id)));
      case 'GET tokens': return json({ items: this.sql.exec('SELECT id, name, scope, lists, client, created, used FROM tokens WHERE uid = ? ORDER BY created DESC', uid).toArray().map((t: any) => ({ ...t, lists: t.lists && JSON.parse(t.lists) })) });
      case 'POST token': { const t = secret(24); this.addToken(uid, body, await sha(t), null, null, null); return json({ token: t, url: `${url.origin}/mcp` }); }
      case 'POST tokenedit': this.sql.exec('UPDATE tokens SET scope = ?, lists = ? WHERE id = ? AND uid = ?', body.scope === 'write' ? 'write' : 'read', Array.isArray(body.lists) ? JSON.stringify(body.lists) : null, String(body.id), uid); return json({ ok: 1 });
      case 'POST tokenoff': this.sql.exec('DELETE FROM tokens WHERE id = ? AND uid = ?', String(body.id), uid); return json({ ok: 1 });
      case 'POST files': return this.upload(uid, req, url);
    }
    if (m === 'GET' && path.startsWith('files/')) return this.download(uid, path.slice(6));
    throw new HttpError(404, 'Not found');
  }
  addToken(uid: string, o: any, hash: string, refresh: string | null, client: string | null, expires: number | null) {
    const id = newId();
    this.sql.exec('INSERT INTO tokens VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)', id, uid, String(o.name || 'Agent').slice(0, 60), o.scope === 'write' ? 'write' : 'read', Array.isArray(o.lists) ? JSON.stringify(o.lists.map(String)) : null, hash, refresh, expires, client, Date.now());
    return id;
  }
  /** Buttons on notifications: finish, snooze, or add a task without opening the app. */
  act(uid: string, b: any) {
    const c = this.ctxFor(uid), db = this.db(uid);
    if (b.action === 'add') {
      const title = String(b.title || '').trim().slice(0, 2000); if (!title) throw new HttpError(400, 'Empty task');
      this.apply(uid, [{ id: newId(), type: 'task', f: { title, list: inboxId(uid), order: -c.now / 1e6, created: c.now, createdBy: uid } }]);
      return { ok: 1 };
    }
    const t = db.get(String(b.id)) as Task | undefined;
    if (!t || t.del) throw new HttpError(404, 'Task not found');
    if (b.action === 'done') this.apply(uid, complete(db, t.id, c));
    if (b.action === 'snooze') {
      const at = wallAt(c.now + Math.min(10080, Math.max(1, Number(b.minutes) || 10)) * 6e4, this.tz(uid)), now = wallAt(c.now, this.tz(uid));
      const keep = (t.reminders || []).filter(r => (reminderWall(t, r) || '') > now || r.before != null);
      this.apply(uid, [{ id: t.id, type: 'task', f: { reminders: [...keep, { id: newId(), at }] } }]);
    }
    return { ok: 1 };
  }
  async upload(uid: string, req: Request, url: URL) {
    if (Number(req.headers.get('Content-Length')) > MAX_FILE) throw new HttpError(413, 'Files can be up to 25 MB.');
    const buf = await req.arrayBuffer();
    if (!buf.byteLength) throw new HttpError(400, 'That file is empty.');
    if (buf.byteLength > MAX_FILE) throw new HttpError(413, 'Files can be up to 25 MB.');
    if (this.sql.databaseSize + buf.byteLength > 950 * 1024 * 1024) throw new HttpError(507, 'Storage is full. Remove some attachments first.');
    if (this.usedBy(uid) + buf.byteLength > MAX_ACCOUNT) throw new HttpError(507, 'Your attachments have reached 250 MB. Remove some first.');
    const id = secret(16), name = (url.searchParams.get('name') || 'file').slice(0, 200), type = (url.searchParams.get('type') || 'application/octet-stream').slice(0, 100);
    this.ctx.storage.transactionSync(() => {
      this.sql.exec('INSERT INTO files VALUES(?, ?, ?, ?, ?, ?)', id, uid, name, type, buf.byteLength, Date.now());
      for (let o = 0, n = 0; o < buf.byteLength; o += CHUNK, n++) this.sql.exec('INSERT INTO chunks VALUES(?, ?, ?)', id, n, buf.slice(o, o + CHUNK));
    });
    return json({ id, name, type, size: buf.byteLength });
  }
  usedBy(uid: string) { return Number(this.sql.exec('SELECT COALESCE(SUM(size), 0) AS n FROM files WHERE uid = ?', uid).one().n); }
  /** Your own files, plus those attached to something you can see. */
  mayOpen(uid: string, f: any) { if (f.uid === uid) return true; for (const i of this.items.values()) if (!i.f.del && (i.f.bg === f.id || i.f.files?.some((x: any) => x.id === f.id)) && this.sees(uid, i)) return true; return false; }
  download(uid: string, id: string) {
    const f = this.sql.exec('SELECT * FROM files WHERE id = ?', id).toArray()[0] as any;
    if (!f || !this.mayOpen(uid, f)) throw new HttpError(404, 'File not found');
    let n = 0;
    const sql = this.sql, body = new ReadableStream({ pull(c) { const r = sql.exec('SELECT data FROM chunks WHERE id = ? AND n = ?', id, n++).toArray()[0]; if (r) c.enqueue(new Uint8Array(r.data as ArrayBuffer)); else c.close(); } });
    const inline = /^(image\/(png|jpeg|gif|webp|avif)|application\/pdf|audio\/|video\/|text\/plain)/.test(f.type);
    return new Response(body, { headers: { 'Content-Type': inline ? f.type : 'application/octet-stream', 'Content-Length': String(f.size), 'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.name)}`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', ...(f.type === 'application/pdf' ? {} : { 'Content-Security-Policy': "sandbox; default-src 'none'" }) } });
  }
  webSocketMessage() { /* only pings, answered automatically */ }
  webSocketClose(ws: WebSocket) { try { ws.close(); } catch { /* already closed */ } }
}
