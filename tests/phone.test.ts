import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import type { CDPSession, Page } from 'playwright-core';
import { PHONE, go, setup, titles, until } from './browser.ts';

let B: Awaited<ReturnType<typeof setup>>, m: Page, d: Page, t: CDPSession;
before(async () => { B = await setup(8796); m = await B.open(PHONE); await B.signup(m, 'anna'); d = await B.open(); await B.signin(d, 'anna'); t = await m.context().newCDPSession(m); await go(m, 'myday'); });
after(() => B?.stop());
const add = async (s: string) => { await m.locator('#addtask').fill(s); await m.keyboard.press('Enter'); };
const row = (s: string) => m.locator('.main .task', { hasText: s });
const touch = async (type: string, x?: number, y?: number) => { await t.send('Input.dispatchTouchEvent', { type: type as any, touchPoints: x == null ? [] : [{ x, y: y! }] }); };
const slide = async (s: string, dx: number) => { const b = (await row(s).boundingBox())!, x = b.x + b.width / 2, y = b.y + b.height / 2; await touch('touchStart', x, y); for (let i = 1; i <= 8; i++) await touch('touchMove', x + dx * i / 8, y); await touch('touchEnd'); };
const hold = async (s: string) => { const b = (await row(s).boundingBox())!; await touch('touchStart', b.x + 150, b.y + 20); await m.waitForTimeout(520); return [b.x + 150, b.y + 20] as const; };

test('offline: the app opens, edits are kept, and everything syncs on return', async () => {
  await add('before'); await m.evaluate(async () => { await navigator.serviceWorker.ready; }); await add('last second'); await m.reload(); await row('last second').waitFor(); await row('before').waitFor(); await until(() => m.evaluate(() => !!navigator.serviceWorker.controller), 'service worker');
  await m.context().setOffline(true); await m.reload(); await row('before').waitFor();
  await add('made offline'); await row('before').getByRole('checkbox').tap(); await m.reload(); await row('made offline').waitFor(); await go(m, ''); await m.getByText(/Offline, \d changes saved/).waitFor();
  await d.locator('#addtask').fill('from the computer'); await d.keyboard.press('Enter'); await d.getByText('Up to date').waitFor();
  await m.context().setOffline(false); await m.getByText('Up to date').waitFor({ timeout: 10000 });
  await until(async () => (await titles(d)).includes('made offline') && !(await titles(d)).includes('before'), 'computer got the offline edits'); await go(m, 'myday'); await row('from the computer').waitFor();
});
test('swipe right takes it out of My Day, swipe left asks to delete', async () => {
  await add('swipe me'); await slide('swipe me', 150); await until(async () => await row('swipe me').count() === 0, 'swiped out'); await go(m, 'all'); await row('swipe me').waitFor();
  await slide('swipe me', -40); await m.waitForTimeout(260); assert.equal(await m.getByRole('dialog').count(), 0);
  await slide('swipe me', -150); await m.getByRole('dialog').getByRole('button', { name: 'Delete' }).tap(); await until(async () => await row('swipe me').count() === 0, 'deleted');
});
test('hold selects, hold and move reorders', async () => {
  await go(m, 'myday'); await add('aaa'); await add('bbb'); await until(async () => (await titles(m))[0] === 'bbb', 'order');
  await hold('aaa'); await touch('touchEnd'); await m.getByText('1 selected').waitFor(); await row('bbb').tap(); await m.getByText('2 selected').waitFor(); await m.getByLabel('Clear selection').tap();
  const [x, y] = await hold('aaa'), b = (await row('bbb').boundingBox())!; for (let i = 1; i <= 6; i++) await touch('touchMove', x, y + (b.y + 4 - y) * i / 6); await touch('touchEnd'); await until(async () => (await titles(m))[0] === 'aaa', 'dragged to the top');
});
test('the task opens as a page and Back closes it', async () => {
  await row('aaa').tap(); await m.locator('.details').waitFor(); await m.goBack(); await row('aaa').waitFor(); assert.equal(await m.locator('.details').count(), 0);
  await go(m, ''); await m.locator('.side').waitFor(); assert.equal(await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
});
test('no sideways scrolling anywhere on a small phone', async () => {
  await m.setViewportSize({ width: 340, height: 640 }); for (const v of ['myday', 'planned', 'calendar', 'completed', 'search', 'settings', 'settings?s=data', 'settings?s=agents', 'settings?s=notifications', 'settings?s=account']) { await go(m, v); await m.waitForTimeout(60); const w = await m.evaluate(() => [...document.querySelectorAll('.main, .scroll')].filter(e => !e.matches('.board') && e.scrollWidth > e.clientWidth + 1).map(e => e.className)); assert.deepEqual(w, [], v); }
});
test('installed on a phone it opens on the lists; reminders and reloads keep their page', async () => {
  const c = await m.context().newPage(); await c.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
  await c.goto(B.S.url + '/#/myday'); await c.locator('.side').waitFor(); assert.equal(await c.locator('.vhead').count(), 0);
  await c.locator('.srow', { hasText: 'My Day' }).tap(); await c.locator('.vhead h1', { hasText: 'My Day' }).waitFor(); await c.reload(); await c.locator('.vhead h1', { hasText: 'My Day' }).waitFor();
  await c.goto('about:blank'); await c.goto(B.S.url + '/#/myday?from=reminder'); await c.locator('.vhead h1', { hasText: 'My Day' }).waitFor(); await c.close();
});
test('on a phone, a link in a title opens and a list is renamed in place', async () => {
  await m.setViewportSize({ width: 390, height: 800 }); await go(m, 'myday'); await add('see https://example.com/phone'); await m.context().route('https://example.com/**', x => x.fulfill({ body: 'opened' }));
  const [tab] = await Promise.all([m.context().waitForEvent('page'), row('see').locator('a').tap()]); await tab.close(); assert.equal(await m.locator('.details').count(), 0);
  await row('see').tap({ position: { x: 52, y: 14 } }); await m.getByLabel('Edit task title').tap(); assert.equal(await m.evaluate(() => document.activeElement?.tagName), 'TEXTAREA'); await m.locator('.dtitle textarea').fill('https://example.com/' + 'long/'.repeat(30)); await m.keyboard.press('Enter'); await m.locator('.dtitle a').waitFor();
  if (process.env.SHOTS) await m.screenshot({ path: process.env.SHOTS + '/72-phone.png' }); assert.ok(await m.evaluate(() => document.querySelector('.dpane')!.scrollWidth <= innerWidth));
  await go(m, ''); await m.locator('.srow', { hasText: 'Tasks' }).tap(); await m.locator('.hname').tap(); assert.equal(await m.evaluate(() => document.activeElement?.tagName), 'TEXTAREA'); await m.locator('h1 textarea').fill('Inbox'); await m.keyboard.press('Enter'); await m.getByRole('button', { name: 'Inbox' }).waitFor();
});
test('no errors in the page', () => assert.deepEqual(B.errors, []));
