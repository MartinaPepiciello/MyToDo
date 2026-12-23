import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes, webcrypto } from 'node:crypto';
import { startServer } from './server.ts';
import { encrypt, unb64u, b64u } from '../worker/push.ts';

let S: Awaited<ReturnType<typeof startServer>>;
before(async () => { S = await startServer(8791); });
after(() => S?.stop());
const key = (s: string) => createHash('sha256').update(s).digest('hex');
class Client {
  cookie = ''; cursor = 0; me: any; items = new Map<string, any>();
  async call(path: string, body?: any, method = body === undefined ? 'GET' : 'POST') {
    const r = await fetch(S.url + path, { method, headers: { Cookie: this.cookie, ...(method === 'POST' ? { 'Content-Type': 'application/json', Origin: S.url } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const c = r.headers.get('set-cookie'); if (c) this.cookie = c.split(';')[0];
    return { status: r.status, body: await r.json() as any };
  }
  async signup(name: string, invite?: string) { const r = await this.call('/api/signup', { name, display: name, key: key(name), invite, tz: 'Europe/Rome' }); if (r.status === 200) this.me = r.body.me; return r; }
  async sync(ops: any[] = []) {
    const { body } = await this.call('/api/sync', { cursor: this.cursor, ops });
    for (const i of body.items) this.items.set(i.id, i.f); for (const g of body.gone) this.items.delete(g);
    this.cursor = body.cursor; return body;
  }
}
const task = (id: string, f: any, ts?: number) => ({ id, type: 'task', f, ts });
const a = new Client(), a2 = new Client(), b = new Client();
let inbox: string;

test('accounts: only invited people get in, and nothing is readable without signing in', async () => {
  const r = await a.signup('anna'); assert.equal(r.status, 200); assert.match(r.body.recovery, /^\w{5}-\w{5}-\w{5}-\w{5}$/);
  assert.equal((await new Client().signup('anna')).status, 401); assert.equal((await new Client().signup('zed', 'nope')).status, 401);
  const inv = (await a.call('/api/invite', {})).body.link.split('/').pop(), race = await Promise.all([new Client().signup('cleo', inv), new Client().signup('dora', inv)]); assert.deepEqual(race.map(x => x.status).sort(), [200, 401]);
  for (const [m, u] of [['POST', 'sync'], ['GET', 'ws'], ['GET', 'info'], ['GET', 'trash'], ['GET', 'activity'], ['GET', 'tokens'], ['POST', 'token'], ['POST', 'share'], ['POST', 'shareinfo'], ['POST', 'join'], ['POST', 'act'], ['POST', 'undo'], ['POST', 'password'], ['POST', 'recovery'], ['POST', 'files'], ['GET', 'files/x'], ['POST', 'calreset']]) assert.equal((await b.call('/api/' + u, m === 'GET' ? undefined : {}, m)).status, 401, u);
  assert.deepEqual((await b.call('/api/hello')).body, { me: null });
  assert.equal((await a2.call('/api/login', { name: 'Anna', key: key('nope') })).status, 401);
  assert.equal((await a2.call('/api/login', { name: 'Anna', key: key('anna') })).status, 200);
  assert.equal((await b.call('/api/sync', {})).status, 401);
  inbox = `inbox:${a.me.id}`;
  const rec = await new Client().call('/api/recover', { name: 'anna', code: 'AAAAA', key: key('x') }); assert.equal(rec.status, 401);
});
test('sync: two devices, latest edit per field wins, offline edits merge', async () => {
  await a.sync(); await a2.sync(); assert.equal(a.items.get(inbox).name, 'Tasks');
  const t = Date.now();
  await a.sync([task('t1', { title: 'Milk', list: inbox, order: 1 }, t)]); await a2.sync(); assert.equal(a2.items.get('t1').title, 'Milk');
  await a2.sync([task('t1', { title: 'Oat milk' }, t + 20)]);
  await a.sync([task('t1', { title: 'Old offline name', star: true }, t + 10)]);
  assert.deepEqual([a.items.get('t1').title, a.items.get('t1').star], ['Oat milk', true]);
  await a.sync([task('t1', { del: true }, t + 30)]); await a2.sync(); assert.equal(a2.items.get('t1').del, true);
  await a.sync([task('t1', { del: false }, t + 40)]); await a2.sync(); assert.equal(a2.items.get('t1').title, 'Oat milk');
});
test('live updates reach other devices', async () => {
  const ws = new WebSocket(S.url.replace('http', 'ws') + '/api/ws', { headers: { Cookie: a2.cookie } } as any);
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
  const got = new Promise<any>(ok => ws.onmessage = e => ok(JSON.parse(String(e.data))));
  const r = await a.sync([task('t2', { title: 'Live', list: inbox, order: 2 })]);
  assert.equal((await got).seq, r.cursor); ws.close();
});
test('sharing: join by link, private lists stay private, moving out removes, stop sharing works', async () => {
  await a.sync([{ id: 'L1', type: 'list', f: { name: 'Family' } }, { id: 'g1', type: 'tag', f: { name: 'home' } }, { id: 'g2', type: 'tag', f: { name: 'secret tag' } }, task('s1', { title: 'Shared', list: 'L1', tags: ['g1'] })]);
  const link = (await a.call('/api/share', { list: 'L1' })).body.link as string;
  assert.equal((await a.call('/api/share', { list: inbox })).status, 400);
  const tok = link.split('/').pop()!;
  assert.deepEqual((await new Client().call('/api/invite/' + tok)).body, { ok: true }); // no list name before signing in
  assert.equal((await b.signup('ben', (await a.call('/api/invite', {})).body.link.split('/').pop())).status, 200); await b.sync(); assert.deepEqual([...b.items.keys()].sort(), [`inbox:${b.me.id}`, `settings:${b.me.id}`]);
  assert.equal((await b.call('/api/shareinfo', { list: 'L1' })).status, 404); assert.equal((await b.call('/api/kick', { list: 'L1', uid: a.me.id })).status, 403);
  assert.equal(b.items.has('L1'), false);
  assert.equal((await b.call('/api/join', { token: tok })).body.list, 'L1');
  const s = await b.sync(); assert.equal(b.items.get('s1').title, 'Shared'); assert.equal(b.items.get('g1').name, 'home'); assert.equal(b.items.has('g2'), false); await a.sync([task('s1', { tags: ['g1', 'g2'] })]); await b.sync(); assert.equal(b.items.get('g2').name, 'secret tag'); assert.equal(b.items.has('t2'), false); assert.equal(s.shared.L1.length, 2);
  // Ben may not touch Anna's private list, tags or delete her list.
  const no = await b.sync([task('t2', { title: 'hacked' }), task('x', { title: 'x', list: inbox }), { id: 'L1', type: 'list', f: { del: true } }, { id: 'g1', type: 'tag', f: { name: 'mine' } }, { id: `settings:${a.me.id}`, type: 'settings', f: { tz: 'UTC' } }]);
  assert.deepEqual(no.gone.sort(), ['settings:' + a.me.id, 't2', 'x'].sort()); await a.sync(); assert.equal(a.items.get('t2').title, 'Live'); assert.equal(a.items.get('L1').del, undefined); assert.equal(a.items.get('g1').name, 'home');
  await b.sync([task('s2', { title: 'From Ben', list: 'L1', [`md:${b.me.id}`]: '2026-12-23', [`md:${a.me.id}`]: '2026-12-23' })]); await a.sync();
  assert.equal(a.items.get('s2')[`md:${b.me.id}`], '2026-12-23'); assert.equal(a.items.get('s2')[`md:${a.me.id}`], undefined);
  await a.sync([task('s1', { list: inbox })]); await b.sync(); assert.equal(b.items.has('s1'), false);
  assert.equal((await b.call('/api/unshare', { list: 'L1' })).status, 403);
  await a.call('/api/unshare', { list: 'L1' }); assert.deepEqual((await b.sync()).lists, [`inbox:${b.me.id}`]);
  assert.equal((await b.call('/api/join', { token: tok })).status, 404);
});
test('invitations: a list link brings a new person in once; only the first account can let people in', async () => {
  await a.sync([{ id: 'L9', type: 'list', f: { name: 'Trip' } }]); await b.sync([{ id: 'B1', type: 'list', f: { name: 'Bens' } }]);
  const tok = async (c: Client, list: string) => (await c.call('/api/share', { list })).body.link.split('/').pop(), t = await tok(a, 'L9'), e = new Client();
  assert.equal((await e.signup('eve', t)).body.list, 'L9'); await e.sync(); assert.equal(e.items.get('L9').name, 'Trip'); assert.equal(e.items.has(inbox), false);
  assert.equal((await new Client().signup('fay', t)).status, 401); assert.equal((await b.call('/api/join', { token: t })).status, 404);
  assert.equal((await b.call('/api/invite', {})).status, 403); const bt = await tok(b, 'B1'); assert.equal((await new Client().signup('fay', bt)).status, 401); assert.equal((await e.call('/api/join', { token: bt })).body.list, 'B1');
  const s = await tok(a, 'L9'); await a.call('/api/unshare', { list: 'L9' }); assert.equal((await b.call('/api/join', { token: s })).status, 404); assert.equal((await e.sync()).lists.includes('L9'), false);
});
test('old completed tasks are deleted after the chosen time, only in your own lists', async () => {
  const ago = (d: number) => Date.now() - d * 864e5, set = (n: number) => a.sync([{ id: 'settings:' + a.me.id, type: 'settings', f: { keepDone: n } }]);
  await b.sync([{ id: 'KB', type: 'list', f: { name: 'Bens list' } }]); await a.call('/api/join', { token: (await b.call('/api/share', { list: 'KB' })).body.link.split('/').pop() });
  await a.sync([task('k1', { title: 'old', list: inbox, done: true, doneAt: ago(40) }), task('k1s', { title: 'step', list: inbox, parent: 'k1', done: true, doneAt: ago(40) }), task('k2', { title: 'recent', list: inbox, done: true, doneAt: ago(20) }), task('k3', { title: 'open', list: inbox }), task('k3s', { title: 'done step', list: inbox, parent: 'k3', done: true, doneAt: ago(90) }), task('kb', { title: 'in bens', list: 'KB', done: true, doneAt: ago(400) })]);
  const gone = () => ['k1', 'k1s', 'k2', 'k3', 'k3s', 'kb'].filter(i => a.items.get(i)?.del);
  assert.deepEqual(gone(), []); await set(30); await a.sync(); assert.deepEqual(gone(), ['k1', 'k1s']);
  await a.sync([task('k1', { del: false }), task('k1s', { del: false })]); await set(29); await a.sync(); assert.deepEqual(gone(), [], 'a restored task stays');
  await set(7); await a.sync(); assert.deepEqual(gone(), ['k2']); await set(0);
});
test('attachments and calendar feed', async () => {
  const data = randomBytes(4_000_000);
  const up = await (await fetch(`${S.url}/api/files?name=caf%C3%A9.bin&type=image/svg%2Bxml`, { method: 'POST', body: data, headers: { Cookie: a.cookie } })).json() as any;
  const dl = await fetch(`${S.url}/api/files/${up.id}`, { headers: { Cookie: a.cookie } });
  assert.equal(Buffer.compare(Buffer.from(await dl.arrayBuffer()), data), 0); assert.equal(dl.headers.get('content-type'), 'application/octet-stream');
  assert.equal((await fetch(`${S.url}/api/files/${up.id}`)).status, 401); assert.equal((await fetch(`${S.url}/api/files/${up.id}`, { headers: { Cookie: b.cookie } })).status, 404);
  await a.sync([task('c1', { title: 'Dentist, 2nd; visit', list: inbox, due: '2027-01-04', dueTime: '09:30', repeat: { n: 1, unit: 'week', days: [1] } })]);
  assert.equal((await a.call('/api/info')).body.cal, null); await a.call('/api/calreset', {}); const feed = (await a.call('/api/info')).body.cal;
  const ics = await (await fetch(feed)).text();
  assert.match(ics, /DTSTART:20270104T093000\r\n/); assert.match(ics, /SUMMARY:Dentist\\, 2nd\\; visit/); assert.match(ics, /BYDAY=MO/);
  assert.equal((await fetch(S.url + '/cal/nope.ics')).status, 404); assert.equal((await fetch(S.url + '/cal/.ics')).status, 404); await a.call('/api/caloff', {}); assert.equal((await fetch(feed)).status, 404);
});
test('notification buttons: complete, snooze, quick add', async () => {
  await a.call('/api/act', { action: 'add', title: 'From notification' });
  await a.sync(); const [id] = [...a.items].find(([, f]) => f.title === 'From notification')!;
  await a.call('/api/act', { action: 'snooze', id, minutes: 60 }); await a.sync(); assert.equal(a.items.get(id).reminders.length, 1);
  await a.call('/api/act', { action: 'done', id }); await a.sync(); assert.equal(a.items.get(id).done, true);
});

/* ---------- agents ---------- */
let n = 0;
const mcp = async (tok: string, method: string, params?: any, viaUrl = false) => { const r = await fetch(S.url + '/mcp' + (viaUrl ? '/' + tok : ''), { method: 'POST', headers: { 'Content-Type': 'application/json', ...(viaUrl ? {} : { Authorization: 'Bearer ' + tok }) }, body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method, params }) }); return { status: r.status, head: r.headers, body: r.status === 202 ? null : await r.json() as any }; };
const tool = async (tok: string, name: string, args: any = {}) => { const r = await mcp(tok, 'tools/call', { name, arguments: args }); const t = r.body.result; return t.isError ? { error: t.content[0].text } : JSON.parse(t.content[0].text); };
test('agent: full read-write round, confirm before delete, undo', async () => {
  const t = (await a.call('/api/token', { name: 'Bot', scope: 'write' })).body.token;
  assert.equal((await mcp(t, 'initialize', { protocolVersion: '2025-06-18' })).body.result.serverInfo.name, 'my-todo');
  assert.equal((await mcp(t, 'ping', {}, true)).status, 200); assert.equal((await mcp('bad', 'ping')).status, 401);
  assert.ok((await tool(t, 'get_overview')).lists.length >= 2);
  const c = await tool(t, 'create_tasks', { tasks: [{ title: 'Plan trip', list: 'Family', due: '2027-02-01', due_time: '18:00', repeat: 'every month', reminders: ['30 min before'], tags: ['travel', 'Travel'], section: 'Soon', my_day: 'today', steps: ['Book', 'Pack'] }] });
  const id = c.created[0].id, g = await tool(t, 'get_task', { id });
  assert.deepEqual([g.steps.length, g.repeat, g.reminders, g.tags, g.section, g.my_day], [2, 'every month', ['30 min before'], ['travel', 'travel'], 'Soon', 'today']);
  await a.sync(); assert.equal(a.items.get(id).title, 'Plan trip');
  assert.match((await tool(t, 'update_tasks', { ids: [id], due: 'tomorrow' })).error, /YYYY-MM-DD/);
  await tool(t, 'update_tasks', { ids: [id], title: 'Plan the trip', priority: 'high' });
  assert.equal((await tool(t, 'get_tasks', { search: 'book' })).total >= 1, true);
  assert.equal((await tool(t, 'delete_tasks', { ids: [id] })).needs_confirmation, true); await a.sync(); assert.ok(!a.items.get(id).del);
  await tool(t, 'delete_tasks', { ids: [id], confirm: true }); await a.sync(); assert.equal(a.items.get(id).del, true);
  const log = (await tool(t, 'get_activity')).changes; assert.match(log[0].what, /Deleted "Plan the trip"/);
  await tool(t, 'undo_change', { activity_id: log[0].activity_id }); await a.sync(); assert.equal(a.items.get(id).del, false);
  // The person edits after the agent: undoing the agent's edit must keep the person's newer title.
  await a.sync([task(id, { title: 'My own title' }, Date.now() + 5)]);
  const u = (await a.call('/api/undo', { id: log[1].activity_id })).body; assert.equal(u.keptNewerEdits, 1); await a.sync(); assert.deepEqual([a.items.get(id).title, a.items.get(id).priority], ['My own title', undefined]);
  assert.equal((await a.call('/api/undo', { id: log[1].activity_id })).status, 409);
  const done = await tool(t, 'complete_tasks', { ids: [id] }); assert.equal(done.next_occurrences[0].due, '2027-03-01');
});
test('agent: read-only and per-list limits', async () => {
  const r = (await a.call('/api/token', { name: 'Reader', scope: 'read' })).body.token, l = (await a.call('/api/token', { name: 'Limited', scope: 'write', lists: ['L1'] })).body.token;
  assert.match((await tool(r, 'create_tasks', { tasks: [{ title: 'x' }] })).error, /read-only/); assert.ok((await mcp(r, 'tools/list')).body.result.tools.every((t: any) => t.annotations.readOnlyHint));
  assert.deepEqual((await tool(l, 'get_overview')).lists.map((x: any) => x.name), ['Family']);
  assert.match((await tool(l, 'get_task', { id: 't2' })).error, /No task/); assert.match((await tool(l, 'create_tasks', { tasks: [{ title: 'x' }] })).error, /Say which list/); assert.match((await tool(l, 'save_list', { name: 'New' })).error, /limited/);
  assert.ok((await tool(l, 'create_tasks', { tasks: [{ title: 'ok', list: 'Family' }] })).created);
});
test('agent: OAuth sign-in as Muse and Claude do it', async () => {
  const w = (await mcp('', 'ping')).head.get('www-authenticate')!; const meta = await (await fetch(w.match(/resource_metadata="([^"]+)"/)![1])).json() as any;
  const as = await (await fetch(meta.authorization_servers[0] + '/.well-known/oauth-authorization-server')).json() as any, uri = 'https://agent.meta.ai/api/hatch/oauth/callback';
  const post = (u: string, o: any) => fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(o) });
  assert.equal((await post(as.registration_endpoint, { redirect_uris: ['javascript:alert(1)'] })).status, 400);
  const cl = await (await post(as.registration_endpoint, { client_name: 'Muse', redirect_uris: [uri] })).json() as any, ver = b64u(randomBytes(32)), ch = createHash('sha256').update(ver).digest('base64url');
  const q = { client_id: cl.client_id, redirect_uri: uri, response_type: 'code', code_challenge: ch, code_challenge_method: 'S256', state: 'z z' };
  const red = await fetch(as.authorization_endpoint + '?' + new URLSearchParams(q), { redirect: 'manual' }); assert.match(red.headers.get('location')!, /#\/connect\?client_id=/);
  assert.equal((await a.call('/oauth/approve', { ...q, redirect_uri: 'https://evil.example/', allow: true })).status, 400);
  const back = new URL((await a.call('/oauth/approve', { ...q, allow: true, access: 'write' })).body.redirect); assert.equal(back.searchParams.get('state'), 'z z');
  const tk = (o: any) => fetch(as.token_endpoint, { method: 'POST', body: new URLSearchParams(o) });
  const code = { grant_type: 'authorization_code', code: back.searchParams.get('code')!, client_id: cl.client_id, redirect_uri: uri, code_verifier: ver };
  const t = await (await tk(code)).json() as any; assert.ok((await tool(t.access_token, 'get_overview')).lists); assert.equal((await tk(code)).status, 400);
  const t2 = await (await tk({ grant_type: 'refresh_token', refresh_token: t.refresh_token, client_id: cl.client_id })).json() as any;
  assert.equal((await mcp(t.access_token, 'ping')).status, 401); assert.equal((await mcp(t2.access_token, 'ping')).status, 200);
});
test('web push encryption matches the RFC 8291 example', async () => {
  const pub = 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8', d = 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', xy = unb64u(pub);
  const alg = { name: 'ECDH', namedCurve: 'P-256' }, base = { kty: 'EC', crv: 'P-256', x: b64u(xy.slice(1, 33)), y: b64u(xy.slice(33)) };
  const pair = { publicKey: await webcrypto.subtle.importKey('jwk', base, alg, true, []), privateKey: await webcrypto.subtle.importKey('jwk', { ...base, d }, alg, true, ['deriveBits']) };
  const out = await encrypt('When I grow up, I want to be a watermelon', 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', 'BTBZMqHH6r4Tts7J_aSIgg', { pair: pair as any, salt: unb64u('DGv6ra1nlYgDCS1FRnbzlw') });
  assert.equal(b64u(out), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});
