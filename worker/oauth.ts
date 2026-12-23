// The small slice of OAuth 2.1 that AI agents use to connect: self-registration, a consent page, PKCE and refresh.
import { HttpError, json, secret, sha, type Hub } from './hub.ts';
import { b64u } from './push.ts';

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' };
const HOUR = 36e5, ACCESS = 24 * HOUR;
const err = (error: string, description: string, status = 400) => json({ error, error_description: description }, status, CORS);

function okRedirect(u: unknown): u is string {
  try { const x = new URL(String(u)); return x.protocol === 'https:' || (x.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(x.hostname)) || /^[a-z][a-z0-9+-]*\.[a-z0-9+.-]+:$/.test(x.protocol) || ['cursor:', 'vscode:', 'claude:'].includes(x.protocol); } catch { return false; }
}
/** Exact match, except that apps on this computer may listen on any port. */
function sameRedirect(a: string, b: string) {
  if (a === b) return true;
  try { const x = new URL(a), y = new URL(b); if (!['localhost', '127.0.0.1', '[::1]'].includes(x.hostname) || x.protocol !== 'http:') return false; x.port = y.port = ''; return x.href === y.href; } catch { return false; }
}
function findClient(hub: Hub, q: any) {
  const c = hub.sql.exec('SELECT * FROM clients WHERE id = ?', String(q.client_id || '')).toArray()[0] as any;
  if (!c) throw new HttpError(400, 'This agent is not registered. Start the connection again from the agent.');
  const uri = String(q.redirect_uri || '');
  if (!okRedirect(uri) || !(JSON.parse(c.uris) as string[]).some(u => sameRedirect(u, uri))) throw new HttpError(400, 'The return address does not match what the agent registered.');
  return { id: c.id as string, name: c.name as string, uri };
}

export async function handleOauth(hub: Hub, req: Request, url: URL): Promise<Response> {
  const p = url.pathname, o = url.origin;
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (p.startsWith('/.well-known/oauth-protected-resource')) return json({ resource: `${o}/mcp`, authorization_servers: [o], scopes_supported: ['tasks'], bearer_methods_supported: ['header'], resource_name: 'My ToDo' }, 200, CORS);
  if (p.startsWith('/.well-known/oauth-authorization-server') || p.startsWith('/.well-known/openid-configuration'))
    return json({ issuer: o, authorization_endpoint: `${o}/oauth/authorize`, token_endpoint: `${o}/oauth/token`, registration_endpoint: `${o}/oauth/register`, revocation_endpoint: `${o}/oauth/revoke`, response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'], scopes_supported: ['tasks'] }, 200, CORS);
  if (p.startsWith('/.well-known/')) return new Response('Not found', { status: 404 });

  if (p === '/oauth/register' && req.method === 'POST') {
    const b: any = await req.json().catch(() => ({})), uris = (Array.isArray(b.redirect_uris) ? b.redirect_uris : []).slice(0, 10);
    if (!uris.length || !uris.every(okRedirect)) return err('invalid_redirect_uri', 'redirect_uris must be https or localhost addresses');
    if (Number(hub.sql.exec('SELECT COUNT(*) AS n FROM clients').one().n) >= 300) hub.sql.exec('DELETE FROM clients WHERE id IN (SELECT id FROM clients WHERE id NOT IN (SELECT client FROM tokens WHERE client IS NOT NULL) ORDER BY created LIMIT 100)');
    const id = secret(12), name = String(b.client_name || 'Agent').slice(0, 60);
    hub.sql.exec('INSERT INTO clients VALUES(?, ?, ?, ?)', id, name, JSON.stringify(uris), Date.now());
    return json({ client_id: id, client_id_issued_at: Math.floor(Date.now() / 1000), client_name: name, redirect_uris: uris, grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' }, 201, CORS);
  }
  if (p === '/oauth/authorize') return new Response(null, { status: 302, headers: { Location: `${o}/#/connect?${url.searchParams}` } });
  if (p === '/oauth/client') { const c = findClient(hub, Object.fromEntries(url.searchParams)); return json({ name: c.name, host: new URL(c.uri).host || c.uri.split(':')[0] }); }
  if (p === '/oauth/approve' && req.method === 'POST') {
    const s = await hub.session(req);
    if (!s || req.headers.get('Origin') !== o) throw new HttpError(401, 'Please sign in.');
    const b: any = await req.json(), c = findClient(hub, b), back = new URL(c.uri);
    if (b.state) back.searchParams.set('state', String(b.state));
    if (!b.allow) { back.searchParams.set('error', 'access_denied'); return json({ redirect: back.href }); }
    if (b.response_type !== 'code' || b.code_challenge_method !== 'S256' || !b.code_challenge) throw new HttpError(400, 'This agent uses an unsupported sign-in method (it must support PKCE).');
    const code = secret(24);
    hub.sql.exec('INSERT INTO codes VALUES(?, ?, ?)', await sha(code), JSON.stringify({ uid: s.uid, client: c.id, name: c.name, uri: c.uri, challenge: String(b.code_challenge), scope: b.access === 'write' ? 'write' : 'read', lists: Array.isArray(b.lists) ? b.lists : null }), Date.now() + 5 * 6e4);
    back.searchParams.set('code', code);
    return json({ redirect: back.href });
  }
  if ((p === '/oauth/token' || p === '/oauth/revoke') && req.method === 'POST') {
    const f = new URLSearchParams(await req.text()), g = (k: string) => f.get(k) || '';
    if (p === '/oauth/revoke') { const h = await sha(g('token')); hub.sql.exec('DELETE FROM tokens WHERE hash = ?1 OR refresh = ?1', h); return json({}, 200, CORS); }
    const access = secret(24), refresh = secret(24), hA = await sha(access), hR = await sha(refresh), now = Date.now();
    const done = () => json({ access_token: access, token_type: 'Bearer', expires_in: ACCESS / 1000, refresh_token: refresh, scope: 'tasks' }, 200, CORS);
    if (g('grant_type') === 'authorization_code') {
      const h = await sha(g('code')), proof = b64u(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(g('code_verifier'))));
      const row = hub.sql.exec('SELECT * FROM codes WHERE h = ?', h).toArray()[0] as any;
      hub.sql.exec('DELETE FROM codes WHERE h = ?', h);
      const d = row && JSON.parse(row.data);
      if (!d || row.exp < now || d.client !== g('client_id') || (g('redirect_uri') && d.uri !== g('redirect_uri')) || d.challenge !== proof) return err('invalid_grant', 'The sign-in code is wrong or has expired');
      hub.addToken(d.uid, d, hA, hR, d.client, now + ACCESS);
      return done();
    }
    if (g('grant_type') === 'refresh_token') {
      const t = hub.sql.exec('SELECT id, client FROM tokens WHERE refresh = ?', await sha(g('refresh_token'))).toArray()[0] as any;
      if (!t || (g('client_id') && t.client !== g('client_id'))) return err('invalid_grant', 'Please connect again');
      hub.sql.exec('UPDATE tokens SET hash = ?, refresh = ?, expires = ? WHERE id = ?', hA, hR, now + ACCESS, t.id);
      return done();
    }
    return err('unsupported_grant_type', 'Use authorization_code or refresh_token');
  }
  return new Response('Not found', { status: 404 });
}
