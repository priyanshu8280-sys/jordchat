import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { Device, startServer, until, type Server } from './helpers.ts';
import { skeleton } from '../src/names.ts';

let s: Server;
before(async () => { s = await startServer(); });
after(() => s.stop());
const fails = (p: Promise<unknown>, code: string) => assert.rejects(p, { code });

test('register, stay signed in, log out', async () => {
  const d = await new Device(s).register('asha', 'Asha Rao');
  assert.equal(d.recoveryCodes.length, 10);
  assert.equal((await d.api('GET', '/api/me')).me.displayName, 'Asha Rao');
  await d.api('POST', '/api/auth/logout', { scope: 'this' });
  await fails(d.api('GET', '/api/me'), 'signed_out');
});

test('passwords use Argon2id and tokens are stored only as hashes', async () => {
  const d = await new Device(s).register('hashcheck');
  const row = (await s.db.query("SELECT password_hash FROM users WHERE username = 'hashcheck'")).rows[0];
  assert.match(row.password_hash, /^\$argon2id\$v=19\$m=65536,t=3,p=1\$/);
  const all = (await s.db.query('SELECT s::text AS t FROM sessions s')).rows.map((r) => r.t).join();
  for (const token of d.jar.values()) assert.ok(!all.includes(token));
});

test('cookies cannot be read by scripts or sent from other sites', async () => {
  const res = await fetch(`http://127.0.0.1:${s.port}/api/auth/register`, { method: 'POST', headers: { origin: 'http://jordchat.test', 'content-type': 'application/json' }, body: JSON.stringify({ username: 'cookiemon', displayName: 'C', password: 'a long password 9' }) });
  for (const c of res.headers.getSetCookie()) assert.match(c, /^__Host-.*HttpOnly.*Secure.*SameSite=Strict/);
  assert.match(res.headers.get('content-security-policy')!, /default-src 'none'/);
});

test('requests from another website are refused', async () => {
  const d = await new Device(s).register('csrfuser');
  d.origin = 'https://evil.example';
  await fails(d.api('PATCH', '/api/me', { displayName: 'Hacked' }), 'wrong_origin');
  await assert.rejects(d.live());
});

test('weak passwords and taken or official-looking names are refused', async () => {
  const d = new Device(s);
  const reg = (username: string, displayName = 'Ok Name', password = 'a long password 9') => d.api('POST', '/api/auth/register', { username, displayName, password });
  await reg('realname');
  await fails(reg('realname'), 'username_taken');
  await fails(reg('shortpw', 'Ok', 'abc12'), 'weak_password');
  await fails(reg('commonpw', 'Ok', 'password123456'), 'weak_password');
  await fails(reg('selfpwuser', 'Ok', 'selfpwuser1'), 'weak_password');
  for (const name of ['jord_shivam', 'j0rdshlvam', 'jordshivamyt', 'admin', 'supp0rt', 'jordchat_help']) await fails(reg(name), 'username_reserved');
  for (const name of ['Jord Shivam', 'JORD SHIVAM YT', 'Jоrd Shivаm', 'J.0.R.D Shivam', 'Admin', 'J\u200bord Shivam']) await fails(reg('fakeperson', name), 'name_reserved');
  await fails(reg('fakeperson', 'Trusted ✅'), 'bad_name');
  assert.equal((await d.api('GET', '/api/auth/available?username=realname')).available, false);
  assert.equal(skeleton('Rn_vv0'), skeleton('mwo'));
});

test('nobody can copy a verified admin', async () => {
  const boss = await new Device(s).register('kabirdeals', 'Kabir Deals');
  await s.db.query("UPDATE users SET verified = true WHERE id = $1", [boss.me.id]);
  await fails(new Device(s).register('kab1rdeals', 'Someone'), 'username_reserved');
  await fails(new Device(s).register('someoneelse', 'K@bir Dea1s'), 'name_reserved');
  await fails((await new Device(s).register('plainuser')).api('PATCH', '/api/me', { displayName: 'Kabir Deals' }), 'name_reserved');
  assert.ok(await boss.api('PATCH', '/api/me', { displayName: 'Kabir Deals', bio: 'Official' }));
});

test('a user cannot make themselves verified', async () => {
  const d = await new Device(s).register('sneaky');
  await d.api('PATCH', '/api/me', { verified: true, status: 'x' }).catch(() => {});
  assert.equal((await d.api('GET', '/api/me')).me.verified, false);
});

test('guessing a password is slowed down, and the owner on another address is not locked out by it', async () => {
  await new Device(s).register('victim');
  const bad = () => new Device(s).api('POST', '/api/auth/login', { username: 'victim', password: 'wrong guess 1' });
  for (let i = 0; i < 8; i++) await fails(bad(), 'bad_login');
  await fails(bad(), 'too_many');
  const keys = (await s.db.query("SELECT key FROM rate_limits WHERE key LIKE 'login:victim:%'")).rows;
  assert.equal(keys.length, 1); // the block is tied to the guesser's address
  await fails(new Device(s).api('POST', '/api/auth/login', { username: 'nobody_here', password: 'wrong guess 1' }), 'bad_login');
});

test('recovery code sets a new password once and ends every session', async () => {
  const d = await new Device(s).register('forgetful');
  const other = await new Device(s).login('forgetful');
  const fresh = new Device(s);
  const recover = (code: string) => fresh.api('POST', '/api/auth/recover', { username: 'forgetful', code, newPassword: 'brand new phrase 7' });
  await fails(recover('AAAA-BBBB-CCCC-DDDD'), 'bad_code');
  const r = await recover(d.recoveryCodes[0]!.toLowerCase().replaceAll('-', ' '));
  assert.equal(r.me.recoveryCodesLeft, 9);
  await fails(d.api('GET', '/api/me'), 'signed_out');
  await fails(other.api('GET', '/api/me'), 'signed_out');
  await fails(recover(d.recoveryCodes[0]!), 'bad_code');
  await fails(new Device(s).login('forgetful'), 'bad_login');
});

const age = (d: Device, seconds: number) => s.db.query(`UPDATE used_refresh_tokens SET used_at = used_at - $2 * interval '1 second' WHERE session_id = $1`, [d.session.sessionId, seconds]);

test('a copied refresh token ends that session', async () => {
  const d = await new Device(s).register('stolen');
  const thief = new Device(s);
  thief.jar = new Map(d.jar);
  await d.api('POST', '/api/auth/refresh');
  await d.api('GET', '/api/me');
  await fails(thief.api('POST', '/api/auth/refresh'), 'retry');
  assert.ok(await d.api('GET', '/api/me'), 'two tabs refreshing together is not theft');
  await age(d, 60);
  await fails(thief.api('POST', '/api/auth/refresh'), 'signed_out');
  await fails(d.api('GET', '/api/me'), 'signed_out');
  assert.equal((await s.db.query("SELECT count(*)::int AS n FROM security_events WHERE type = 'refresh_token_reused' AND user_id = $1", [d.me.id])).rows[0].n, 1);
});

test('losing signal during a refresh does not sign the phone out', async () => {
  const d = await new Device(s).register('trainride');
  const before = new Map(d.jar);
  await d.api('POST', '/api/auth/refresh');
  d.jar = before; // the reply never arrived
  await age(d, 60);
  await d.api('POST', '/api/auth/refresh');
  assert.ok(await d.api('GET', '/api/me'));
});

test('device list: log out one device, then all others', async () => {
  const d = await new Device(s).register('manydev');
  const b = await new Device(s).login('manydev'), c = await new Device(s).login('manydev');
  await b.live();
  assert.equal((await d.api('GET', '/api/sessions')).sessions.length, 3);
  let closed = 0;
  b.socket!.on('close', (code) => { closed = code; });
  await d.api('DELETE', '/api/sessions/' + b.session.sessionId);
  await until(() => closed === 4001, 'live connection to close');
  await fails(b.api('GET', '/api/me'), 'signed_out');
  await d.api('POST', '/api/auth/logout', { scope: 'others' });
  await fails(c.api('GET', '/api/me'), 'signed_out');
  assert.ok(await d.api('GET', '/api/me'));
  const stranger = await new Device(s).register('stranger');
  await fails(stranger.api('DELETE', '/api/sessions/' + d.session.sessionId), 'not_found');
});

test('changing the password needs the old one and logs out other devices', async () => {
  const d = await new Device(s).register('changer');
  const other = await new Device(s).login('changer');
  await fails(d.api('POST', '/api/me/password', { password: 'not it at all', newPassword: 'another phrase 5' }), 'bad_password');
  await d.api('POST', '/api/me/password', { password: 'correct horse changer', newPassword: 'another phrase 5' });
  await fails(other.api('GET', '/api/me'), 'signed_out');
  assert.ok(await d.api('GET', '/api/me'));
});

test('suspension blocks login, requests and the live connection', async () => {
  const d = await new Device(s).register('suspendme');
  await d.live();
  let closed = 0;
  d.socket!.on('close', (code) => { closed = code; });
  await s.db.query("UPDATE users SET status = 'suspended' WHERE id = $1", [d.me.id]);
  await fails(d.api('GET', '/api/me'), 'signed_out');
  await fails(d.api('POST', '/api/auth/refresh'), 'signed_out');
  await fails(new Device(s).login('suspendme'), 'suspended');
  await until(() => closed === 4001, 'live connection to close');
});
