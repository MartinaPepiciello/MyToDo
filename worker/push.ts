// Web Push (RFC 8291 encryption + VAPID sign-in), using only the built-in Web Crypto.
const enc = new TextEncoder();
export const b64u = (b: ArrayBuffer | Uint8Array) => { let s = ''; for (const x of new Uint8Array(b as ArrayBuffer)) s += String.fromCharCode(x); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
export const unb64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const cat = (...a: Uint8Array[]) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, len: number) {
  const k = await crypto.subtle.importKey('raw', ikm as any, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info } as any, k, len * 8));
}
export interface Vapid { pub: string; jwk: JsonWebKey }
export async function newVapid(): Promise<Vapid> {
  const k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
  return { pub: b64u(await crypto.subtle.exportKey('raw', k.publicKey) as ArrayBuffer), jwk: await crypto.subtle.exportKey('jwk', k.privateKey) as JsonWebKey };
}
export async function encrypt(body: string, p256dh: string, auth: string, testKeys?: { pair: CryptoKeyPair; salt: Uint8Array }) {
  const ua = unb64u(p256dh), salt = testKeys?.salt || crypto.getRandomValues(new Uint8Array(16));
  const pair = testKeys?.pair || await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as CryptoKeyPair;
  const as = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey) as ArrayBuffer);
  const uaKey = await crypto.subtle.importKey('raw', ua, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const secret = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey } as any, pair.privateKey, 256));
  const ikm = await hkdf(unb64u(auth), secret, cat(enc.encode('WebPush: info\0'), ua, as), 32);
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, cat(enc.encode(body), new Uint8Array([2]))));
  return cat(salt, new Uint8Array([0, 0, 16, 0, as.length]), as, ct);
}
/** Returns false when the subscription no longer exists and should be forgotten. */
export async function sendPush(v: Vapid, sub: { endpoint: string; p256dh: string; auth: string }, payload: object, subject: string): Promise<boolean> {
  const part = (o: object) => b64u(enc.encode(JSON.stringify(o)));
  const head = part({ typ: 'JWT', alg: 'ES256' }) + '.' + part({ aud: new URL(sub.endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject });
  const key = await crypto.subtle.importKey('jwk', v.jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const jwt = head + '.' + b64u(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(head)));
  const r = await fetch(sub.endpoint, {
    method: 'POST', body: await encrypt(JSON.stringify(payload), sub.p256dh, sub.auth), signal: AbortSignal.timeout(10000),
    headers: { Authorization: `vapid t=${jwt}, k=${v.pub}`, 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: 'high' },
  });
  await r.body?.cancel();
  return r.status !== 404 && r.status !== 410;
}
