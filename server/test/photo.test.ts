import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { Device, startServer, until, type Server } from './helpers.ts';

let s: Server;
before(async () => { s = await startServer(); });
after(() => s.stop());

/** Enough of a JPEG for the header check: start, size, filler, end. */
const jpeg = (width = 384, height = 384, filler = 200) => {
  const size = Buffer.from([0xff, 0xc0, 0, 11, 8, height >> 8, height & 255, width >> 8, width & 255, 1, 1, 0x11, 0]);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), size, Buffer.alloc(filler), Buffer.from([0xff, 0xd9])]);
};
const put = (d: Device, body: Buffer, type = 'image/jpeg', origin = d.origin) =>
  fetch(`http://127.0.0.1:${s.port}/api/me/photo`, { method: 'PUT', headers: { origin, cookie: d.cookie(), 'content-type': type }, body: new Uint8Array(body) });
const get = (d: Device, id: string) => fetch(`http://127.0.0.1:${s.port}/api/photos/${id}`, { headers: { cookie: d.cookie() } });

test('a photo is saved, shown to chat partners, replaced and removed', async () => {
  const a = await new Device(s).register('photo_a'), b = await new Device(s).register('photo_b');
  await a.chatWith(b); await b.chatWith(a); await b.live();
  const first = (await (await put(a, jpeg())).json() as any).me.photo;
  await until(() => b.events.some((e) => e.t === 'chats'), 'live update');
  assert.equal((await b.api('GET', '/api/conversations')).conversations[0].peer.photo, first);
  assert.equal((await b.api('GET', '/api/users/search?q=photo_a')).users[0].photo, first);
  const res = await get(b, first);
  assert.equal(res.headers.get('content-type'), 'image/jpeg');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), jpeg());
  const second = (await (await put(a, jpeg(300, 300))).json() as any).me.photo;
  assert.notEqual(second, first);
  assert.equal((await get(b, first)).status, 404);
  assert.equal((await a.api('DELETE', '/api/me/photo')).me.photo, null);
  assert.equal((await get(b, second)).status, 404);
});

test('files that are not small JPEG pictures are refused', async () => {
  const d = await new Device(s).register('photo_bad');
  for (const bad of [Buffer.from('<script>alert(1)</script>'.repeat(20)), jpeg(5000, 5000), jpeg(4, 4), jpeg().subarray(0, 150)]) assert.equal((await put(d, bad)).status, 400);
  assert.equal((await put(d, jpeg(384, 384, 150_000))).status, 413);
  assert.equal((await put(d, jpeg(), 'image/svg+xml')).status, 415);
  assert.equal((await put(d, jpeg(), 'image/jpeg', 'https://evil.example')).status, 403);
  assert.equal((await d.api('GET', '/api/me')).me.photo, null);
});

test('blocked people and visitors cannot see a photo', async () => {
  const a = await new Device(s).register('photo_c'), b = await new Device(s).register('photo_d');
  await a.chatWith(b); await b.chatWith(a);
  const id = (await (await put(a, jpeg())).json() as any).me.photo;
  assert.equal((await get(new Device(s), id)).status, 401);
  assert.equal((await get(b, id)).status, 200);
  await a.api('PUT', '/api/blocks/' + b.me.id);
  assert.equal((await get(b, id)).status, 404);
  assert.equal((await b.api('GET', '/api/conversations')).conversations[0].peer.photo, null);
});
