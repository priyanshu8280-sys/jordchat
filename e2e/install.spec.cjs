const { test } = require('playwright/test');
const { person, expect, phone, pc } = require('./helpers.cjs');

test('Android can install it, and phone and PC get their own layouts', async ({ browser }) => {
  const a = await person(browser, 'inst', 'Install', phone);
  await a.page.evaluate(() => navigator.serviceWorker.ready);
  const cdp = await a.context.newCDPSession(a.page);
  const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors');
  // Test windows are private windows, where Chrome never offers installing.
  expect(installabilityErrors.map((e) => e.errorId).filter((id) => id !== 'in-incognito')).toEqual([]);
  const tabs = a.page.getByRole('navigation', { name: 'Main' });
  expect((await tabs.boundingBox()).y).toBeGreaterThan(600); // along the bottom on a phone
  await a.page.setViewportSize(pc.viewport);
  expect((await tabs.boundingBox()).x).toBeLessThan(40);
  expect((await tabs.boundingBox()).height).toBeGreaterThan(600); // down the side on a PC
  await expect(a.page.getByText('Choose a chat or group to start reading.')).toBeVisible();
});
