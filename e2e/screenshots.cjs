// Runs the real app with real accounts and saves pictures of it.
const { chromium } = require('playwright');
const { execFileSync, spawn } = require('node:child_process');
const { mkdirSync } = require('node:fs');
const { person, startChat, say, bubble, phone, pc, expect } = require('./helpers.cjs');
const port = 8091, base = `http://localhost:${port}`, out = __dirname + '/../screenshots/', root = __dirname + '/..';
const env = { ...process.env, PORT: String(port), ORIGIN: base, LIMIT_SCALE: '1000', DATABASE_URL: process.env.E2E_DATABASE_URL ?? 'postgres://jordchat@127.0.0.1:5433/jordchat_e2e' };
(async () => {
  mkdirSync(out, { recursive: true });
  const server = spawn('node', ['server/src/main.ts'], { cwd: root, env });
  await new Promise((ok) => server.stdout.once('data', ok));
  const real = await chromium.launch();
  const browser = { newContext: (o) => real.newContext({ baseURL: base, deviceScaleFactor: 2, ...o }) };
  const shot = (p, name) => p.page.screenshot({ path: out + name + '.png' });
  const dark = (p, on) => p.page.evaluate((t) => { document.documentElement.dataset.theme = t; }, on ? 'dark' : 'light');
  try {
    const welcome = await (await browser.newContext(phone)).newPage();
    await welcome.goto('/');
    await welcome.getByRole('button', { name: 'Create an account' }).click();
    await welcome.waitForTimeout(400);
    await welcome.screenshot({ path: out + '01-register.png' });
    const [me, boss, asha, rohan] = await Promise.all([person(browser, 'sam', 'Sam'), person(browser, 'shiv', 'Shiv', pc), person(browser, 'asha', 'Asha Rao'), person(browser, 'rohan', 'Rohan K')]);
    const admin = (...a) => execFileSync('node', ['server/src/admin-cli.ts', ...a], { cwd: root, env });
    admin('verify', boss.username);
    admin('name', boss.username, 'Jord', 'Shivam');
    boss.display = 'Jord Shivam';
    for (const [p, text] of [[asha, 'Custom room at 9 tonight?'], [rohan, 'Thanks, got it 👍']]) { await startChat(p, me); await say(p, text); }
    await startChat(me, boss);
    const talk = [[me, 'Can you value my ID?'], [boss, 'Yes. Send your X-Suit and supercar list.'], [me, 'Two X-Suits, one supercar'], [me, 'Level 74'], [boss, 'Good account. Send the UID and I will check it.'], [boss, 'Never share your password with anyone, not even me.'], [me, 'Sending it now 🔥']];
    for (const [p, text] of talk) {
      await say(p, text);
      if (text === talk[0][1]) await boss.page.locator('.row').first().click();
      await expect(bubble(p === me ? boss : me, text)).toBeVisible();
    }
    await expect(me.page.getByRole('img', { name: 'Read' }).last()).toBeVisible();
    await me.page.waitForTimeout(500);
    await shot(me, '03-chat-light'); await dark(me, true); await shot(me, '04-chat-dark');
    await me.page.getByRole('button', { name: 'Details for Jord Shivam' }).click();
    await me.page.locator('.safety').waitFor();
    await me.page.waitForTimeout(300);
    await shot(me, '05-details-dark');
    await me.page.getByRole('button', { name: 'Pin chat' }).click();
    await me.page.getByRole('button', { name: 'Close' }).click();
    await me.page.getByRole('button', { name: 'Back to chats' }).click();
    await me.page.waitForTimeout(300);
    await shot(me, '02-list-dark'); await dark(me, false); await shot(me, '02-list-light');
    await me.page.getByRole('link', { name: 'Settings' }).click(); await shot(me, '06-settings-light');
    await startChat(boss, asha); await say(boss, 'New arrivals are up. Want first look?');
    await boss.page.locator('.row', { hasText: 'Sam' }).click();
    await boss.page.waitForTimeout(500);
    await shot(boss, '07-pc-light'); await dark(boss, true); await shot(boss, '08-pc-dark');
  } finally { await real.close(); server.kill(); }
})().catch((e) => { console.error(e); process.exit(1); });
