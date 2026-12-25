// Keeps the app available offline and shows reminders. The build fills in the version and file list below.
const CACHE = 'app-__VERSION__', FILES = __FILES__, KEEP = [CACHE, 'files', 'acts'];

self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => !KEEP.includes(k)).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('message', e => {
  if (e.data === 'update') self.skipWaiting();
  if (e.data === 'flush') e.waitUntil(flush());
  if (e.data === 'quickadd') e.waitUntil(quickAdd());
  if (e.data === 'signout') e.waitUntil(Promise.all([caches.delete('files'), caches.delete('acts')]));
});
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  if (u.pathname.startsWith('/api/files/')) { // attachments never change, so one download is enough
    e.respondWith(caches.open('files').then(async c => { const hit = await c.match(u.pathname); if (hit) return hit; const r = await fetch(e.request); if (r.status === 200) c.put(u.pathname, r.clone()); return r; }));
    return;
  }
  if (/^\/(api|mcp|oauth|cal|\.well-known)(\/|$)/.test(u.pathname)) return;
  e.respondWith(caches.open(CACHE).then(async c => (await c.match(e.request.mode === 'navigate' ? '/' : u.pathname)) || fetch(e.request)));
});

/* ---------- notifications ---------- */
const show = (title, o) => self.registration.showNotification(title, { icon: '/icon-192.png', badge: '/badge.png', ...o });
self.addEventListener('push', e => {
  let d = {}; try { d = e.data.json(); } catch { /* empty push */ }
  const o = { body: d.body, tag: d.id ? 'task-' + d.id : d.kind, renotify: true, data: d, silent: !!d.silent };
  if (!d.silent && d.vibrate) o.vibrate = [120, 60, 120];
  if (d.kind === 'reminder') { o.requireInteraction = true; o.actions = [{ action: 'done', title: 'Complete' }, { action: 'snooze', title: 'Snooze 10 min' }]; }
  e.waitUntil(show(d.title || 'My ToDo', o));
});
const quickAdd = () => show('Add a task', { body: 'Type here without opening the app.', tag: 'quickadd', silent: true, requireInteraction: true, data: { kind: 'quickadd' }, actions: [{ action: 'add', type: 'text', title: 'Add', placeholder: 'What needs doing?' }] });
self.addEventListener('notificationclick', e => {
  const d = e.notification.data || {};
  e.notification.close();
  if (e.action === 'done' || e.action === 'snooze') return e.waitUntil(act({ action: e.action, id: d.id, minutes: 10 }));
  if (d.kind === 'quickadd' && e.reply) return e.waitUntil(act({ action: 'add', title: e.reply }).then(quickAdd));
  const to = '/#/' + (d.kind === 'reminder' ? 'planned/t/' + d.id : d.kind === 'due' ? 'due' : d.kind === 'quickadd' ? 'myday?add=1' : 'myday?from=reminder');
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async cs => { if (cs[0]) { cs[0].postMessage({ go: to.slice(3) }); return cs[0].focus(); } return self.clients.openWindow(to); }));
});
async function send(body) { const r = await fetch('/api/act', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body }); if (r.status >= 500) throw new Error('server'); }
async function act(o) {
  const body = JSON.stringify(o);
  try { await send(body); } catch { // offline: keep it and retry when the connection is back
    await (await caches.open('acts')).put('/act/' + Date.now(), new Response(body));
    try { await self.registration.sync.register('acts'); } catch { /* flushed when the app opens */ }
  }
}
async function flush() { const c = await caches.open('acts'); for (const k of await c.keys()) { const r = await c.match(k); await send(await r.text()); await c.delete(k); } }
self.addEventListener('sync', e => { if (e.tag === 'acts') e.waitUntil(flush()); });
