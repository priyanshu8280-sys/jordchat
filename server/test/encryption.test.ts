import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { Device, startServer, type Server } from './helpers.ts';

let s: Server;
before(async () => { s = await startServer(); });
after(() => s.stop());
const person = async (name: string) => (await new Device(s).register(name)).keys();

test('two people can write to each other and the server stores no readable text', async () => {
  const a = await person('enc_a'), b = await person('enc_b');
  const c = await a.chatWith(b);
  await a.say(c.id, [b], 'secret hello');
  await b.crypto.receive();
  await b.say(c.id, [a], 'secret reply');
  assert.deepEqual(await b.read(c.id), ['secret hello', 'secret reply']);
  assert.deepEqual(await a.read(c.id), ['secret hello', 'secret reply']);
  for (const table of ['messages', 'to_device', 'device_keys', 'one_time_keys'])
    assert.equal((await s.db.query(`SELECT count(*)::int AS n FROM ${table} t WHERE t::text ILIKE '%secret%'`)).rows[0].n, 0);
});

test('altered, relabelled or moved messages are rejected', async () => {
  const a = await person('tam_a'), b = await person('tam_b'), x = await person('tam_x');
  const c = await a.chatWith(b);
  const m = await a.say(c.id, [b], 'pay 500');
  await b.crypto.receive();
  const flip = (t: string) => t.slice(0, 40) + (t[40] === 'A' ? 'B' : 'A') + t.slice(41);
  await assert.rejects(b.crypto.decrypt({ ...m, ciphertext: { ...m.ciphertext, ciphertext: flip(m.ciphertext.ciphertext) } }));
  await assert.rejects(b.crypto.decrypt({ ...m, senderId: x.me.id }));
  await assert.rejects(b.crypto.decrypt({ ...m, clientId: crypto.randomUUID() }));
  await assert.rejects(b.crypto.decrypt({ ...m, conversationId: crypto.randomUUID() }));
  assert.equal((await b.crypto.decrypt(m)).text, 'pay 500');
});

test('a second device gets new messages, a logged-out device gets nothing', async () => {
  const a = await person('dev_a'), b = await person('dev_b');
  const c = await a.chatWith(b);
  await a.say(c.id, [b], 'one');
  const b2 = await (await new Device(s).login('dev_b')).keys();
  await a.say(c.id, [b], 'two');
  assert.deepEqual(await b.read(c.id), ['one', 'two']);
  assert.deepEqual(await b2.read(c.id), ['[locked]', 'two']);
  const oldSession = (await s.db.query('SELECT ciphertext FROM messages WHERE conversation_id = $1 ORDER BY seq DESC LIMIT 1', [c.id])).rows[0].ciphertext.session_id;
  await b.api('DELETE', '/api/sessions/' + b2.session.sessionId);
  const m = await a.say(c.id, [b], 'three');
  assert.notEqual(m.ciphertext.session_id, oldSession, 'the chat key must change after a device is removed');
  await assert.rejects(b2.crypto.decrypt(m));
  assert.equal((await b.read(c.id)).at(-1), 'three');
});

test('messages wait when the other person has no device', async () => {
  const a = await person('wait_a'), b = await new Device(s).register('wait_b');
  const c = await a.chatWith(b);
  await assert.rejects(a.say(c.id, [b], 'hi'), { code: 'no_devices' });
  await b.keys();
  await a.crypto.devicesChanged([b.me.id]);
  await a.say(c.id, [b], 'hi');
  assert.deepEqual(await b.read(c.id), ['hi']);
});

test('safety codes match on both sides and change with a new device', async () => {
  const a = await person('safe_a'), b = await person('safe_b');
  await a.chatWith(b);
  const code = await a.crypto.safetyCode(b.me.id);
  assert.equal(code!.length, 8);
  assert.deepEqual(code, await b.crypto.safetyCode(a.me.id));
  await (await new Device(s).login('safe_b')).keys();
  await a.crypto.devicesChanged([b.me.id]);
  assert.notDeepEqual(await a.crypto.safetyCode(b.me.id), code);
});

test('strangers cannot fetch keys or push key messages', async () => {
  const a = await person('str_a'), b = await person('str_b');
  const name = `@${b.me.id}:jordchat`;
  assert.deepEqual((await a.api('POST', '/api/keys/query', { device_keys: { [name]: [] } })).device_keys, {});
  assert.deepEqual((await a.api('POST', '/api/keys/claim', { one_time_keys: { [name]: { [b.session.deviceId]: 'signed_curve25519' } } })).one_time_keys, {});
  await a.api('PUT', '/api/to-device/m.room.encrypted/t1', { messages: { [name]: { [b.session.deviceId]: { x: 1 } } } });
  assert.equal((await b.api('GET', '/api/to-device')).events.length, 0);
});
