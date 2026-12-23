import { useEffect, useState } from 'preact/hooks';
import { Copy, Mail, UserMinus } from 'lucide-preact';
import { api, db, members, sync, uid, type Member } from './store.ts';
import { IconBtn, confirmBox, oops, toast } from './ui.tsx';
import { Avatar } from './tasks.tsx';
import { leaveList } from './actions.ts';

export const copyText = async (s: string, what = 'Link') => { try { await navigator.clipboard.writeText(s); toast(`${what} copied`); } catch { toast('Copying was blocked. Select the text and copy it yourself.', { bad: true }); } };
export function ShareBox({ id }: { id: string }) {
  const [info, setInfo] = useState<{ link: string | null; open: number; admin: boolean; members: Member[] } | null>(null), [err, setErr] = useState(''), l = db().get(id), own = l?.owner === uid(), n = members(id).length;
  const run = async (path: string, body: any = { list: id }) => { try { await sync(); const r = await api(path, body); if (r.members) setInfo(r); else setInfo(await api('shareinfo', { list: id })); void sync(); } catch (e) { setErr(e instanceof TypeError ? 'Sharing needs an internet connection.' : ''); oops(e); } };
  useEffect(() => { void run('shareinfo'); }, [n]);
  if (!l) return null; if (err) return <p>{err}</p>; if (!info) return <p class="soft">Loading…</p>;
  const stop = <button class="btn danger" onClick={async () => { if (await confirmBox('Stop sharing?', 'Unused links stop working and everyone else loses access.', 'Stop sharing')) await run('unshare'); }}>Stop sharing</button>;
  return <div>{info.members.map(m => <div class="set" key={m.id}><Avatar name={m.name} /><span class="grow"><span>{m.name}{m.id === uid() ? ' (you)' : ''}</span><small>{m.user}{m.role === 'owner' ? ', owner' : ''}</small></span>{own && m.id !== uid() && <IconBtn icon={UserMinus} label={`Remove ${m.name}`} onClick={async () => { if (await confirmBox(`Remove ${m.name}?`, 'They will no longer see this list.', 'Remove')) await run('kick', { list: id, uid: m.id }); }} />}</div>)}
    {own ? info.link ? <><p class="soft">For one person, for 14 days. They {info.admin ? 'create an account or sign in' : 'need an account here already'}, then can see and edit this list. Your other lists stay private.</p><input class="field" readOnly value={info.link} aria-label="Invitation link" onFocus={e => e.currentTarget.select()} /><div class="row end">{stop}<a class="btn" href={`mailto:?subject=${encodeURIComponent(`Join my list “${l.name}”`)}&body=${encodeURIComponent(`Open this link to join “${l.name}” in My ToDo:\n\n${info.link}`)}`}><Mail />Email it</a><button class="btn primary" onClick={() => void copyText(info.link!)}><Copy />Copy link</button></div></> : <><p class="soft">{info.open ? `${info.open} unused invitation link${info.open > 1 ? 's' : ''}. ` : n > 1 || info.members.length > 1 ? '' : 'Only you can see this list. '}Create a link to invite someone. Each link works once.</p><div class="row end">{(info.open > 0 || info.members.length > 1) && stop}<button class="btn primary" onClick={() => void run('share')}>Create invitation link</button></div></> : <div class="row end"><button class="btn danger" onClick={() => void leaveList(id)}>Leave list</button></div>}</div>;
}
