const { test, chromium } = require('playwright/test');
const { writeFileSync } = require('node:fs');
const { person, startChat, say, bubble, expect, phone, pc, makeOwner, longPress, password, picture } = require('./helpers.cjs');
const tag = () => Math.random().toString(36).replace(/[^a-z]/g, '').slice(0, 6);

/** Makes a group that only its QR code opens, and returns a picture of the code. */
async function qrGroup(boss, name) {
  const p = boss.page;
  await p.getByRole('button', { name: 'New group' }).click();
  await p.getByLabel('Name', { exact: true }).fill(name);
  await p.getByRole('switch', { name: /Everyone is in it/ }).uncheck();
  await p.getByRole('button', { name: 'Make group' }).click();
  await p.getByRole('button', { name: new RegExp('^' + name) }).click();
  const qr = p.getByRole('img', { name: 'QR code to join ' + name });
  await qr.scrollIntoViewIfNeeded();
  return qr.screenshot();
}

test('scan a group code with the camera, then tap Join', async ({ browser }, info) => {
  const boss = await person(browser, 'qrb', 'Qr ' + tag(), pc);
  await makeOwner(boss);
  const name = 'Vip ' + tag();
  const png = await qrGroup(boss, name);
  // Turns the picture into a video, which the browser then uses as its camera.
  const w = 640, h = 480;
  const grey = Buffer.from(await boss.page.evaluate(async ([b64, w, h]) => {
    const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
    const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d');
    x.fillStyle = '#999'; x.fillRect(0, 0, w, h); x.drawImage(img, 150, 70, 340, (340 * img.height) / img.width);
    const d = x.getImageData(0, 0, w, h).data, out = []; for (let i = 0; i < d.length; i += 4) out.push(d[i]); return out;
  }, [png.toString('base64'), w, h]));
  const film = info.outputPath('camera.y4m');
  writeFileSync(film, Buffer.concat([Buffer.from(`YUV4MPEG2 W${w} H${h} F10:1 Ip A1:1 C420jpeg\n`), ...Array(3).fill([Buffer.from('FRAME\n'), grey, Buffer.alloc((w * h) / 2, 128)]).flat()]));
  const cam = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-video-capture=' + film] });
  try {
    const user = await person({ newContext: (o) => cam.newContext({ baseURL: info.project.use.baseURL, permissions: ['camera'], ...o }) }, 'qru', 'Scanner', phone);
    await expect(user.page.locator('a.row', { hasText: name })).toHaveCount(0); // invisible before scanning
    await user.page.getByRole('button', { name: 'Scan a QR code' }).first().click();
    await expect(user.page.getByRole('dialog', { name: 'Join' })).toContainText(name, { timeout: 15_000 });
    await user.page.getByRole('dialog').getByRole('button', { name: 'Join' }).click();
    await expect(user.page.getByRole('region', { name })).toBeVisible();
    expect(user.errors).toEqual([]);
  } finally { await cam.close(); }
});

test('a saved picture of a code works, other codes are refused', async ({ browser }) => {
  const [boss, user] = await Promise.all([person(browser, 'pib', 'Pi ' + tag(), pc), person(browser, 'piu', 'Picker', phone)]);
  await makeOwner(boss);
  const name = 'Club ' + tag();
  const png = await qrGroup(boss, name);
  await user.page.getByRole('button', { name: 'Scan a QR code' }).first().click();
  const pick = user.page.getByLabel('Picture of a QR code');
  await pick.setInputFiles({ name: 'blank.png', mimeType: 'image/png', buffer: (await picture(boss)).buffer });
  await expect(user.page.getByRole('status').filter({ hasText: 'No QR code found' })).toBeVisible();
  await pick.setInputFiles({ name: 'qr.png', mimeType: 'image/png', buffer: png });
  await expect(user.page.getByRole('dialog', { name: 'Join' })).toContainText(name);
});

test('opening a group link before having an account leads to Join after signing up', async ({ browser }) => {
  const boss = await person(browser, 'lnb', 'Ln ' + tag(), pc);
  await makeOwner(boss);
  const name = 'Link ' + tag();
  await qrGroup(boss, name);
  const invite = await boss.page.evaluate(async (n) => (await (await fetch('/api/spaces')).json()).spaces.find((s) => s.name === n).invite, name);
  const page = await (await browser.newContext(phone)).newPage();
  await page.goto('/#/join/' + invite);
  await expect(page.getByText('You scanned a group code')).toBeVisible();
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByLabel('Username').fill('late' + tag() + tag());
  await page.getByLabel('Your name').fill('Late');
  await page.getByLabel('Password').fill(password);
  await page.locator('form').getByRole('button', { name: 'Create account' }).click();
  await page.getByLabel('I saved these codes').check();
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('dialog', { name: 'Join' })).toContainText(name);
});

test('clear a chat, ask for it back, admin checks and approves, chat returns', async ({ browser }) => {
  const [boss, user] = await Promise.all([person(browser, 'reb', 'Re ' + tag(), pc), person(browser, 'reu', 'Forgetful', phone)]);
  await makeOwner(boss);
  await boss.page.getByRole('button', { name: 'Recovery', exact: true }).click();
  await boss.page.getByRole('button', { name: 'Make the backup code' }).click();
  const vaultCode = await boss.page.locator('.safety').textContent();
  await boss.page.getByLabel('I saved this code').check();
  await boss.page.getByRole('button', { name: 'Switch on chat backup' }).click();
  await expect(user.page.locator('.tell')).toContainText('locked copy'); // the user is told, live
  await user.page.locator('.tell').getByRole('button', { name: 'OK' }).click();

  await startChat(user, boss);
  await say(user, 'I want ID 219');
  await boss.page.getByRole('navigation').getByRole('link', { name: 'Chats' }).click();
  await boss.page.locator('a.row[href^="#/chat/"]').click();
  await say(boss, 'It is yours for 9000');
  await expect(bubble(user, 'yours for 9000')).toBeVisible();
  await user.page.getByRole('button', { name: 'Back to chats' }).click();
  const row = user.page.locator('a.row[href^="#/chat/"]');
  await longPress(user.page, row);
  await user.page.getByRole('menuitem', { name: 'Clear chat' }).click();
  await user.page.getByRole('dialog').getByRole('button', { name: 'Clear chat' }).click();
  await expect(row.locator('.preview')).toHaveText('Say hello');

  await user.page.getByRole('navigation').getByRole('link', { name: 'Settings' }).click();
  await user.page.getByRole('button', { name: /Recover chats/ }).click();
  await user.page.getByLabel('What happened?').fill('I cleared it by mistake');
  await user.page.getByRole('button', { name: 'Ask for my chats' }).click();
  await expect(user.page.getByText('Your request was sent')).toBeVisible();

  await expect(boss.page.locator('.notice')).toContainText('recover');
  await boss.page.evaluate(() => { location.hash = '/admin'; });
  await boss.page.locator('.admin .chips').getByRole('button', { name: /^Recovery/ }).click();
  await boss.page.getByRole('button', { name: /Forgetful/ }).click();
  await boss.page.getByLabel('Your backup code').fill('AAAA-BBBB-CCCC-DDDD-EEEE');
  await boss.page.getByRole('button', { name: 'Open and check' }).click();
  await expect(boss.page.getByText('That code does not open the backup.')).toBeVisible();
  await boss.page.getByLabel('Your backup code').fill(vaultCode);
  await boss.page.getByRole('button', { name: 'Open and check' }).click();
  await boss.page.locator('.review summary').click();
  await expect(boss.page.locator('.review')).toContainText('I want ID 219');
  await boss.page.getByRole('button', { name: 'Approve and make the code' }).click();
  const once = await boss.page.locator('.safety').textContent();

  await user.page.getByLabel('Code', { exact: true }).fill(once);
  await user.page.getByRole('button', { name: 'Recover my chats' }).click();
  await expect(user.page.locator('.notice')).toContainText('2 messages are back');
  await user.page.getByRole('navigation').getByRole('link', { name: 'Chats' }).click();
  await row.click();
  await expect(bubble(user, 'I want ID 219')).toBeVisible();
  await expect(bubble(user, 'yours for 9000')).toBeVisible();
  expect([...boss.errors, ...user.errors]).toEqual([]);
});

test('member code opens the member for an admin only, and details show groups', async ({ browser }) => {
  const [boss, user, other] = await Promise.all([person(browser, 'idb', 'Id ' + tag(), pc), person(browser, 'idu', 'Findme', phone), person(browser, 'ido', 'Other', phone)]);
  await makeOwner(boss);
  await user.page.getByRole('navigation').getByRole('link', { name: 'Settings' }).click();
  await user.page.getByRole('button', { name: /My QR code/ }).click();
  const id = (await user.page.locator('.member-id').textContent()).replace(/\D/g, '');
  expect(id).toHaveLength(8);
  await other.page.evaluate((x) => { location.hash = '/u/' + x; }, id);
  await expect(other.page.locator('.notice')).toContainText('Only admins can open it');
  await boss.page.evaluate((x) => { location.hash = '/u/' + x; }, id);
  const card = boss.page.getByRole('dialog', { name: 'Member' });
  await expect(card).toContainText('Findme');
  await expect(card).toContainText('Main Group');
  await card.getByRole('button', { name: 'Message', exact: true }).click();
  await boss.page.getByRole('button', { name: 'Details for Findme' }).click();
  await expect(boss.page.getByRole('dialog', { name: 'Details' })).toContainText('Groups they joined');
  await expect(boss.page.getByRole('dialog', { name: 'Details' })).toContainText('Scammer Alert');
});

test('refresh button', async ({ browser }) => {
  const a = await person(browser, 'refr', 'Refresh', phone);
  await a.page.getByRole('button', { name: 'Refresh' }).first().click();
  await expect(a.page.locator('.notice')).toContainText('Up to date');
});
