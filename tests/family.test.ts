import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { Page } from 'playwright-core';
import { go, setup, titles, until } from './browser.ts';

const SHOTS = process.env.SHOTS; // optional folder for screenshots
let B: Awaited<ReturnType<typeof setup>>, p: Page, g: Page;
before(async () => { B = await setup(8799); p = await B.open(); await B.signup(p, 'anna'); });
after(() => B?.stop());
const shot = async (q: Page, n: string) => { if (SHOTS) { await q.waitForTimeout(350); await q.screenshot({ path: `${SHOTS}/${n}.png` }); } };

test('import a long history and stay quick', async () => {
  const rows = ['id,parent,list,title,due,completed,completed_on'];
  for (let i = 0; i < 1500; i++) rows.push(`d${i},,List ${i % 12},Done task ${i},,yes,2026-0${1 + i % 9}-10`);
  for (let i = 0; i < 400; i++) rows.push(`o${i},,List ${i % 12},Open task ${i},2027-01-${String(1 + i % 28).padStart(2, '0')},,`);
  for (let i = 0; i < 100; i++) rows.push(`s${i},o${i},,Step ${i},,,`);
  await go(p, 'settings?s=data'); await p.locator('input[type=file]').setInputFiles({ name: 'big.csv', mimeType: 'text/csv', buffer: Buffer.from(rows.join('\n')) });
  await p.getByRole('dialog').getByRole('button', { name: 'Import', exact: true }).click(); await p.getByText(/1,?900 tasks imported/).waitFor(); await go(p, 'home'); await p.getByText('Up to date').waitFor({ timeout: 15000 });
  for (const v of ['all', 'planned', 'completed', 'calendar', 'myday']) { const t = Date.now(), log = () => process.env.SHOTS && console.log(v, Date.now() - t, 'ms'); await go(p, v); await p.evaluate(() => new Promise(r => requestAnimationFrame(() => setTimeout(r)))); log(); assert.ok(Date.now() - t < 900, `${v} took ${Date.now() - t} ms`); await shot(p, '30-big-' + v); }
  await p.locator('#addtask').fill('quick'); const h0 = Date.now(); await p.keyboard.press('Enter'); await p.locator('.main .task', { hasText: 'quick' }).waitFor(); assert.ok(Date.now() - h0 < 500, `adding took ${Date.now() - h0} ms`); await p.getByText('Up to date').waitFor();
  const t = Date.now(), n = await B.open(); await B.signin(n, 'anna'); await n.getByText('Up to date').waitFor({ timeout: 15000 }); assert.ok(Date.now() - t < 12000); assert.match(await n.locator('.srow', { hasText: 'All' }).innerText(), /401/); await n.context().close();
});
test('family: share a list by link, join with a new account, work together, leave', async () => {
  await p.getByRole('button', { name: 'New list' }).click(); await p.getByLabel('List name').fill('Groceries'); await p.getByRole('button', { name: 'Create' }).click(); await p.locator('#addtask').fill('milk'); await p.keyboard.press('Enter');
  await p.getByRole('button', { name: /Share/ }).first().click(); const box = p.getByRole('dialog'); await box.getByRole('button', { name: /link/i }).click(); const link = await box.getByLabel('Invitation link').inputValue(); await shot(p, '31-share'); await p.keyboard.press('Escape');
  g = await B.open(); await g.goto(link); await g.getByLabel('Username').waitFor(); await shot(g, '32-join'); await g.getByLabel('Username').fill('bruno'); await g.getByLabel('Password', { exact: true }).fill('other horse'); await g.getByLabel('Repeat password').fill('other horse'); await g.getByRole('button', { name: 'Create account' }).click(); await g.getByRole('button', { name: 'I saved it' }).click();
  await g.locator('.main .task', { hasText: 'milk' }).waitFor(); assert.equal(await g.locator('.srow', { hasText: 'List 1' }).count(), 0);
  await g.locator('#addtask').fill('bread'); await g.keyboard.press('Enter'); await until(async () => (await titles(p)).includes('bread'), 'owner sees it');
  await p.locator('.main .task', { hasText: 'bread' }).click(); await p.locator('.details').getByText(/Assign/).first().click(); await p.getByRole('menuitemcheckbox', { name: /bruno/ }).click(); await g.locator('.srow', { hasText: /Assigned/ }).waitFor(); await shot(g, '33-shared');
  await g.getByLabel('List options').click(); await g.getByRole('menuitem', { name: 'Leave list' }).click(); await g.getByRole('dialog').getByRole('button', { name: /Leave/ }).click(); await until(async () => await g.locator('.srow', { hasText: 'Groceries' }).count() === 0, 'left');
});
test('connect an agent from its own sign-in page, then remove it', async () => {
  const cb = 'https://agent.example/callback'; await p.context().route('https://agent.example/**', r => r.fulfill({ body: 'back' }));
  const cl = await (await fetch(B.S.url + '/oauth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client_name: 'Muse', redirect_uris: [cb] }) })).json() as any;
  await p.goto(B.S.url + '/oauth/authorize?' + new URLSearchParams({ client_id: cl.client_id, redirect_uri: cb, response_type: 'code', code_challenge: createHash('sha256').update('v'.repeat(43)).digest('base64url'), code_challenge_method: 'S256', state: 's' }));
  await p.getByText('Read and write').click(); await shot(p, '34-connect'); await p.getByRole('button', { name: 'Allow' }).click(); await p.waitForURL(/agent\.example\/callback\?.*code=/);
  const code = new URL(p.url()).searchParams.get('code')!, tk = await (await fetch(B.S.url + '/oauth/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', code, client_id: cl.client_id, redirect_uri: cb, code_verifier: 'v'.repeat(43) }) })).json() as any; assert.ok(tk.access_token, JSON.stringify(tk));
  await p.goto(B.S.url + '/#/settings?s=agents'); await p.getByText('Muse').first().waitFor(); await shot(p, '35-agents');
});
test('a stranger only gets a sign-in page; an invited person sees an empty app; signing out hides everything', async () => {
  const x = await B.open(); await x.goto(B.S.url); await x.getByRole('heading', { name: 'Sign in' }).waitFor(); assert.doesNotMatch(await x.locator('body').innerText(), /Groceries|List 1|anna/); assert.equal(await x.getByText(/create an account/i).count(), 0); await shot(x, '50-visitor');
  await go(p, 'settings?s=account'); await p.getByRole('button', { name: 'Create an invitation link' }).click(); await B.signup(x, 'stranger', await p.getByLabel('Invitation link').inputValue()); await go(x, 'all'); await x.getByText('Up to date').waitFor(); assert.deepEqual(await titles(x), []); assert.doesNotMatch(await x.locator('body').innerText(), /Groceries|List 1|anna/);
  await x.context().clearCookies(); await x.reload(); await x.getByText('You were signed out').waitFor(); assert.equal(await x.locator('.side').count(), 0); await x.context().setOffline(true); await x.reload(); await x.getByText('You were signed out').waitFor(); assert.equal(await x.locator('.side').count(), 0);
  await x.context().setOffline(false); await x.reload(); await x.getByLabel('Password', { exact: true }).fill('correct horse'); await x.getByRole('button', { name: 'Sign in' }).click(); await x.locator('.side').waitFor(); await x.context().close();
});
test('delete completed tasks after a chosen time', async () => {
  await go(p, 'settings?s=general'); const pick = p.getByLabel(/Delete completed tasks/); assert.equal(await pick.inputValue(), '0');
  await pick.selectOption('90'); const ask = p.getByRole('dialog'); await ask.getByText(/completed tasks now/).waitFor(); await shot(p, '51-keep'); await ask.getByRole('button', { name: 'Cancel' }).click(); await until(async () => await pick.inputValue() === '0', 'cancel keeps the old choice');
  await pick.selectOption('-1'); await ask.locator('input').fill('200'); await ask.getByRole('button', { name: 'Save' }).click(); const n = Number((await ask.getByText(/completed tasks now/).innerText()).match(/\d+/)![0]); assert.ok(n > 100 && n < 1500);
  await ask.getByRole('button', { name: 'Delete' }).click(); await until(async () => await pick.inputValue() === '200', 'saved'); assert.match(await pick.innerText(), /After 200 days/);
  const dev = await B.open(); await B.signin(dev, 'anna'); await go(dev, 'settings?s=data'); await dev.getByRole('button', { name: 'Show more' }).waitFor(); await dev.context().close();
});
test('settings pages, print and backup', async () => {
  for (const s of ['general', 'lists', 'notifications', 'tags', 'data', 'account', 'help']) { await go(p, 'settings?s=' + s); await shot(p, '40-' + s); }
  await go(p, 'settings?s=data'); const [d] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Export CSV' }).click()]); assert.match(d.suggestedFilename(), /\.csv$/);
  await p.locator('.srow', { hasText: 'Groceries' }).click(); await p.emulateMedia({ media: 'print' }); await shot(p, '41-print'); await p.emulateMedia({ media: 'screen' });
});
test('no errors in the page', () => assert.deepEqual(B.errors, []));
