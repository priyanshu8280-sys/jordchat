import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
process.env.CLIENT_IP_HEADER = 'cf-connecting-ip';
const { Device, startServer } = await import('./helpers.ts');
let s: Awaited<ReturnType<typeof startServer>>;
before(async () => { s = await startServer(); });
after(() => s.stop());

test('the server survives the database closing its connections', async () => {
  const d = await new Device(s).register('sleepy');
  const clients = await Promise.all([s.db.connect(), s.db.connect()]);
  const pids = await Promise.all(clients.map(async (c) => (await c.query('SELECT pg_backend_pid() AS pid')).rows[0].pid));
  clients[1]!.release();
  await clients[0]!.query('SELECT pg_terminate_backend($1)', [pids[1]]);
  clients[0]!.release();
  await new Promise((r) => setTimeout(r, 200));
  assert.ok(await d.api('GET', '/api/me'));
});

test('the visitor address comes only from the trusted header', async () => {
  const send = (headers: Record<string, string>) => fetch(`http://127.0.0.1:${s.port}/api/auth/login`, { method: 'POST', headers: { origin: 'http://jordchat.test', 'content-type': 'application/json', ...headers }, body: '{"username":"nobody_x","password":"wrong guess"}' });
  await send({ 'cf-connecting-ip': '203.0.113.7', 'x-forwarded-for': '6.6.6.6' });
  await send({ 'cf-connecting-ip': 'not an address' });
  const ips = (await s.db.query("SELECT ip FROM security_events WHERE type = 'login_failed' ORDER BY id")).rows.map((r) => r.ip);
  assert.deepEqual(ips, ['203.0.113.7', '127.0.0.1']);
});
