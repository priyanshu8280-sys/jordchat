import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
process.env.SETUP_CODE = 'blue tiger river';
const { Device, startServer, until } = await import('./helpers.ts');
const { config } = await import('../src/config.ts');
let s: Awaited<ReturnType<typeof startServer>>;
before(async () => { s = await startServer(); });
after(() => s.stop());
const fails = (p: Promise<unknown>, code: string) => assert.rejects(p, { code });

test('only the code from the hosting makes an owner, and erasing leaves just that person', async () => {
  const me = await (await new Device(s).register('first_owner')).keys(), old = await (await new Device(s).register('old_user')).keys();
  await fails(me.api('POST', '/api/setup', { code: 'blue tiger rivers', erase: true }), 'bad_code');
  assert.equal((await me.api('GET', '/api/me')).me.role, 'member');
  const chat = await old.chatWith(me);
  await old.say(chat.id, [me], 'old message');
  await old.live(); await me.live();
  let closed = 0;
  old.socket!.on('close', (c) => { closed = c; });

  await me.api('POST', '/api/setup', { code: ' blue tiger river ', erase: true });
  const now = (await me.api('GET', '/api/me')).me;
  assert.deepEqual([now.role, now.verified, now.username], ['owner', true, 'first_owner']);
  const counts = (await s.db.query('SELECT (SELECT count(*)::int FROM users) u, (SELECT count(*)::int FROM conversations) c, (SELECT count(*)::int FROM messages) m, (SELECT count(*)::int FROM posts) p, (SELECT count(*)::int FROM spaces) s')).rows[0];
  assert.deepEqual(counts, { u: 1, c: 0, m: 0, p: 0, s: 4 });
  await until(() => closed === 4001, 'the old user to be disconnected');
  await fails(old.api('GET', '/api/me'), 'signed_out');
  const main = (await me.api('GET', '/api/spaces')).spaces[0];
  assert.deepEqual([main.name, main.contact.username, main.unread], ['Main Group', 'first_owner', 0]);
  const buyer = await new Device(s).register('new_buyer');
  assert.equal((await buyer.api('GET', '/api/setup')).available, false, 'hidden once there is an owner');
});

test('guessing is limited, and without a code on the server setup does not exist', async () => {
  const d = await new Device(s).register('guesser');
  for (let i = 0; i < 5; i++) await fails(d.api('POST', '/api/setup', { code: 'guess ' + i, erase: false }), 'bad_code');
  await fails(d.api('POST', '/api/setup', { code: 'blue tiger river', erase: false }), 'too_many');
  const e = await new Device(s).register('someone');
  for (const code of ['', 'short']) {
    config.setupCode = code;
    await fails(e.api('POST', '/api/setup', { code, erase: false }), 'not_found');
  }
});
