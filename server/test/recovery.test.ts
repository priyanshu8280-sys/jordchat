import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { Device, startServer, type Server } from './helpers.ts';
import { lockForPerson, makeVault, openAsPerson, openPacket, openVault, packetKey, seal, type Entry } from '../../web/src/vault.ts';

let s: Server, owner: Device, user: Device, chat: any, vault: any, code: string;
const fails = (p: Promise<unknown>, code: string) => assert.rejects(p, { code });
const entries: Entry[] = [{ cid: 'a', seq: 1, from: 'x', at: 1, text: 'my secret deal' }];

before(async () => {
  s = await startServer();
  await s.db.query("UPDATE settings SET value = 'false' WHERE name = 'memberChats'");
  [owner, user] = await Promise.all(['vault_owner', 'vault_user'].map((n) => new Device(s).register(n))) as [Device, Device];
  await s.db.query("UPDATE users SET role = 'owner', verified = true WHERE id = $1", [owner.me.id]);
  await owner.api('POST', '/api/admin/unlock', { password: 'correct horse vault_owner' });
  chat = await user.chatWith(owner);
  const made = await makeVault();
  code = made.code;
  await owner.api('POST', '/api/admin/vault', { publicKey: made.publicKey, lockedKey: made.lockedKey, replace: false });
  vault = (await user.api('GET', '/api/backup')).vault;
});
after(() => s.stop());
const store = async (d: Device, seq = 1) => d.api('POST', '/api/backup', await seal(vault.publicKey, d.me.id, { conversationId: chat.id, vaultId: vault.id, toSeq: seq }, entries));

test('the whole journey: back up, ask, review, approve, recover', async () => {
  await store(user);
  assert.deepEqual((await user.api('GET', '/api/backup')).covered, { [chat.id]: 1 });
  for (const table of ['backups', 'vaults']) assert.equal((await s.db.query(`SELECT count(*)::int AS n FROM ${table} t WHERE t::text ILIKE '%secret%' OR t::text LIKE '%' || $1 || '%'`, [code])).rows[0].n, 0);

  await fails(user.api('GET', '/api/recovery/packets'), 'not_found');
  await user.api('POST', '/api/recovery', { reason: 'I reset my phone' });
  const [request] = (await owner.api('GET', '/api/admin/recoveries')).requests;
  assert.equal(request.user.username, 'vault_user');
  const opened = await owner.api('POST', `/api/admin/recoveries/${request.id}/open`);
  const { lockedKey } = (await owner.api('GET', '/api/admin/vault')).vault;
  await assert.rejects(openVault(lockedKey, 'AAAA-BBBB-CCCC-DDDD-EEEE'), /does not open/);
  const key = await openVault(lockedKey, code.toLowerCase());
  const raw = await packetKey(key, opened.packets[0]);
  assert.deepEqual(await openPacket(raw, user.me.id, opened.packets[0]), entries);
  await assert.rejects(openPacket(raw, owner.me.id, opened.packets[0]), 'a packet cannot be shown as someone else\'s');
  assert.ok((await user.api('GET', '/api/me/security-events')).events.some((e: any) => e.type === 'backup_opened'), 'the person is told');

  const locked = await lockForPerson({ [opened.packets[0].id]: raw });
  await owner.api('POST', `/api/admin/recoveries/${request.id}/approve`, { salt: locked.salt, keys: locked.keys });
  const got = await user.api('GET', '/api/recovery/packets');
  await assert.rejects(openAsPerson('AAAA-BBBB-CCCC-DDDD-EEEE', got.salt, user.me.id, got.packets), /not right/);
  assert.deepEqual((await openAsPerson(locked.code, got.salt, user.me.id, got.packets))[0]!.entries, entries);
  await user.api('POST', '/api/recovery/done');
  await fails(user.api('GET', '/api/recovery/packets'), 'not_found');
});

test('packets cannot be opened without a waiting request, or by ordinary users', async () => {
  const [old] = (await owner.api('GET', '/api/admin/recoveries')).requests;
  await fails(owner.api('POST', `/api/admin/recoveries/${old.id}/open`), 'not_found');
  await fails(user.api('GET', '/api/admin/vault'), 'not_admin');
  await fails(user.api('GET', '/api/admin/recoveries'), 'not_admin');
  await user.api('POST', '/api/recovery', { reason: 'again please' });
  const [fresh] = (await owner.api('GET', '/api/admin/recoveries')).requests;
  await owner.api('POST', `/api/admin/recoveries/${fresh.id}/refuse`, { note: 'Call us first' });
  assert.deepEqual([(await user.api('GET', '/api/recovery')).request.status, (await user.api('GET', '/api/recovery')).request.note], ['refused', 'Call us first']);
});

test('nobody can put packets into a chat they are not in', async () => {
  await fails(store(await new Device(s).register('vault_other')), 'not_found');
});

test('members reach admins and trusted people, never each other', async () => {
  const other = await new Device(s).register('plain_member'), trusted = await new Device(s).register('trusted_one');
  assert.equal((await user.api('GET', '/api/users/search?q=plain_member')).users.length, 0);
  await fails(user.chatWith(other), 'not_found');
  await owner.api('PATCH', '/api/admin/users/' + trusted.me.id, { verified: true });
  const found = (await user.api('GET', '/api/users/search?q=trusted_one')).users[0];
  assert.deepEqual([found.verified, found.admin], [true, false]);
  const open = await user.chatWith(trusted);
  await (await Promise.all([user.keys(), trusted.keys()]))[0].say(open.id, [trusted], 'hi');
  await owner.api('PATCH', '/api/admin/users/' + trusted.me.id, { verified: false });
  await fails(user.say(open.id, [trusted], 'still there?'), 'admins_only');
  await owner.api('PATCH', '/api/admin/settings', { memberChats: true });
  assert.equal((await user.api('GET', '/api/users/search?q=plain_member')).users.length, 1);
  await owner.api('PATCH', '/api/admin/settings', { memberChats: false });
});

test('a group is invisible until its QR code is used, and an old code stops working', async () => {
  const made = (await owner.api('POST', '/api/admin/spaces', { kind: 'group', name: 'VIP buyers' })).space;
  await owner.api('POST', `/api/spaces/${made.id}/posts`, { clientId: crypto.randomUUID(), text: 'secret stock' });
  const seen = async () => (await user.api('GET', '/api/spaces')).spaces.find((x: any) => x.id === made.id);
  assert.equal(await seen(), undefined);
  await fails(user.api('GET', `/api/spaces/${made.id}/posts`), 'not_found');
  await fails(user.api('POST', `/api/spaces/${made.id}/join`), 'not_found');
  const preview = await user.api('GET', '/api/invites/' + made.invite);
  assert.equal(preview.space.name, 'VIP buyers');
  assert.ok(!JSON.stringify(preview).includes('secret stock'));
  const { invite } = await owner.api('POST', `/api/admin/spaces/${made.id}/invite`);
  await fails(user.api('POST', '/api/invites/' + made.invite), 'bad_code');
  await user.api('POST', '/api/invites/' + invite);
  assert.equal((await seen()).unread, 1);
  assert.equal((await seen()).invite, null, 'members do not see the code');
  await owner.api('PUT', `/api/admin/spaces/${made.id}/bans/${user.me.id}`);
  await fails(user.api('POST', '/api/invites/' + invite), 'bad_code');
});

test('chat details: an admin sees all groups and the ID, a member only shared groups', async () => {
  const secret = (await owner.api('POST', '/api/admin/spaces', { kind: 'group', name: 'Staff only' })).space;
  const seen = async (d: Device) => (await d.api('GET', `/api/conversations/${chat.id}/about`)).about;
  const mine = await seen(owner), theirs = await seen(user);
  assert.equal(mine.memberId, user.me.memberId);
  assert.equal(theirs.memberId, null);
  assert.ok(mine.groups.some((g: any) => g.name === 'Main Group') && theirs.groups.some((g: any) => g.name === 'Main Group'));
  assert.ok(!theirs.groups.some((g: any) => g.id === secret.id));
  await fails((await new Device(s).register('nosy_one')).api('GET', `/api/conversations/${chat.id}/about`), 'not_found');
});

test('admins find a member by ID, name or username', async () => {
  const id = user.me.memberId;
  assert.match(id, /^\d{8}$/);
  for (const q of [id, id.slice(0, 5), 'vault_us', 'VAULT_USER']) assert.ok((await owner.api('GET', '/api/admin/users?q=' + q)).users.some((u: any) => u.id === user.me.id), q);
  const found = (await owner.api('GET', '/api/admin/users?q=' + id)).users[0];
  assert.ok(found.groups.includes('Main Group'));
});
