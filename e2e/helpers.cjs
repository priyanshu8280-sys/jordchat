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
module.exports = { person, login, startChat, say, bubble, phone, pc, password, expect };
