import test from 'node:test';
import assert from 'node:assert/strict';
import * as D from '../shared/dates.ts';
import * as M from '../shared/model.ts';
import { memDb, parseCsv, planImport, toCsv, TEMPLATE } from '../shared/csv.ts';

const c: M.Ctx = { uid: 'u', now: Date.parse('2026-12-23T10:00:00Z'), today: '2026-12-23' };
const T = (id: string, f: any = {}): M.Task => ({ id, type: 'task', title: id, list: 'l', order: 1, ...f });
const apply = (ents: M.Ent[], ops: M.Op[]) => { const m = new Map(ents.map(e => [e.id, e])); for (const o of ops) m.set(o.id, { ...(m.get(o.id) || { id: o.id, type: o.type }), ...o.f } as M.Ent); return [...m.values()]; };

test('dates', () => {
  assert.equal(D.addMonths('2027-01-31', 1), '2027-02-28');
  assert.equal(D.addMonths('2027-02-28', 1, 31), '2027-03-31');
  assert.equal(D.addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(D.nextDow('2026-12-21', 1), '2026-12-28');
  assert.equal(D.startOfWeek('2026-12-27', 1), '2026-12-21');
  assert.equal(D.isDay('2026-02-30'), false);
  for (const w of ['2027-03-27T09:00', '2027-03-28T09:00', '2027-07-01T00:30', '2026-10-25T09:00']) assert.equal(D.wallAt(D.wallToMs(w, 'Europe/Rome'), 'Europe/Rome'), w);
  assert.equal(D.wallToMs('2027-07-01T09:00', 'Europe/Rome'), Date.parse('2027-07-01T07:00:00Z'));
});
test('repeats', () => {
  const nx = (r: M.Repeat, d: string, nb?: string) => M.nextOccurrence(r, d, nb)?.due;
  assert.equal(nx({ n: 1, unit: 'week', days: [1, 2, 3, 4, 5] }, '2026-12-25'), '2026-12-28');
  assert.equal(nx({ n: 2, unit: 'week', days: [1, 5] }, '2026-12-21'), '2026-12-25');
  assert.equal(nx({ n: 2, unit: 'week', days: [1, 5] }, '2026-12-25'), '2027-01-04');
  assert.equal(nx({ n: 1, unit: 'month', dom: 31 }, '2027-02-28'), '2027-03-31');
  assert.equal(nx({ n: 1, unit: 'year', dom: 29 }, '2028-02-29'), '2029-02-28');
  assert.equal(nx({ n: 1, unit: 'day' }, '2026-12-10', '2026-12-23'), '2026-12-23');
  assert.equal(nx({ n: 1, unit: 'day', until: '2026-12-23' }, '2026-12-23'), undefined);
  assert.equal(nx({ n: 1, unit: 'day', count: 1 }, '2026-12-23'), undefined);
  assert.equal(M.nextOccurrence({ n: 1, unit: 'day', count: 3 }, '2026-12-23')!.repeat.count, 2);
});
test('repeat text round-trips', () => {
  for (const s of ['every day', 'every weekday', 'every 2 weeks on Mon, Fri until 2027-03-01', 'every 3 months for 4 times', 'every year after completion']) assert.equal(M.repeatText(M.parseRepeat(s)!), s);
  assert.equal(M.parseRepeat('nonsense'), null);
  assert.equal(M.repeatText(M.parseRepeat('weekly')!), 'every week');
});
test('completing a repeating task schedules the next one once, and undo restores it', () => {
  const e = [T('a', { due: '2026-12-21', repeat: { n: 1, unit: 'week', days: [1] }, reminders: [{ id: 'r', at: '2026-12-21T08:00' }], 'md:u': '2026-12-23', files: [] }), T('s', { parent: 'a', done: true, due: '2026-12-20' })];
  const ops = M.complete(memDb(e), 'a', c), again = M.complete(memDb(e), 'a', { ...c, now: c.now + 5 });
  assert.deepEqual(ops.map(o => o.id), again.map(o => o.id));
  const db = memDb(apply(e, ops)), n = db.get('a~20261228') as M.Task;
  assert.equal(n.due, '2026-12-28'); assert.equal(n.reminders![0].at, '2026-12-28T08:00'); assert.equal(n['md:u'], undefined);
  assert.equal(db.kids(n.id)[0].done, false); assert.equal(db.kids(n.id)[0].due, '2026-12-27');
  const back = memDb(apply([...apply(e, ops)], M.uncomplete(db, 'a')));
  assert.equal(back.get('a')!.done, false); assert.ok(back.get('a')!.repeat); assert.equal(back.get('a~20261228')!.del, true);
  const inv = memDb(apply(apply(e, ops), M.inverse(id => memDb(e).get(id), ops)));
  assert.equal(inv.get('a')!.done, null); assert.equal(inv.get('a~20261228')!.del, true);
});
test('repeat after completion counts from today; skip and detach keep the series', () => {
  const e = [T('a', { due: '2026-12-01', repeat: { n: 2, unit: 'week', days: [3], after: true } })];
  assert.equal(M.complete(memDb(e), 'a', c)[1].f.due, '2027-01-06');
  const d = [T('b', { due: '2026-12-10', repeat: { n: 1, unit: 'day' } })];
  assert.equal(M.skip(memDb(d), 'b', c, 'current')[0].f.due, '2026-12-23');
  assert.equal(M.skip(memDb(d), 'b', c, 'next')[0].f.due, '2026-12-11');
  const det = M.detach(memDb(d), 'b', c);
  assert.equal(det[0].f.repeat, null); assert.equal(det[1].f.due, '2026-12-11');
});
test('nesting limits, progress, blocking', () => {
  const e = [T('a'), T('b', { parent: 'a' }), T('c', { parent: 'b', done: true }), T('c2', { parent: 'b' }), T('d', { parent: 'c' }), T('e', { parent: 'd' }), T('z'), T('y', { blockedBy: ['z'] })];
  const db = memDb(e);
  assert.equal(M.canNest(db, 'a', 'c'), false); assert.equal(M.canNest(db, 'z', 'd'), true); assert.equal(M.canNest(db, 'z', 'e'), false); assert.equal(M.canNest(db, 'a', 'z'), false);
  assert.equal(M.progressOf(db, db.get('a') as M.Task), 50); assert.equal(M.isBlocked(db, db.get('y') as M.Task), true);
});
test('My Day rolls over from Tomorrow', () => {
  const t = T('a', { 'md:u': '2026-12-24' });
  assert.equal(M.inSmart(t, 'tomorrow', c), true); assert.equal(M.inSmart(t, 'myday', { ...c, today: '2026-12-24' }), true); assert.equal(M.inSmart(t, 'myday', { ...c, today: '2026-12-25' }), false);
  assert.equal(M.inSmart(T('b', { due: c.today, 'md:u': '-' + c.today }), 'myday', c), false);
});
test('CSV import and export round-trip', () => {
  const base: M.Ent[] = [{ id: 'inbox:u', type: 'list', name: 'Tasks' }];
  const p = planImport(TEMPLATE, memDb(base), c);
  assert.deepEqual([p.tasks, p.steps, p.newLists, p.problems], [2, 2, ['Groceries', 'Trip'], []]);
  const all = apply(base, p.ops).map(e => ({ owner: 'u', ...e })), csv = toCsv(memDb(all));
  const q = planImport(csv, memDb(base), c);
  assert.deepEqual([q.tasks, q.steps, q.problems], [2, 2, []]);
  assert.equal(toCsv(memDb(apply(base, q.ops))), csv);
  assert.equal(planImport(csv, memDb(all), c).skipped, 4);
  assert.deepEqual(parseCsv('a;b\n"x;""1""\ny";2'), [['a', 'b'], ['x;"1"\ny', '2']]);
  assert.equal((q.ops.find(o => o.f.title === 'Pick seats')!.f.due), '2027-01-30');
  const n = planImport('id,parent,title,due\nc,b,C,\nb,a,B,\na,,A,13/01/2027\nx,x,X,\n,zz,Y,\n,,,', memDb(base), c), by = (s: string) => n.ops.find(o => o.f.title === s)!;
  assert.equal(by('C').f.parent, by('B').id); assert.equal(by('B').f.parent, by('A').id); assert.equal(by('X').f.parent, undefined);
  assert.deepEqual([n.tasks, n.steps, n.problems.length], [3, 2, 3]);
  assert.ok(toCsv(memDb([...base, T('=1+1', { list: 'inbox:u' })])).includes("'=1+1"));
});
