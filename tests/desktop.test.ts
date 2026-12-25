import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { go, setup, titles, until } from './browser.ts';

let B: Awaited<ReturnType<typeof setup>>, p: Page, q: Page;
before(async () => { B = await setup(8795); p = await B.open(); await B.signup(p, 'anna'); q = await B.open(); await B.signin(q, 'anna'); await q.waitForSelector('.vhead'); });
after(() => B?.stop());
const add = async (t: string) => { await p.locator('#addtask').fill(t); await p.keyboard.press('Enter'); };
const row = (t: string, on = p) => on.locator('.main .task', { hasText: t });
const drag = async (from: any, to: any, y = 0.5) => { const a = await from.boundingBox(), b = await to.boundingBox(); await p.mouse.move(a.x + 120, a.y + a.height / 2); await p.mouse.down(); await p.mouse.move(a.x + 130, a.y + a.height / 2 + 9, { steps: 3 }); await p.mouse.move(b.x + 90, b.y + b.height * y, { steps: 8 }); await p.mouse.up(); };
const newList = async (n: string) => { await p.getByRole('button', { name: 'New list' }).click(); await p.getByLabel('List name').fill(n); await p.getByRole('button', { name: 'Create' }).click(); await p.locator('.vhead h1', { hasText: n }).waitFor(); };

test('add several tasks in a row; another device shows them live', async () => {
  await newList('Alpha'); for (const t of ['one', 'two', 'three']) await add(t);
  assert.deepEqual(await titles(p), ['three', 'two', 'one']);
  await q.locator('.srow', { hasText: 'Alpha' }).click(); await until(async () => (await titles(q)).length === 3, 'live update');
});
test('drag to reorder, onto My Day and onto another list', async () => {
  await drag(row('one'), row('three'), 0.1); assert.deepEqual(await titles(p), ['one', 'three', 'two']);
  await until(async () => (await titles(q)).join() === 'one,three,two', 'order on the other device');
  await drag(row('two'), p.locator('.srow', { hasText: 'My Day' })); await row('two').getByText('My Day').waitFor();
  await drag(row('two'), p.locator('.srow', { hasText: 'Tasks' })); assert.deepEqual(await titles(p), ['one', 'three']);
  await p.keyboard.press('Control+z'); assert.equal((await titles(p)).length, 3);
});
test('complete, undo, star to top, completed section', async () => {
  await row('three').getByRole('checkbox').click(); await p.locator('.gh', { hasText: 'Completed' }).click(); await p.locator('.task.done', { hasText: 'three' }).waitFor();
  await p.getByRole('button', { name: 'Undo' }).click(); assert.equal(await p.locator('.task.done').count(), 0);
  await row('two').getByRole('button', { name: 'Mark as important' }).click(); assert.equal((await titles(p))[0], 'two');
});
test('details: due date, repeat, reminder, note link, nested steps, promote', async () => {
  await row('one').click(); const d = p.locator('.details');
  await d.getByText('Add due date').click(); await p.locator('.chip', { hasText: 'Today' }).click(); await d.getByRole('button', { name: 'Repeat', exact: true }).click(); await p.getByText('Daily').click(); await d.getByText('Repeats every day').waitFor();
  await d.getByText('Remind me').click(); await p.getByText('1 day before').click(); await d.getByText(/1 day before/).waitFor();
  await d.getByLabel('Note').fill('see https://example.com/x, ok'); await d.getByLabel('Task title').click(); assert.equal(await d.locator('.read a').getAttribute('href'), 'https://example.com/x');
  await p.locator('#addstep').fill('s1'); await p.keyboard.press('Enter'); await p.locator('#addstep').fill('s2'); await p.keyboard.press('Enter');
  await d.getByLabel('More for step: s1').click(); await p.getByText('Add a step inside').click(); await p.keyboard.type('deep'); await p.keyboard.press('Enter'); await p.keyboard.press('Escape'); await until(async () => await d.locator('.step:not(.add)').count() === 3, 'nested step');
  await row('one').getByText('0 of 2').waitFor();
  await d.getByLabel('More for step: s2').click(); await p.getByText('Turn into a task').click(); await row('s2').waitFor();
  await row('one').getByRole('checkbox').click(); await p.getByText(/Next: Tomorrow/).waitFor(); await row('one').first().getByText('Tomorrow', { exact: true }).waitFor();
  await p.keyboard.press('Escape');
});
test('select a range, bulk delete with confirmation, restore with Ctrl Z', async () => {
  const n = await p.locator('.main .task:not(.done)').count(); await p.locator('.main .task:not(.done)').first().click({ modifiers: ['Control'] }); await p.locator('.main .task:not(.done)').nth(n - 1).click({ modifiers: ['Shift'] });
  await p.getByText(`${n} selected`).waitFor(); await p.keyboard.press('Delete'); await p.getByRole('dialog').getByRole('button', { name: 'Delete' }).click(); await until(async () => await p.locator('.main .task:not(.done)').count() === 0, 'deleted');
  await p.keyboard.press('Control+z'); await until(async () => await p.locator('.main .task:not(.done)').count() === n, 'restored');
});
test('keyboard only: add, move, star, due, complete', async () => {
  await newList('Keys'); await p.keyboard.press('n').catch(() => {}); await p.locator('.vhead h1').click({ position: { x: 300, y: 5 }, force: true }); await p.keyboard.press('Escape'); await p.keyboard.press('n'); await p.keyboard.type('kk'); await p.keyboard.press('Enter'); await p.keyboard.type('jj'); await p.keyboard.press('Enter'); await p.keyboard.press('Escape');
  await p.keyboard.press('ArrowDown'); await p.keyboard.press('ArrowDown'); await p.keyboard.press('t'); await row('kk').getByText('Today').waitFor(); await p.keyboard.press('Alt+ArrowUp'); assert.deepEqual(await titles(p), ['kk', 'jj']);
  await p.waitForTimeout(50); await p.keyboard.press('Space'); await until(async () => (await titles(p)).join() === 'jj', 'completed by keyboard');
  await p.keyboard.press('?'); await p.getByText('Show or hide the sidebar').waitFor(); await p.keyboard.press('Escape');
});
test('sections, board, filter saved as smart list, search, list deletion', async () => {
  await p.locator('.srow', { hasText: 'Alpha' }).click(); await p.getByLabel('List options').click(); await p.getByText('Add a section').click(); await p.getByLabel('Section name').fill('Soon'); await p.getByRole('button', { name: 'Add', exact: true }).click();
  await drag(row('three'), p.locator('.ghrow', { hasText: 'Soon' })); await until(async () => await p.locator('.tgroup', { hasText: 'Soon' }).locator('.task').count() === 1, 'moved into section');
  await p.getByLabel('Filter').click(); await p.locator('.filters .chip', { hasText: 'Important' }).click(); await p.getByText(/hidden by filters/).waitFor(); await p.getByText('Save as smart list').click(); await p.getByLabel('e.g. Urgent this week').fill('Starred A'); await p.getByRole('button', { name: 'Save', exact: true }).click(); await p.locator('.vhead h1', { hasText: 'Starred A' }).waitFor(); assert.deepEqual(await titles(p), ['two']);
  await go(p, 'all'); await p.locator('.main .task').first().click(); await p.keyboard.press('/'); await p.keyboard.type('deep'); assert.equal(await p.locator('.searchbox input').inputValue(), 'deep'); await p.locator('.tgroup', { hasText: 'Steps' }).getByText('deep').first().waitFor();
  await go(p, 'myday'); await p.locator('.srow', { hasText: 'Keys' }).click({ button: 'right' }); await p.getByRole('menuitem', { name: 'Delete list' }).click(); await p.getByRole('dialog').getByRole('button', { name: 'Delete' }).click(); await until(async () => await q.locator('.srow', { hasText: 'Keys' }).count() === 0, 'list gone on the other device');
});
test('links in titles and steps open; the text around them edits', async () => {
  await newList('Links'); await add('read https://example.com/a?b=1, then www.example.org'); const r = row('read'), links = r.locator('.ttitle a');
  assert.deepEqual(await links.evaluateAll(a => a.map(x => [x.textContent, (x as HTMLAnchorElement).href])), [['https://example.com/a?b=1', 'https://example.com/a?b=1'], ['www.example.org', 'https://www.example.org/']]);
  await p.context().route('https://example.com/**', x => x.fulfill({ body: 'opened' }));
  const [tab] = await Promise.all([p.context().waitForEvent('page'), links.first().click()]); assert.match(tab.url(), /example\.com\/a/); await tab.close(); assert.equal(await p.locator('.details').count(), 0, 'a link does not open the task');
  await r.locator('.ttitle').click({ position: { x: 5, y: 8 } }); const d = p.locator('.details'); assert.equal(await d.locator('.dtitle a').count(), 2);
  await p.locator('#addstep').fill('step https://example.com/s'); await p.keyboard.press('Enter'); const [tab2] = await Promise.all([p.context().waitForEvent('page'), d.locator('.step a').click()]); await tab2.close();
  await d.locator('.dtitle .read').click({ position: { x: 8, y: 14 } }); assert.equal(await p.evaluate(() => document.activeElement?.tagName), 'TEXTAREA'); await p.keyboard.press('End'); await p.keyboard.type(' now'); await p.keyboard.press('Enter');
  await d.locator('.dtitle a').first().waitFor(); assert.match((await titles(p))[0], /example\.org now$/); if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + '/70-links.png' }); await p.keyboard.press('Escape');
});
test('a list is renamed in its own title', async () => {
  const h = p.locator('.vhead h1'), dialogs = () => p.getByRole('dialog').count(); await p.getByRole('button', { name: 'Links', exact: true }).click(); assert.equal(await dialogs(), 0);
  await h.locator('textarea').fill('Reading'); if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + '/71-rename.png' }); await p.keyboard.press('Enter'); await h.getByRole('button', { name: 'Reading' }).waitFor(); await q.locator('.srow', { hasText: 'Reading' }).waitFor();
  await h.getByRole('button', { name: 'Reading' }).click(); await h.locator('textarea').fill('Oops'); await p.keyboard.press('Escape'); await h.getByRole('button', { name: 'Reading' }).waitFor();
  await p.getByLabel('List options').click(); await p.getByRole('menuitem', { name: 'Rename list' }).click(); await p.waitForTimeout(150); await h.locator('textarea').fill('Later'); await p.locator('#addtask').click(); await h.getByRole('button', { name: 'Later' }).waitFor(); assert.equal(await dialogs(), 0);
  await p.locator('.srow', { hasText: 'Alpha' }).click({ button: 'right' }); await p.getByRole('menuitem', { name: 'Rename list' }).click(); await p.getByRole('dialog').getByLabel('List name').waitFor(); await p.keyboard.press('Escape');
});
test('no errors in the page', () => assert.deepEqual(B.errors, []));
