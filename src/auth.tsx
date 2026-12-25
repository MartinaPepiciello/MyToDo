import { useEffect, useState } from 'preact/hooks';
import { S, api, deriveKey, load, local, sync, type Me } from './store.ts';
import { narrow, oops, toast } from './ui.tsx';
import { copyText } from './share.tsx';
import { nav } from './route.ts';

export function RecoveryCode({ code, done }: { code: string; done: () => void }) {
  return <div class="center"><h2>Keep this recovery code</h2><p class="soft">If you ever forget your password, this code is the only way back in. Save it somewhere safe, outside this app.</p><p class="code">{code}</p><div class="row end"><button class="btn" onClick={() => void copyText(code, 'Code')}>Copy</button><button class="btn primary" onClick={done}>I saved it</button></div></div>;
}
type Mode = 'login' | 'signup' | 'recover';
export function AuthForm({ invite, setup, name0, onIn }: { invite?: string; setup?: string; name0?: string; onIn: (me: Me, joined?: string | null) => void }) {
  const [mode, setMode] = useState<Mode>(invite || setup ? 'signup' : 'login'), [f, setF] = useState({ name: name0 || '', display: '', pw: '', pw2: '', code: '' }), [busy, setBusy] = useState(false), [err, setErr] = useState(''), [rec, setRec] = useState<{ code: string; me: Me; list?: string | null } | null>(null);
  if (rec) return <RecoveryCode code={rec.code} done={() => onIn(rec.me, rec.list)} />;
  const inp = (k: keyof typeof f, label: string, o: any = {}) => <label class="lab">{label}<input class="field" value={f[k]} onInput={e => setF({ ...f, [k]: e.currentTarget.value })} required {...o} /></label>, fresh = mode !== 'login';
  const go = async (e: Event) => {
    e.preventDefault(); setErr('');
    if (fresh && f.pw.length < 8) return setErr('Use at least 8 characters for the password.'); if (fresh && f.pw !== f.pw2) return setErr('The two passwords are different.');
    setBusy(true);
    try {
      const name = f.name.trim().toLowerCase(), r = await api(mode, { name, display: f.display.trim() || f.name.trim(), key: await deriveKey(name, f.pw), code: f.code, invite, setup, tz: Intl.DateTimeFormat().resolvedOptions().timeZone });
      if (r.recovery) setRec({ code: r.recovery, me: r.me, list: r.list }); else onIn(r.me);
    } catch (x) { setErr(x instanceof TypeError ? 'Cannot reach the server. Check your connection.' : (x as Error).message); } finally { setBusy(false); }
  };
  const swap = (m: Mode, l: string) => <button type="button" class="linkb" onClick={() => { setErr(''); setMode(m); }}>{l}</button>;
  return <form onSubmit={go} class="auth"><h2>{mode === 'login' ? 'Sign in' : mode === 'recover' ? 'Reset your password' : 'Create your account'}</h2>{mode === 'signup' && <p class="soft">Your lists are private. Nobody else sees them unless you share one.</p>}
    {inp('name', 'Username', { autocomplete: 'username', autocapitalize: 'none', spellcheck: false, pattern: '[^\\s:]{2,60}', title: 'At least 2 characters, no spaces', autofocus: true })}{mode === 'signup' && inp('display', 'Your name', { required: false, autocomplete: 'name', placeholder: 'Shown to people you share lists with' })}{mode === 'recover' && inp('code', 'Recovery code', { autocomplete: 'off' })}
    {inp('pw', mode === 'recover' ? 'New password' : 'Password', { type: 'password', autocomplete: fresh ? 'new-password' : 'current-password' })}{fresh && inp('pw2', 'Repeat password', { type: 'password', autocomplete: 'new-password' })}
    {err && <p class="err" role="alert">{err}</p>}<button class="btn primary wide" disabled={busy}>{busy ? 'One moment…' : mode === 'login' ? 'Sign in' : mode === 'recover' ? 'Reset password' : 'Create account'}</button>
    <p class="alt">{mode === 'login' ? <>{swap('recover', 'Forgot password?')}{(invite || setup) && swap('signup', 'Create an account')}</> : swap('login', 'I already have an account')}</p></form>;
}
const Frame = ({ children }: { children: any }) => <div class="gate"><div class="gatebox"><div class="brand"><img src="/icon.svg" width="56" height="56" alt="" /><b>My ToDo</b></div>{children}</div></div>;
export function Gate({ invite, setup }: { invite?: string; setup?: string }) {
  const [st, setSt] = useState<'load' | 'off' | { bad?: boolean }>('load');
  const check = async () => { setSt('load'); try { const h = await api('hello'); if (h.me) return void load(h.me); const i = invite ? await api('invite/' + invite) : null; setSt({ bad: i && !i.ok }); } catch { setSt('off'); } };
  useEffect(() => { void check(); }, [invite]);
  return <Frame>{st === 'load' ? <p class="soft">Loading…</p> : st === 'off' ? <><p>You are offline. Connect once to sign in; after that the app works without a connection.</p><button class="btn primary" onClick={() => void check()}>Try again</button></> : <>{st.bad ? <p class="err">This invitation link no longer works. Ask for a new one.</p> : invite && <p class="soft">You are invited to My ToDo. Create an account, or sign in if you have one.</p>}<AuthForm key={String(!!invite && !st.bad)} invite={st.bad ? undefined : invite} setup={setup} onIn={(me, joined) => { if (joined !== undefined) nav(joined ? 'list/' + joined : narrow() ? '' : 'myday', true); void load(me); }} /></>}</Frame>;
}
/** This device was signed out from elsewhere: its tasks stay hidden until the same person signs in again. */
export const Locked = () => <Frame><p class="soft">You were signed out. Sign in to see your tasks. Changes made here that had not synced yet are kept.</p><AuthForm name0={S.me!.user} onIn={m => { local.set('locked', false); void load(m); }} /></Frame>;
/** Opening an invitation link while signed in. */
export function Join({ token }: { token: string }) {
  const [msg, setMsg] = useState('Joining…');
  useEffect(() => { (async () => { try { const r = await api('join', { token }); await sync(); if (r.list) { toast(`You joined “${r.name}”`); nav('list/' + r.list, true); } else nav('myday', true); } catch (e) { setMsg(e instanceof TypeError ? 'Joining needs an internet connection.' : (e as Error).message); } })(); }, [token]);
  return <Frame><p>{msg}</p><button class="btn" onClick={() => nav('myday', true)}>Go to My Day</button></Frame>;
}
/** Consent page shown when an AI agent asks to connect. */
export function Connect({ q }: { q: URLSearchParams }) {
  const [c, setC] = useState<{ name: string; host: string } | null>(null), [err, setErr] = useState(''), [access, setAccess] = useState<'read' | 'write'>('read'), [some, setSome] = useState(false), [lists, setLists] = useState<string[]>([]), [busy, setBusy] = useState(false);
  useEffect(() => { api('/oauth/client?' + q).then(setC, e => setErr(e.message)); }, []);
  const send = async (allow: boolean) => { setBusy(true); try { const r = await api('/oauth/approve', { ...Object.fromEntries(q), allow, access, lists: some ? lists : null }); location.href = r.redirect; } catch (e) { setBusy(false); oops(e); } };
  const all = [...S.items.values()].filter(e => e.type === 'list' && !e.del).sort((a, b) => a.name.localeCompare(b.name));
  if (err) return <Frame><p class="err">{err}</p><button class="btn" onClick={() => nav('myday', true)}>Go to My Day</button></Frame>; if (!c) return <Frame><p class="soft">Loading…</p></Frame>;
  return <Frame><h2>Let “{c.name}” use your tasks?</h2><p class="soft">You will be sent back to <b>{c.host}</b>. Only continue if you started this yourself.</p>
    <div class="opts" role="radiogroup" aria-label="Access"><label><input type="radio" name="a" checked={access === 'read'} onChange={() => setAccess('read')} /><span><b>Read only</b><small>See your lists and tasks</small></span></label><label><input type="radio" name="a" checked={access === 'write'} onChange={() => setAccess('write')} /><span><b>Read and write</b><small>Also add, change, complete and delete. Every change is logged and can be undone.</small></span></label></div>
    <div class="opts"><label><input type="checkbox" checked={some} onChange={e => setSome(e.currentTarget.checked)} /><span><b>Only certain lists</b></span></label>{some && <div class="pickl">{all.map(l => <label key={l.id}><input type="checkbox" checked={lists.includes(l.id)} onChange={e => setLists(e.currentTarget.checked ? [...lists, l.id] : lists.filter(x => x !== l.id))} />{l.emoji} {l.name}</label>)}</div>}</div>
    <div class="row end"><button class="btn" disabled={busy} onClick={() => void send(false)}>Cancel</button><button class="btn primary" disabled={busy || (some && !lists.length)} onClick={() => void send(true)}>Allow</button></div></Frame>;
}
