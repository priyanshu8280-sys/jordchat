import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { Device, startServer, until, type Server } from './helpers.ts';

let s: Server;
before(async () => { s = await startServer(); });
after(() => s.stop());
const person = async (name: string) => (await new Device(s).register(name)).keys();
const fails = (p: Promise<unknown>, code: string) => assert.rejects(p, { code });
const chats = async (d: Device) => (await d.api('GET', '/api/conversations')).conversations;

test('messages arrive live, in order, with unread counts and receipts', async () => {
  const a = await person('live_a'), b = await person('live_b');
  await a.live(); await b.live();
  const c = await a.chatWith(b);
  assert.equal((await chats(b)).length, 0, 'an empty chat stays hidden from the other person');
  const sent = [];
  for (const t of ['1', '2', '3']) sent.push(await a.say(c.id, [b], t));
  assert.deepEqual(sent.map((m) => m.seq), [1, 2, 3]);
  await until(() => b.events.filter((e) => e.t === 'message').length === 3, 'live messages');
  assert.equal((await chats(b))[0].unread, 3);
  await b.api('POST', `/api/conversations/${c.id}/receipts`, { read: 2 });
  await until(() => a.events.some((e) => e.t === 'receipt' && e.read === 2), 'receipt');
  assert.equal((await chats(b))[0].unread, 1);
  await b.api('POST', `/api/conversations/${c.id}/receipts`, { read: 1 });
  assert.equal((await chats(a))[0].peerReadSeq, 2, 'receipts never go backwards');
  await b.api('POST', `/api/conversations/${c.id}/receipts`, { read: 999 });
  assert.equal((await chats(a))[0].peerReadSeq, 3, 'or past the newest message');
  b.socket!.send(JSON.stringify({ t: 'typing', conversationId: c.id }));
  await until(() => a.events.some((e) => e.t === 'typing'), 'typing');
});

test('a retried send never creates a second message, and parallel sends get different numbers', async () => {
  const a = await person('idem_a'), b = await person('idem_b');
  const c = await a.chatWith(b);
  const id = randomUUID();
  const one = await a.say(c.id, [b], 'once', id), again = await a.say(c.id, [b], 'once', id);
  assert.equal(one.id, again.id);
  const many = await Promise.all(Array.from({ length: 12 }, (_, i) => a.say(c.id, [b], 'p' + i)));
  assert.deepEqual(many.map((m) => m.seq).sort((x, y) => x - y), Array.from({ length: 12 }, (_, i) => i + 2));
  const page = (await b.api('GET', `/api/conversations/${c.id}/messages?after=1&limit=5`)).messages;
  assert.deepEqual(page.map((m: any) => m.seq), [2, 3, 4, 5, 6]);
  const older = (await b.api('GET', `/api/conversations/${c.id}/messages?before=4&limit=2`)).messages;
  assert.deepEqual(older.map((m: any) => m.seq), [2, 3]);
});

test('an outsider can do nothing with a chat, even with its ID', async () => {
  const a = await person('out_a'), b = await person('out_b'), x = await person('out_x');
  const c = await a.chatWith(b);
  await a.say(c.id, [b], 'private');
  await x.live();
  const path = `/api/conversations/${c.id}`;
  await fails(x.api('GET', path), 'not_found');
  await fails(x.api('GET', path + '/messages'), 'not_found');
  await fails(x.api('POST', path + '/receipts', { read: 1 }), 'not_found');
  await fails(x.api('PUT', path + '/pin', { pinned: true }), 'not_found');
  await fails(x.api('POST', path + '/messages', { clientId: randomUUID(), devices: [], ciphertext: { algorithm: 'm.megolm.v1.aes-sha2', ciphertext: 'x', session_id: 'y' } }), 'not_found');
  await a.live();
  x.socket!.send(JSON.stringify({ t: 'typing', conversationId: c.id }));
  await a.say(c.id, [b], 'still private');
  await new Promise((r) => setTimeout(r, 200));
  assert.ok(!a.events.some((e) => e.t === 'typing'));
  assert.ok(!x.events.some((e) => e.t === 'message'));
});

test('unencrypted messages are refused', async () => {
  const a = await person('plain_a'), b = await person('plain_b');
  const c = await a.chatWith(b);
  await fails(a.api('POST', `/api/conversations/${c.id}/messages`, { clientId: randomUUID(), devices: [b.session.deviceId], ciphertext: { body: 'hello' } }), 'bad_request');
});

test('blocking stops messages, search and presence in both directions', async () => {
  const a = await person('blk_a'), b = await person('blk_b');
  const c = await a.chatWith(b);
  await a.say(c.id, [b], 'hi');
  await a.live();
  assert.equal((await chats(b))[0].peer.online, true);
  await b.api('PUT', '/api/blocks/' + a.me.id);
  await fails(a.say(c.id, [b], 'again'), 'cannot_send');
  await fails(b.say(c.id, [a], 'again'), 'cannot_send');
  assert.equal((await chats(b))[0].peer.online, false);
  assert.equal((await chats(a))[0].peer.lastSeenAt, null);
  assert.equal((await a.api('GET', '/api/users/search?q=blk_b')).users.length, 0);
  await b.api('DELETE', '/api/blocks/' + a.me.id);
  await a.say(c.id, [b], 'friends again');
});

test('hiding online status works on the server', async () => {
  const a = await person('hide_a'), b = await person('hide_b');
  const c = await a.chatWith(b);
  await a.say(c.id, [b], 'x');
  await b.live();
  await a.api('PATCH', '/api/me', { showPresence: false });
  await a.live();
  await new Promise((r) => setTimeout(r, 200));
  assert.ok(!b.events.some((e) => e.t === 'presence'));
  const peer = (await chats(b))[0].peer;
  assert.equal(peer.online, false);
  assert.equal(peer.lastSeenAt, null);
});

test('new accounts cannot start chats with everyone', async () => {
  const a = await person('spam_a');
  for (let i = 0; i < 20; i++) await a.chatWith(await new Device(s).register('spamtarget' + i));
  await fails(a.chatWith(await new Device(s).register('spamtarget20')), 'too_many');
});
