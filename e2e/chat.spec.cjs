const { test } = require('playwright/test');
const { person, login, startChat, say, bubble, phone, pc, password, expect } = require('./helpers.cjs');

test('a phone and a PC chat live, with unread count, receipts and typing', async ({ browser }) => {
  const [a, b] = await Promise.all([person(browser, 'asha', 'Asha Rao'), person(browser, 'kabir', 'Kabir', pc)]);
  await startChat(a, b);
  await say(a, 'Can you value my ID?');
  await expect(b.page.locator('a.row[href^="#/chat/"] .count')).toHaveText('1');
  await expect(b.page.locator('a.row[href^="#/chat/"] .preview')).toHaveText('Can you value my ID?');
  await expect(bubble(a, 'value my ID').getByRole('img', { name: 'Delivered' })).toBeVisible();
  await b.page.locator('a.row[href^="#/chat/"]').click();
  await expect(b.page.locator('.new-line')).toBeVisible();
  await expect(bubble(a, 'value my ID').getByRole('img', { name: 'Read' })).toBeVisible();
  await expect(b.page.locator('a.row[href^="#/chat/"] .count')).toHaveCount(0);
  await b.page.getByRole('textbox', { name: 'Message' }).pressSequentially('Yes');
  await expect(a.page.locator('.who small')).toHaveText('typing');
  await b.page.keyboard.press('Enter');
  await expect(bubble(a, 'Yes')).toBeVisible();
  await expect(a.page.locator('.who small')).toHaveText('online');
  await a.page.reload();
  await expect(bubble(a, 'Yes')).toBeVisible();
  await expect(bubble(a, 'value my ID')).toBeVisible();
  await a.page.getByRole('button', { name: 'Back to chats' }).click();
  await expect(a.page.locator('a.row[href^="#/chat/"] .preview')).toHaveText('Yes');
  expect([...a.errors, ...b.errors]).toEqual([]);
});

test('messages written offline survive a reload and arrive once, in order', async ({ browser }) => {
  const [a, b] = await Promise.all([person(browser, 'offa', 'Off A'), person(browser, 'offb', 'Off B')]);
  await startChat(a, b);
  await say(a, 'before');
  await expect(bubble(a, 'before').getByRole('img', { name: 'Delivered' })).toBeVisible();
  await a.context.setOffline(true);
  await say(a, 'offline one');
  await say(a, 'offline two');
  await expect(bubble(a, 'offline two').getByRole('img', { name: 'Sending' })).toBeVisible();
  await a.page.waitForTimeout(300);
  await a.page.reload(); // the app itself opens without internet
  await expect(bubble(a, 'offline two')).toBeVisible();
  await a.context.setOffline(false);
  await expect(bubble(a, 'offline two').getByRole('img', { name: 'Delivered' })).toBeVisible({ timeout: 20_000 });
  await b.page.locator('a.row[href^="#/chat/"]').click();
  await expect(b.page.locator('.bubble')).toHaveCount(3);
  expect((await b.page.locator('.bubble').allTextContents()).map((t) => t.replace(/\d+:.*/, '').trim())).toEqual(['before', 'offline one', 'offline two']);
});

test('a lost server reply does not duplicate the message', async ({ browser }) => {
  const [a, b] = await Promise.all([person(browser, 'losta', 'Lost A'), person(browser, 'lostb', 'Lost B')]);
  await startChat(a, b);
  let dropped = 0;
  await a.page.route('**/messages', async (route) => {
    if (route.request().method() !== 'POST' || dropped++) return route.continue();
    await route.fetch(); // the server saved it, but the phone never hears back
    await route.abort();
  });
  await say(a, 'only once');
  await expect(bubble(a, 'only once').getByRole('img', { name: 'Delivered' })).toBeVisible({ timeout: 20_000 });
  await b.page.locator('a.row[href^="#/chat/"]').click();
  await expect(b.page.locator('.bubble')).toHaveCount(1);
});

test('a message waits for someone who is logged out, then arrives', async ({ browser }) => {
  const [a, b] = await Promise.all([person(browser, 'waita', 'Wait A'), person(browser, 'waitb', 'Wait B')]);
  await b.page.getByRole('link', { name: 'Settings' }).click();
  await b.page.getByRole('button', { name: 'Log out', exact: true }).click();
  await expect(b.page.getByText('erased from this device')).toBeVisible();
  await b.page.getByRole('dialog').getByRole('button', { name: 'Log out' }).click();
  await expect(b.page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  expect(await b.page.evaluate(async () => (await indexedDB.databases()).length)).toBe(0);
  await startChat(a, b);
  await say(a, 'are you there');
  await expect(a.page.getByText('Will be sent when Wait B next logs in')).toBeVisible();
  const again = await login(browser, b.username);
  await expect(again.page.locator('a.row[href^="#/chat/"] .preview')).toHaveText('are you there', { timeout: 15_000 });
});

test('a second device joins, sees new messages and can be logged out remotely', async ({ browser }) => {
  const [a, b] = await Promise.all([person(browser, 'twoa', 'Two A'), person(browser, 'twob', 'Two B')]);
  await startChat(a, b);
  await say(a, 'old message');
  await expect(bubble(a, 'old message').getByRole('img', { name: 'Delivered' })).toBeVisible();
  const second = await login(browser, a.username);
  await expect(a.page.locator('.notice')).toContainText('Someone just logged in');
  await expect(second.page.locator('a.row[href^="#/chat/"]')).toContainText('Earlier messages are on your other device');
  await b.page.locator('a.row[href^="#/chat/"]').click();
  await say(b, 'hello both');
  await expect(second.page.locator('a.row[href^="#/chat/"] .preview')).toHaveText('hello both');
  await expect(bubble(a, 'hello both')).toBeVisible();
  await say(a, 'from my phone');
  await expect(second.page.locator('a.row[href^="#/chat/"] .preview')).toHaveText('from my phone');
  await a.page.getByRole('button', { name: 'Back to chats' }).click();
  await a.page.getByRole('link', { name: 'Settings' }).click();
  await a.page.getByRole('button', { name: 'Devices' }).click();
  await a.page.getByRole('dialog').getByRole('button', { name: 'Log out', exact: true }).click();
  await expect(second.page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  expect(await second.page.evaluate(async () => (await indexedDB.databases()).length)).toBe(0);
});

test('safety codes match, and blocking works', async ({ browser }) => {
  const [a, b] = await Promise.all([person(browser, 'safea', 'Safe A'), person(browser, 'safeb', 'Safe B')]);
  await startChat(a, b);
  await say(a, 'hi');
  await b.page.locator('a.row[href^="#/chat/"]').click();
  const code = async (p, name) => { await p.page.getByRole('button', { name: 'Details for ' + name }).click(); await p.page.getByText('Safety code').click(); return p.page.locator('.safety').textContent(); };
  expect(await code(a, 'Safe B')).toBe(await code(b, 'Safe A'));
  await a.page.getByRole('button', { name: 'Close' }).click();
  await b.page.getByRole('button', { name: 'Block Safe A' }).click();
  await b.page.getByRole('button', { name: 'Block', exact: true }).click();
  await expect(b.page.getByText('You blocked Safe A')).toBeVisible();
  await say(a, 'hello?');
  await expect(a.page.getByText('Not sent.')).toBeVisible();
  await b.page.getByRole('button', { name: 'Unblock' }).last().click();
  await a.page.getByRole('button', { name: 'Try again' }).click();
  await expect(bubble(b, 'hello?')).toBeVisible();
});

test('password recovery and wrong passwords', async ({ browser }) => {
  const a = await person(browser, 'reco', 'Reco');
  const page = await (await browser.newContext(phone)).newPage();
  await page.goto('/');
  await page.getByLabel('Username').fill(a.username);
  await page.getByLabel('Password').fill('not my password');
  await page.locator('form').getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('alert')).toHaveText('Wrong username or password.');
  await page.getByRole('button', { name: 'Forgot your password?' }).click();
  await page.getByLabel('Username').fill(a.username);
  await page.getByLabel('Recovery code').fill(a.codes[0]);
  await page.getByLabel('New password').fill('green sofa planet');
  await page.getByRole('button', { name: 'Set new password' }).click();
  await expect(page.getByRole('heading', { name: 'No private chats yet' })).toBeVisible();
  await expect(a.page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
});

test('only one tab runs at a time', async ({ browser }) => {
  const a = await person(browser, 'tabs', 'Tabs');
  const two = await a.context.newPage();
  await two.goto('/');
  await expect(two.getByRole('heading', { name: 'Chats', exact: true })).toBeVisible();
  await expect(a.page.getByText('open in another tab')).toBeVisible();
  await a.page.getByRole('button', { name: 'Use it here' }).click();
  await expect(two.getByText('open in another tab')).toBeVisible();
  await expect(a.page.getByRole('heading', { name: 'No private chats yet' })).toBeVisible();
});

test('keyboard only: log in, open a chat, send', async ({ browser }) => {
  const [a, b] = await Promise.all([person(browser, 'keya', 'Key A', pc), person(browser, 'keyb', 'Key B', pc)]);
  await startChat(a, b);
  await say(a, 'use the keyboard');
  await expect(b.page.locator('a.row[href^="#/chat/"]')).toBeVisible();
  await b.page.locator('a.row[href^="#/chat/"]').focus();
  await b.page.keyboard.press('Enter');
  await expect(b.page.getByRole('textbox', { name: 'Message' })).toBeFocused();
  await b.page.keyboard.type('done');
  await b.page.keyboard.press('Enter');
  await expect(bubble(a, 'done')).toBeVisible();
});

test('theme choice is remembered and nothing overflows', async ({ browser }) => {
  const a = await person(browser, 'theme', 'Theme', { ...phone, viewport: { width: 340, height: 640 } });
  await a.page.getByRole('link', { name: 'Settings' }).click();
  await a.page.getByRole('button', { name: 'Theme' }).last().click();
  await a.page.getByLabel('Dark').check();
  await a.page.reload();
  expect(await a.page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark');
  expect(await a.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
