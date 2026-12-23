import { api, local } from './store.ts';
const b64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
export async function pushOn(): Promise<boolean> { if (!pushSupported()) return false; const r = await navigator.serviceWorker.getRegistration(); return Notification.permission === 'granted' && !!(await r?.pushManager.getSubscription()); }
async function subscribe() {
  const r = await navigator.serviceWorker.ready, { vapid } = await api('info'); let s = await r.pushManager.getSubscription();
  if (s && s.options.applicationServerKey && btoa(String.fromCharCode(...new Uint8Array(s.options.applicationServerKey))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') !== vapid) { await s.unsubscribe(); s = null; }
  s ||= await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(vapid) });
  const j = s.toJSON(); await api('push', { endpoint: j.endpoint, p256dh: j.keys!.p256dh, auth: j.keys!.auth, label: /Android/.test(navigator.userAgent) ? 'Android phone' : /Windows/.test(navigator.userAgent) ? 'Windows computer' : 'Device' });
}
export async function enablePush() {
  if (!pushSupported()) throw new Error('This browser does not support notifications. On iPhone, add the app to the home screen first.');
  if (await Notification.requestPermission() !== 'granted') throw new Error('Notifications are blocked. Allow them for this site in the browser settings, then try again.');
  await subscribe(); local.set('push', true);
}
export async function disablePush() { const s = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription(); if (s) { await api('pushoff', { endpoint: s.endpoint }); await s.unsubscribe(); } local.set('push', false); }
/** Browsers sometimes drop or rotate subscriptions; quietly renew ours at start. */
export async function refreshPush() { try { if (local.get('push', false) && Notification.permission === 'granted') await subscribe(); if (local.get('quickAdd', false) && Notification.permission === 'granted') (await navigator.serviceWorker.ready).active?.postMessage('quickadd'); } catch { /* offline: next time */ } }
