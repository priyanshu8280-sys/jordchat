const { expect, devices } = require('playwright/test');
const password = 'river tiger lamp';
let n = 0;
const unique = (name) => name + Date.now().toString(36).slice(-5) + process.pid.toString(36).slice(-2) + (n++).toString(36);
const phone = (() => { const { defaultBrowserType, ...rest } = devices['Pixel 7']; return rest; })();
const pc = { viewport: { width: 1280, height: 800 } };

async function person(browser, name, display, options = phone) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource|ERR_INTERNET|WebSocket/.test(m.text()) && errors.push(m.text()));
  const username = unique(name);
  await page.goto('/');
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByLabel('Username').fill(username);
  await expect(page.getByText(`@${username} is available`)).toBeVisible();
  await page.getByLabel('Your name').fill(display);
  await page.getByLabel('Password').fill(password);
  await page.locator('form').getByRole('button', { name: 'Create account' }).click();
  await expect(page.locator('.codes li')).toHaveCount(10);
  const codes = await page.locator('.codes li').allTextContents();
  await page.getByLabel('I saved these codes').check();
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'Chats', exact: true })).toBeVisible();
  return { page, context, username, display, codes, errors };
}
async function login(browser, username, options = pc) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  await page.goto('/');
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password').fill(password);
  await page.locator('form').getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('heading', { name: 'Chats', exact: true })).toBeVisible();
  return { page, context, username };
}
async function startChat(a, b) {
  await a.page.evaluate(() => { location.hash = '/contacts'; });
  await a.page.getByRole('searchbox', { name: 'Find people by username' }).fill(b.username);
  await a.page.getByRole('region', { name: 'Contacts' }).getByRole('button', { name: b.display }).click();
  await expect(a.page.getByRole('region', { name: 'Chat with ' + b.display })).toBeVisible();
}
const say = async (p, text) => { await p.page.getByRole('textbox', { name: 'Message' }).fill(text); await p.page.getByRole('button', { name: 'Send' }).click(); };
const bubble = (p, text) => p.page.locator('.message', { hasText: text });
/** Makes someone the owner and opens the admin panel for them. */
async function makeOwner(p) {
  const pg = require('pg');
  const db = new pg.Client(process.env.E2E_DATABASE_URL ?? 'postgres://jordchat@127.0.0.1:5433/jordchat_e2e');
  await db.connect();
  await db.query("UPDATE users SET role = 'owner', verified = true WHERE username = $1", [p.username]);
  await db.end();
  await p.page.reload();
  await p.page.getByRole('link', { name: 'Settings' }).click();
  await p.page.getByRole('link', { name: /Admin panel/ }).click();
  await p.page.getByLabel('Password').fill(password);
  await p.page.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(p.page.getByRole('button', { name: 'New group' })).toBeVisible();
}
/** A test picture, drawn in the browser. */
const picture = async (p, colour = '#2a7', width = 900, height = 700) => ({ name: 'id.png', mimeType: 'image/png', buffer: Buffer.from(await p.page.evaluate(([c, w, h]) => { const el = document.createElement('canvas'); el.width = w; el.height = h; const x = el.getContext('2d'); x.fillStyle = c; x.fillRect(0, 0, w, h); return el.toDataURL('image/png').split(',')[1]; }, [colour, width, height]), 'base64') });
/** Holds a finger on something, as on a phone. */
async function longPress(page, locator) {
  await locator.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await page.waitForTimeout(80);
  const box = await locator.boundingBox();
  const at = { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + Math.min(30, box.height / 2)) };
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
  await page.waitForTimeout(560);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}
async function swipe(page, locator, by) {
  await locator.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const box = await locator.boundingBox(), y = Math.round(box.y + box.height / 2), x = Math.round(box.x + box.width / 2);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  for (let i = 1; i <= 6; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + (by * i) / 6, y }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}
module.exports = { makeOwner, picture, longPress, swipe, person, login, startChat, say, bubble, phone, pc, password, expect };
