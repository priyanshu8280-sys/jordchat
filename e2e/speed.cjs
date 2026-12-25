// Measures smoothness as a phone would feel it: Pixel 7 size, processor slowed 4 times, 200 chats, 3000 messages.
const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const pg = require('pg');
const { person, phone, startChat, expect } = require('./helpers.cjs');
const port = 8092, base = `http://localhost:${port}`, url = process.env.E2E_DATABASE_URL ?? 'postgres://jordchat@127.0.0.1:5433/jordchat_e2e';
const env = { ...process.env, PORT: String(port), ORIGIN: base, LIMIT_SCALE: '1000', DATABASE_URL: url };

const record = (page) => page.evaluate(() => { const f = (window.__frames = []); let last = performance.now(); window.__run = true; const step = (t) => { f.push(t - last); last = t; if (window.__run) requestAnimationFrame(step); }; requestAnimationFrame(step); });
const report = async (page, name) => {
  const f = (await page.evaluate(() => { window.__run = false; return window.__frames; })).slice(2);
  console.log(`${name.padEnd(34)} average ${(f.reduce((a, b) => a + b, 0) / f.length).toFixed(1)} ms   over 20 ms: ${f.filter((x) => x > 20).length} of ${f.length}   slowest ${Math.max(...f).toFixed(0)} ms`);
};
const wheel = async (page, dy, times) => { for (let i = 0; i < times; i++) { await page.mouse.wheel(0, dy); await page.waitForTimeout(16); } };

(async () => {
  const server = spawn('node', ['server/src/main.ts'], { cwd: __dirname + '/..', env });
  await new Promise((ok) => server.stdout.once('data', ok));
  const db = new pg.Pool({ connectionString: url });
  const real = await chromium.launch();
  try {
    const browser = { newContext: (o) => real.newContext({ baseURL: base, ...o }) };
    const { hasTouch, isMobile, ...size } = phone; // wheel input needs a mouse
    const [a, b] = await Promise.all([person(browser, 'speeda', 'Speed A', size), person(browser, 'speedb', 'Speed B')]);
    await db.query(`WITH me AS (SELECT id FROM users WHERE username = $1),
      u AS (INSERT INTO users (username, username_skeleton, display_name, password_hash) SELECT 'z' || substr(md5($1 || g), 1, 12), 'z', 'Friend ' || g, 'x' FROM generate_series(1, 199) g RETURNING id),
      c AS (INSERT INTO conversations (direct_key, created_by) SELECT u.id || ':seed', me.id FROM u, me RETURNING id, direct_key),
      m AS (INSERT INTO conversation_members (conversation_id, user_id) SELECT c.id, split_part(direct_key, ':', 1)::uuid FROM c)
      INSERT INTO conversation_members (conversation_id, user_id) SELECT c.id, me.id FROM c, me`, [a.username]);
    await startChat(a, b);
    await a.page.evaluate(async () => {
      const id = location.hash.split('/').at(-1), name = (await indexedDB.databases()).map((d) => d.name).find((n) => /^jordchat-[0-9A-F]+$/.test(n));
      const db = await new Promise((ok) => { const r = indexedDB.open(name); r.onsuccess = () => ok(r.result); });
      const t = db.transaction('messages', 'readwrite'), me = JSON.parse(localStorage.session).userId;
      const words = 'Two X-Suits and one supercar on this ID, level 74, old season items too. Send the UID and I will check the full list tonight 🔥'.split(' ');
      for (let i = 0; i < 3000; i++) t.objectStore('messages').put({ key: 'k' + i, conversationId: id, seq: i - 3000 + 3001, clientId: 'c' + i, senderId: i % 3 ? me : 'peer', at: Date.now() - (3000 - i) * 400_000, text: words.slice(0, 2 + (i * 7) % words.length).join(' '), status: 'sent' });
      await new Promise((ok) => (t.oncomplete = ok));
      db.close();
      location.hash = '/';
    });
    await a.page.reload();
    await expect(a.page.locator('.row')).toHaveCount(200);
    await a.page.waitForTimeout(1500);
    const cdp = await a.page.context().newCDPSession(a.page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });

    await a.page.mouse.move(200, 500);
    await record(a.page); await wheel(a.page, 90, 100); await report(a.page, 'Scrolling 200 chats');
    await a.page.locator('.rows').evaluate((el) => { el.scrollTop = 0; });
    await a.page.waitForTimeout(300);
    const row = a.page.locator('.row', { hasText: 'Speed B' });
    await row.scrollIntoViewIfNeeded();
    await a.page.waitForTimeout(300);
    const before = await a.page.locator('.rows').evaluate((el) => el.scrollTop);
    await record(a.page);
    const ms = await row.evaluate((el) => new Promise((ok) => { const t = performance.now(); el.click(); const look = () => document.querySelector('.bubble') ? requestAnimationFrame(() => ok(performance.now() - t)) : requestAnimationFrame(look); look(); }));
    await a.page.waitForTimeout(700);
    await report(a.page, 'Opening a chat (slide + load)');
    console.log(`Time from tap to messages on screen: ${ms.toFixed(0)} ms`);
    await a.page.waitForTimeout(500);
    await record(a.page); await wheel(a.page, -120, 200); await report(a.page, 'Scrolling up through old messages');
    console.log('Messages now loaded:', await a.page.locator('.message').count());
    await record(a.page); await wheel(a.page, 160, 100); await report(a.page, 'Scrolling back down');
    await a.page.getByRole('textbox', { name: 'Message' }).focus();
    await record(a.page); await a.page.keyboard.type('typing a normal sentence here to feel the delay', { delay: 40 }); await report(a.page, 'Typing a message');
    await record(a.page); await a.page.keyboard.press('Enter'); await a.page.waitForTimeout(500); await report(a.page, 'Sending it');
    await a.page.getByRole('button', { name: 'Back to chats' }).click();
    await a.page.waitForTimeout(300);
    console.log('Chat list kept its place:', Math.abs(before - (await a.page.locator('.rows').evaluate((el) => el.scrollTop))) < 2);
  } finally { await real.close(); server.kill(); await db.end(); }
})().catch((e) => { console.error(e); process.exit(1); });
