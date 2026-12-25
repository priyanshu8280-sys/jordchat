const { test } = require('playwright/test');
const { person, startChat, say, bubble, expect, phone, pc, makeOwner, picture, longPress, swipe } = require('./helpers.cjs');

const tag = () => Math.random().toString(36).replace(/[^a-z]/g, '').slice(0, 6); // a verified name can never be used twice
const space = (p, name) => p.page.locator('a.row[href^="#/space/"]:visible', { hasText: name });
const makeGroup = async (p, name, contact, extra = async () => {}) => {
  await p.page.getByRole('button', { name: 'New group' }).click();
  await p.page.getByLabel('Name', { exact: true }).fill(name);
  if (contact) await p.page.getByLabel('DM to admin goes to').fill(contact);
  await p.page.getByRole('switch', { name: /Pin to the top/ }).check();
  await extra();
  await p.page.getByRole('button', { name: 'Make group' }).click();
  await expect(p.page.getByRole('dialog')).toHaveCount(0);
};

test('a buyer holds an ID, taps DM to admin, and the admin sees which ID it is', async ({ browser }) => {
  const [boss, buyer] = await Promise.all([person(browser, 'boss', 'Boss ' + tag(), pc), person(browser, 'buyer', 'Buyer', phone)]);
  await expect(space(buyer, 'Main Group')).toHaveCount(1); // official groups are there from the start
  await expect(space(buyer, 'Scammer Alert')).toHaveCount(1);
  await makeOwner(boss);
  const name = 'IDs ' + Date.now().toString(36);
  await makeGroup(boss, name, boss.username);
  await boss.page.getByRole('navigation').getByRole('link', { name: 'Groups' }).click();
  await space(boss, name).click();
  await boss.page.locator('input[type=file][multiple]').setInputFiles([await picture(boss, '#c33'), await picture(boss, '#33c')]);
  await expect(boss.page.locator('.picked img')).toHaveCount(2);
  await say(boss, 'ID 1: level 74, two X-Suits');
  await expect(boss.page.locator('.post .photos img')).toHaveCount(2);

  await expect(space(buyer, name).locator('.count')).toHaveText('1');
  await space(buyer, name).click();
  const post = buyer.page.locator('.post', { hasText: 'level 74' });
  await expect(post).toBeVisible();
  await expect(buyer.page.getByRole('textbox', { name: 'Message' })).toHaveCount(0); // members cannot post here
  await longPress(buyer.page, post.locator('.photos'));
  const menu = buyer.page.getByRole('menu');
  await expect(menu.getByRole('menuitem', { name: 'DM to admin' })).toBeVisible();
  for (const no of ['Pin', 'Put to a vote', 'Delete for everyone', 'Reply']) await expect(menu.getByRole('menuitem', { name: no, exact: true })).toHaveCount(0);
  await menu.getByRole('menuitem', { name: 'DM to admin' }).click();
  await expect(buyer.page.getByRole('region', { name: 'Chat with ' + boss.display })).toBeVisible();
  await expect(buyer.page.locator('.id-card')).toContainText('level 74');
  await expect(bubble(buyer, 'I want to buy this ID')).toBeVisible();

  const chat = boss.page.locator('a.row[href^="#/chat/"]');
  await boss.page.getByRole('navigation').getByRole('link', { name: 'Chats' }).click();
  await expect(chat.locator('.preview')).toContainText('Asked about an ID');
  await chat.click();
  await expect(boss.page.locator('.id-card')).toContainText(name);
  await expect(boss.page.locator('.id-card img')).toBeVisible();
  await say(boss, 'Yes, it is available');
  await expect(bubble(buyer, 'Yes, it is available')).toBeVisible();

  // Asking again about the same ID opens the chat without a second message.
  await buyer.page.goBack();
  await longPress(buyer.page, buyer.page.locator('.post', { hasText: 'level 74' }).locator('.photos'));
  await buyer.page.getByRole('menuitem', { name: 'DM to admin' }).click();
  await expect(buyer.page.locator('.notice')).toContainText('already asked');
  await expect(buyer.page.locator('.id-card')).toHaveCount(1);
  expect([...boss.errors, ...buyer.errors]).toEqual([]);
});

test('admin pins and starts a vote, a member votes and reacts, admin deletes', async ({ browser }) => {
  const [boss, user] = await Promise.all([person(browser, 'modb', 'Mod ' + tag(), pc), person(browser, 'modu', 'Member', phone)]);
  await makeOwner(boss);
  const name = 'Rules ' + Date.now().toString(36);
  await makeGroup(boss, name, '');
  await boss.page.getByRole('navigation').getByRole('link', { name: 'Groups' }).click();
  await space(boss, name).click();
  await say(boss, 'Drop prices this week?');
  await space(user, name).click();
  const mine = boss.page.locator('.post', { hasText: 'Drop prices' }), theirs = user.page.locator('.post', { hasText: 'Drop prices' });
  const pick = async (label) => { await mine.click({ button: 'right' }); await boss.page.getByRole('menuitem', { name: label, exact: true }).click(); };
  await pick('Pin');
  await expect(user.page.locator('.pinned')).toContainText('Drop prices');
  await pick('Put to a vote');
  await theirs.getByRole('button', { name: /Yes/ }).click();
  await expect(mine.getByRole('button', { name: /Yes/ })).toContainText('1');
  await longPress(user.page, theirs);
  await expect(user.page.getByRole('menuitem', { name: 'DM to admin' })).toHaveCount(0); // no contact set for this group
  await user.page.getByRole('menuitem', { name: 'React 🔥' }).click();
  await expect(mine.locator('.reactions')).toContainText('🔥');
  await pick('Delete for everyone');
  await expect(theirs).toHaveCount(0);
  await expect(user.page.locator('.pinned')).toHaveCount(0);
});

test('hold menu in a private chat: reply, react, star, select, delete for everyone', async ({ browser }) => {
  const [a, b] = await Promise.all([person(browser, 'mena', 'Menu A', phone), person(browser, 'menb', 'Menu B', pc)]);
  await startChat(a, b);
  await say(a, 'first message');
  await b.page.locator('a.row[href^="#/chat/"]').click();
  await bubble(b, 'first message').click({ button: 'right' });
  await b.page.getByRole('menuitem', { name: 'React ❤️' }).click();
  await expect(bubble(a, 'first message').locator('.reactions')).toContainText('❤️');
  await bubble(b, 'first message').click({ button: 'right' });
  await b.page.getByRole('menuitem', { name: 'Reply' }).click();
  await say(b, 'my answer');
  await expect(bubble(a, 'my answer').locator('.quote')).toContainText('first message');
  await longPress(a.page, bubble(a, 'my answer').locator('.bubble'));
  await a.page.waitForTimeout(150);
  await expect(a.page.getByRole('menu')).toBeVisible(); // lifting the finger must not choose anything
  await expect(a.page.getByRole('dialog')).toHaveCount(0);
  await a.page.getByRole('menuitem', { name: 'Star', exact: true }).click();
  await say(a, 'wrong price');
  await expect(bubble(b, 'wrong price')).toBeVisible();
  await longPress(a.page, bubble(a, 'wrong price').locator('.bubble'));
  await a.page.getByRole('menuitem', { name: 'Delete for everyone' }).click();
  await expect(b.page.locator('.message', { hasText: 'This message was deleted' })).toBeVisible();
  await expect(bubble(b, 'wrong price')).toHaveCount(0);
  await longPress(a.page, bubble(a, 'first message').last().locator('.bubble'));
  await a.page.getByRole('menuitem', { name: 'Select' }).click();
  await expect(a.page.getByText('1 selected')).toBeVisible();
  await a.page.getByRole('button', { name: 'Delete selected for me' }).click();
  await a.page.reload(); // reactions, stars and deletions are still right after a restart
  await expect(a.page.locator('.message', { hasText: 'This message was deleted' })).toBeVisible();
  await a.page.getByRole('button', { name: 'Back to chats' }).click();
  await a.page.getByRole('link', { name: 'Settings' }).click();
  await a.page.getByRole('button', { name: /Starred/ }).click();
  await expect(a.page.getByRole('dialog')).toContainText('my answer');
  expect([...a.errors, ...b.errors]).toEqual([]);
});

test('photos in a private chat arrive and open', async ({ browser }) => {
  const [a, b] = await Promise.all([person(browser, 'pica', 'Pic A', phone), person(browser, 'picb', 'Pic B', pc)]);
  await startChat(a, b);
  await a.page.locator('.composer input[type=file]').setInputFiles(await picture(a, '#849', 2400, 1800));
  await say(a, 'my account');
  await b.page.locator('a.row[href^="#/chat/"]').click();
  const shot = bubble(b, 'my account').locator('.shot img');
  await expect(shot).toBeVisible();
  expect(await shot.evaluate((i) => i.decode().then(() => i.naturalWidth))).toBe(1280);
  await shot.click();
  await expect(b.page.getByRole('dialog', { name: 'Photos' })).toBeVisible();
});

test('swipe marks as read or mutes, and lists filter chats', async ({ browser }) => {
  const [a, b, c] = await Promise.all([person(browser, 'swia', 'Swipe A', phone), person(browser, 'swib', 'Swipe B', pc), person(browser, 'swic', 'Swipe C', pc)]);
  await startChat(b, a); await say(b, 'hello from B');
  await startChat(c, a); await say(c, 'hello from C');
  const row = (name) => a.page.locator('a.row[href^="#/chat/"]', { hasText: name });
  await expect(row('Swipe B').locator('.count')).toHaveText('1');
  await swipe(a.page, row('Swipe B'), 130);
  await expect(row('Swipe B').locator('.count')).toHaveCount(0);
  await expect(row('Swipe C').locator('.count')).toHaveText('1');
  await swipe(a.page, row('Swipe C'), -130);
  await expect(row('Swipe C').locator('.row-line > .icon')).toBeVisible();
  await expect(a.page.getByRole('region', { name: /Chat with/ })).toHaveCount(0); // swiping never opens the chat
  await longPress(a.page, row('Swipe B'));
  await a.page.getByRole('menuitem', { name: 'Add to list' }).click();
  await a.page.getByLabel('New list').fill('Buyers');
  await a.page.getByRole('button', { name: 'Make list' }).click();
  await expect(a.page.getByRole('checkbox', { name: 'Buyers' })).toBeChecked();
  await a.page.getByRole('button', { name: 'Close' }).click();
  await a.page.getByRole('button', { name: 'Buyers', exact: true }).click();
  await expect(a.page.locator('.list-pane:visible a.row')).toHaveCount(1);
  await expect(row('Swipe B')).toBeVisible();
});

test('the admin panel is closed to ordinary users', async ({ browser }) => {
  const a = await person(browser, 'noad', 'No Admin', phone);
  await a.page.evaluate(() => { location.hash = '/admin'; });
  await expect(a.page.getByText('Admin panel')).toHaveCount(0);
});
