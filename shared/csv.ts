// One CSV layout for both export and import. See README for the column reference.
import { isDay, isTime } from './dates.ts';
import { COLORS, LIST_THEMES, MAX_DEPTH, PRIORITIES, inboxId, newId, normalizeRepeat, parseRepeat, repeatText, firstDue, type Ctx, type Db, type Ent, type Op, type Reminder, type Task } from './model.ts';

export const COLUMNS = ['id', 'parent', 'list', 'title', 'note', 'due', 'due_time', 'start', 'reminders', 'repeat', 'starred', 'priority', 'tags', 'color', 'section', 'completed', 'completed_on', 'created_on'] as const;
export const TEMPLATE = COLUMNS.join(',') + '\r\n' +
  '1,,Groceries,Buy oat milk,,2027-01-15,,,,every week,yes,,shopping,,,no,,\r\n' +
  '2,,Trip,Book flights,"Check the return times, too",2027-02-01,18:00,,2027-01-31 09:00,,no,high,travel; urgent,blue,Before leaving,no,,\r\n' +
  '3,2,Trip,Compare prices,,,,,,,no,,,,,yes,2027-01-10,\r\n' +
  '4,2,Trip,Pick seats,,2027-01-30,,,,,no,,,,,no,,\r\n';

export function parseCsv(text: string): string[][] {
  const s = text.replace(/^\uFEFF/, ''), head = s.slice(0, (s.indexOf('\n') + 1 || s.length + 1) - 1);
  const sep = [',', ';', '\t'].sort((a, b) => head.split(b).length - head.split(a).length)[0];
  const rows: string[][] = []; let row: string[] = [], cell = '', q = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) { if (ch === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
    else if (ch === '"' && cell === '') q = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell.replace(/\r$/, '')); rows.push(row); }
  return rows.filter(r => r.some(c => c.trim()));
}
// A leading =, +, - or @ would run as a formula in Excel, so those cells get a protective apostrophe.
const esc = (v: unknown) => { let s = String(v ?? ''); if (/^[=+\-@\t]/.test(s)) s = "'" + s; return /[",\r\n;]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s; };
const unesc = (s: string) => s.replace(/^'(?=[=+\-@\t])/, '');
const day = (ms?: number | null) => { if (!ms) return ''; const d = new Date(ms); return new Date(ms - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };

export function toCsv(db: Db): string {
  const out: string[] = [COLUMNS.join(',')];
  let n = 0;
  const row = (l: Ent, t: Task, parent: number | '') => {
    const id = ++n;
    out.push([id, parent, l.name, t.title, t.note, t.due, t.dueTime, t.start,
      (t.reminders || []).map(r => r.at ? r.at.replace('T', ' ') : `${r.before} min before`).join('; '),
      t.repeat ? repeatText(t.repeat) : '', t.star ? 'yes' : 'no', t.priority ? PRIORITIES[t.priority] : '',
      (t.tags || []).map(x => db.get(x)?.name).filter(Boolean).join('; '), t.color, t.section ? db.get(t.section)?.name : '',
      t.done ? 'yes' : 'no', day(t.doneAt), day(t.created)].map(esc).join(','));
    for (const k of db.kids(t.id)) row(l, k, id);
  };
  const tasks = (db.all('task') as Task[]).filter(t => !t.parent).sort((a, b) => a.order - b.order);
  for (const l of db.all('list')) for (const t of tasks) if (t.list === l.id) row(l, t, '');
  return '\uFEFF' + out.join('\r\n') + '\r\n';
}

export interface ImportPlan { ops: Op[]; tasks: number; steps: number; newLists: string[]; skipped: number; problems: string[] }
const yes = (s: string) => /^(yes|y|true|1|x|done|completed|si|sì)$/i.test(s.trim());
const split = (s: string) => s.split(/[;|]/).map(x => x.trim()).filter(Boolean);

export function planImport(text: string, db: Db, c: Ctx): ImportPlan {
  const rows = parseCsv(text), plan: ImportPlan = { ops: [], tasks: 0, steps: 0, newLists: [], skipped: 0, problems: [] };
  const head = (rows.shift() || []).map(h => h.trim().toLowerCase().replace(/[\s-]+/g, '_'));
  if (!head.includes('title')) { plan.problems.push('The first row must name the columns, and one of them must be "title".'); return plan; }
  const unknown = head.filter(h => h && !(COLUMNS as readonly string[]).includes(h));
  if (unknown.length) plan.problems.push(`Ignored columns: ${unknown.join(', ')}`);
  const key = (s: string) => s.trim().toLowerCase();
  const lists = new Map<string, string>(db.all('list').map(l => [key(l.name), l.id]));
  const tags = new Map<string, string>(db.all('tag').filter(t => t.owner === c.uid).map(t => [key(t.name), t.id]));
  const secs = new Map<string, string>(db.all('section').map(s => [s.list + '/' + key(s.name), s.id]));
  const have = new Set((db.all('task') as Task[]).filter(t => !t.parent).map(t => `${t.list}|${key(t.title)}|${t.due || ''}|${!!t.done}`));
  let maxOrd = Math.max(0, ...db.all('list').map(l => l[`ord:${c.uid}`] ?? 0)), order = Math.max(0, ...db.all('task').map(t => t.order || 0));
  const cell = (r: string[], k: string) => unesc((r[head.indexOf(k)] ?? '').trim());
  const byId = new Map(rows.flatMap((r, i) => cell(r, 'id') ? [[cell(r, 'id'), i] as const] : []));
  // What each row became: its new id, list and depth, or null when it was skipped.
  const made = new Map<number, { id: string; list: string; up: string[] } | null>(), busy = new Set<number>();
  const add = (i: number) => {
    if (made.has(i)) return;
    made.set(i, null); busy.add(i);
    const r = rows[i], g = (k: string) => cell(r, k), where = `Row ${i + 2}`;
    let up: { id: string; list: string; up: string[] } | null = null;
    if (g('parent')) {
      const p = byId.get(g('parent'));
      if (p == null || busy.has(p)) plan.problems.push(`${where}: parent "${g('parent')}" not found, added as a task`);
      else { add(p); up = made.get(p)!; if (!up) { plan.skipped++; busy.delete(i); return; } }
    }
    build(i, r, g, where, up); busy.delete(i);
  };
  const build = (i: number, r: string[], g: (k: string) => string, where: string, up: { id: string; list: string; up: string[] } | null) => {
    const title = g('title').slice(0, 2000);
    if (!title) { plan.problems.push(`${where}: no title, skipped`); plan.skipped++; return; }
    const date = (k: string) => { const v = g(k); if (!v) return null; const d = v.slice(0, 10); if (isDay(d)) return d; plan.problems.push(`${where}: ${k} "${v}" is not a YYYY-MM-DD date, left empty`); return null; };
    const ln = g('list');
    let list = up ? up.list : ln ? lists.get(key(ln)) : inboxId(c.uid);
    if (!list) {
      list = newId(); lists.set(key(ln), list); plan.newLists.push(ln);
      plan.ops.push({ id: list, type: 'list', f: { name: ln, theme: LIST_THEMES[lists.size % LIST_THEMES.length], created: c.now, [`ord:${c.uid}`]: ++maxOrd } });
    }
    const f: Partial<Task> & { title: string; list: string } = { title, list, order: ++order };
    f.due = date('due'); f.start = date('start');
    if (g('note')) f.note = g('note');
    if (g('due_time')) { const t = g('due_time').padStart(5, '0'); if (isTime(t) && f.due) f.dueTime = t; else plan.problems.push(`${where}: due_time "${g('due_time')}" needs HH:MM and a due date, left empty`); }
    if (g('repeat')) { const p = parseRepeat(g('repeat')); if (p) { f.due ||= firstDue(p, c.today); if (!up) f.repeat = normalizeRepeat(p, f.due); } else plan.problems.push(`${where}: repeat "${g('repeat')}" not understood, left empty`); }
    const rem = split(g('reminders')).flatMap((x): Reminder[] => {
      const m = x.match(/^(\d{4}-\d\d-\d\d)[T ](\d{1,2}:\d\d)/), b = x.match(/^(\d+) min/);
      if (m && isDay(m[1]) && isTime(m[2].padStart(5, '0'))) return [{ id: newId(), at: `${m[1]}T${m[2].padStart(5, '0')}` }];
      if (b) return [{ id: newId(), before: Number(b[1]) }];
      plan.problems.push(`${where}: reminder "${x}" is not "YYYY-MM-DD HH:MM", ignored`); return [];
    });
    if (rem.length) f.reminders = rem;
    if (yes(g('starred'))) f.star = true;
    const p = (PRIORITIES as readonly string[]).indexOf(key(g('priority'))); if (p > 0) f.priority = p;
    if ((COLORS as readonly string[]).includes(key(g('color')))) f.color = key(g('color'));
    if (yes(g('completed'))) { f.done = true; const d = date('completed_on'); f.doneAt = d ? Date.parse(d + 'T12:00:00') : c.now; f.repeat = null; }
    const cr = date('created_on'); if (cr) f.created = Date.parse(cr + 'T12:00:00');
    const k = `${list}|${key(title)}|${f.due || ''}|${!!f.done}`;
    // Only tasks already in the app count as duplicates: a file may well hold "Buy milk" five times.
    if (!up && have.has(k)) { plan.skipped++; return; }
    f.tags = split(g('tags')).map(n => {
      let id = tags.get(key(n));
      if (!id) { id = newId(); tags.set(key(n), id); plan.ops.push({ id, type: 'tag', f: { name: n, color: COLORS[tags.size % COLORS.length] } }); }
      return id;
    });
    const sec = g('section');
    if (sec && !up) {
      let id = secs.get(list + '/' + key(sec));
      if (!id) { id = newId(); secs.set(list + '/' + key(sec), id); plan.ops.push({ id, type: 'section', f: { list, name: sec, order: secs.size } }); }
      f.section = id;
    }
    const t = { id: newId(), type: 'task' as const, f: { created: c.now, createdBy: c.uid, ...f } };
    const chain = up ? [...up.up, up.id].slice(0, MAX_DEPTH) : [];
    if (up) Object.assign(t.f, { parent: chain.at(-1) });
    plan.ops.push(t); up ? plan.steps++ : plan.tasks++;
    made.set(i, { id: t.id, list, up: chain });
  };
  rows.forEach((_, i) => add(i));
  return plan;
}
/** Small in-memory Db used by tests, the server and the importer. */
export function memDb(ents: Iterable<Ent>): Db {
  const m = new Map<string, Ent>(), kids = new Map<string, Task[]>(), by = new Map<string, Ent[]>();
  for (const e of ents) {
    m.set(e.id, e); if (e.del) continue;
    if (!by.has(e.type)) by.set(e.type, []); by.get(e.type)!.push(e);
    if (e.type === 'task' && e.parent) { if (!kids.has(e.parent)) kids.set(e.parent, []); kids.get(e.parent)!.push(e as Task); }
  }
  for (const k of kids.values()) k.sort((a, b) => a.order - b.order);
  return { get: id => m.get(id), kids: id => kids.get(id) || [], all: t => by.get(t) || [] };
}
