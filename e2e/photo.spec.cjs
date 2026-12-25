const { test } = require('playwright/test');
const { person, startChat, say, expect, phone, pc } = require('./helpers.cjs');

test('add, crop, see, and remove a profile photo', async ({ browser }) => {
  const [a, b] = await Promise.all([person(browser, 'dpa', 'Dp Asha', phone), person(browser, 'dpb', 'Dp Bala', pc)]);
  await startChat(a, b); await say(a, 'hello');
  await expect(b.page.locator('a.row[href^="#/chat/"]')).toBeVisible();
  // A wide test picture: left half red, right half blue.
  const wide = await a.page.evaluate(() => { const c = document.createElement('canvas'); c.width = 1200; c.height = 600; const x = c.getContext('2d'); x.fillStyle = '#d00'; x.fillRect(0, 0, 600, 600); x.fillStyle = '#00d'; x.fillRect(600, 0, 600, 600); return c.toDataURL('image/png').split(',')[1]; });
  await a.page.getByRole('button', { name: 'Back to chats' }).click();
  await a.page.getByRole('link', { name: 'Settings' }).click();
  await a.page.getByRole('button', { name: 'Edit your photo and profile' }).click();
  const input = a.page.locator('input[type=file]');
  await input.setInputFiles({ name: 'notes.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('not a picture') });
  await expect(a.page.getByRole('alert')).toContainText('could not be opened');
  await input.setInputFiles({ name: 'me.png', mimeType: 'image/png', buffer: Buffer.from(wide, 'base64') });
  const crop = a.page.locator('.crop'), box = await crop.boundingBox();
  await a.page.mouse.move(box.x + 140, box.y + 140); await a.page.mouse.down(); await a.page.mouse.move(box.x + 400, box.y + 140, { steps: 5 }); await a.page.mouse.up(); // drag right: only the red half shows
  await a.page.getByRole('button', { name: 'Use photo' }).click();
  await expect(a.page.getByRole('button', { name: 'Remove' })).toBeVisible();
  const seen = b.page.locator('a.row[href^="#/chat/"] .avatar img');
  await expect(seen).toBeVisible();
  const colour = await seen.evaluate(async (img) => { await img.decode(); const c = document.createElement('canvas'); c.width = c.height = 10; const x = c.getContext('2d'); x.drawImage(img, 0, 0, 10, 10); return [...x.getImageData(8, 5, 1, 1).data, img.naturalWidth]; });
  expect(colour[0]).toBeGreaterThan(180); expect(colour[2]).toBeLessThan(60); expect(colour[4]).toBe(384);
  await a.page.getByRole('button', { name: 'Remove' }).click();
  await expect(b.page.locator('a.row[href^="#/chat/"] .avatar img')).toHaveCount(0);
  await expect(b.page.locator('a.row[href^="#/chat/"] .avatar')).toContainText('DA');
  expect([...a.errors, ...b.errors]).toEqual([]);
});
