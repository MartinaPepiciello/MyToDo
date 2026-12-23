import { chromium, type Browser, type Page } from 'playwright-core';
import { startServer } from './server.ts';
export async function setup(port: number) {
  const S = await startServer(port), browser: Browser = await chromium.launch({ channel: 'chrome', headless: true }), errors: string[] = [];
  const open = async (o: any = {}): Promise<Page> => { const c = await browser.newContext({ viewport: { width: 1300, height: 820 }, locale: 'en-GB', timezoneId: 'Europe/Rome', ...o }); const p = await c.newPage(); p.setDefaultTimeout(6000); p.on('pageerror', e => errors.push(e.message)); return p; };
  const signup = async (p: Page, name: string, link = S.url + '/#/setup/x') => { await p.goto(link); await p.getByLabel('Username').fill(name); await p.getByLabel('Password', { exact: true }).fill('correct horse'); await p.getByLabel('Repeat password').fill('correct horse'); await p.getByRole('button', { name: 'Create account' }).click(); await p.getByRole('button', { name: 'I saved it' }).click(); };
  const signin = async (p: Page, name: string) => { await p.goto(S.url); await p.getByLabel('Username').fill(name); await p.getByLabel('Password', { exact: true }).fill('correct horse'); await p.getByRole('button', { name: 'Sign in' }).click(); };
  return { S, open, signup, signin, errors, stop: async () => { await browser.close(); S.stop(); } };
}
export const PHONE = { viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true };
export const go = async (p: Page, v: string) => { await p.evaluate(h => { location.hash = '#/' + h; }, v); await p.waitForFunction(h => location.hash.startsWith('#/' + h), v); };
export const titles = (p: Page) => p.locator('.main .task .ttitle').allTextContents();
export const until = async (f: () => Promise<boolean>, what: string, ms = 6000) => { const t = Date.now(); while (!await f()) { if (Date.now() - t > ms) throw new Error('Timed out waiting: ' + what); await new Promise(r => setTimeout(r, 60)); } };
