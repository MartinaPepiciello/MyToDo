// Waits for a real reminder to fire, so this one takes about a minute.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import { createServer } from 'node:http';
import { startServer } from './server.ts';
import { b64u } from '../worker/push.ts';

test('a reminder reaches the device once, on time; finished tasks stay quiet; dead devices are forgotten', async () => {
  const S = await startServer(8797), hits: { at: number; path: string; auth?: string; enc?: string }[] = [];
  const fake = createServer((q, r) => { q.resume(); hits.push({ at: Date.now(), path: q.url!, auth: q.headers.authorization, enc: q.headers['content-encoding'] as string }); r.statusCode = q.url === '/dead' ? 410 : 201; r.end(); }).listen(8798);
  try {
    const h: any = { 'Content-Type': 'application/json' }, post = async (p: string, b: any) => { const r = await fetch(S.url + p, { method: 'POST', headers: h, body: JSON.stringify(b) }); if (r.headers.get('set-cookie')) h.Cookie = r.headers.get('set-cookie')!.split(';')[0]; return await r.json() as any; };
    const me = (await post('/api/signup', { name: 'anna', key: createHash('sha256').update('x').digest('hex'), tz: 'Asia/Tokyo' })).me, k = await webcrypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as CryptoKeyPair, p256dh = b64u(await webcrypto.subtle.exportKey('raw', k.publicKey));
    for (const x of ['ok', 'dead']) await post('/api/push', { endpoint: `http://localhost:8798/${x}`, p256dh, auth: b64u(new Uint8Array(16)) });
    const next = Math.ceil((Date.now() + 3000) / 6e4) * 6e4, wall = new Date(next + 9 * 36e5).toISOString().slice(0, 16), list = `inbox:${me.id}`, T = (id: string, f: any) => ({ id, type: 'task', f: { title: id, list, ...f } });
    await post('/api/sync', { ops: [T('ring', { reminders: [{ id: '1', at: wall }] }), T('done', { done: true, reminders: [{ id: '2', at: wall }] }), T('relative', { due: wall.slice(0, 10), dueTime: wall.slice(11), reminders: [{ id: '3', before: 0 }] })] });
    while (Date.now() < next + 4000) await new Promise(r => setTimeout(r, 250));
    const ok = hits.filter(x => x.path === '/ok'); assert.equal(ok.length, 2, JSON.stringify(hits)); assert.ok(ok[0].at >= next && ok[0].at < next + 3500, `late by ${ok[0].at - next} ms`); assert.match(ok[0].auth!, /^vapid t=.+, k=.+/); assert.equal(ok[0].enc, 'aes128gcm');
    assert.equal((await (await fetch(S.url + '/api/info', { headers: h })).json() as any).devices.length, 1);
  } finally { fake.close(); S.stop(); }
});
