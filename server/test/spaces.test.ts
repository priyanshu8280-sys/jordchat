import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { Device, startServer, until, type Server } from './helpers.ts';

let s: Server;
let owner: Device, admin: Device, user: Device;
const fails = (p: Promise<unknown>, code: string) => assert.rejects(p, { code });
const spaces = async (d: Device) => (await d.api('GET', '/api/spaces')).spaces as any[];
const space = async (d: Device, name: string) => (await spaces(d)).find((x) => x.name === name);
const post = (d: Device, spaceId: string, text: string, extra = {}) => d.api('POST', `/api/spaces/${spaceId}/posts`, { clientId: randomUUID(), text, ...extra }).then((r) => r.post);
const unlock = (d: Device) => d.api('POST', '/api/admin/unlock', { password: 'correct horse ' + d.me.username });

before(async () => {
  s = await startServer();
  [owner, admin, user] = await Promise.all(['the_owner', 'the_helper', 'a_buyer'].map((n) => new Device(s).register(n))) as [Device, Device, Device];
  await s.db.query("UPDATE users SET role = 'owner', verified = true WHERE id = $1", [owner.me.id]);
  await unlock(owner);
  await owner.api('PATCH', '/api/admin/users/' + admin.me.id, { role: 'admin' });
  await unlock(admin);
});
after(() => s.stop());

test('a new user starts in the official groups and cannot leave or post in them', async () => {
  const list = await spaces(user);
  assert.deepEqual(list.map((x) => [x.name, x.joined, x.canPost]), [['Main Group', true, false], ['Scammer Alert', true, false], ['Announcements', true, false], ['Price Updates', true, false]]);
  await fails(post(user, list[0].id, 'buy from me instead'), 'cannot_post');
  await fails(user.api('POST', `/api/spaces/${list[0].id}/leave`), 'stays');
});

test('an admin post reaches everyone live and counts as unread until read', async () => {
  const main = await space(user, 'Main Group');
  await user.live();
  const p = await post(admin, main.id, 'New ID: level 74, two X-Suits');
  await until(() => user.events.some((e) => e.t === 'post' && e.fresh && e.post.id === p.id), 'live post');
  assert.equal((await space(user, 'Main Group')).unread, 1);
  assert.equal((await space(admin, 'Main Group')).unread, 0);
  await user.api('POST', `/api/spaces/${main.id}/read`, { seq: p.seq });
  assert.equal((await space(user, 'Main Group')).unread, 0);
  assert.equal((await admin.api('GET', `/api/posts/${p.id}/seen`)).seen, 1);
  await fails(user.api('GET', `/api/posts/${p.id}/seen`), 'not_admin');
});

test('a retried post is saved once', async () => {
  const main = await space(admin, 'Main Group');
  const clientId = randomUUID();
  const body = { clientId, text: 'once' };
  const a = await admin.api('POST', `/api/spaces/${main.id}/posts`, body), b = await admin.api('POST', `/api/spaces/${main.id}/posts`, body);
  assert.equal(a.post.id, b.post.id);
});

test('reactions, votes and pins', async () => {
  const main = await space(admin, 'Main Group');
  const p = await post(admin, main.id, 'Price drop?');
  const see = async (d: Device) => (await d.api('GET', '/api/posts/' + p.id)).post;
  await user.api('PUT', `/api/posts/${p.id}/reaction`, { emoji: '🔥' });
  await admin.api('PUT', `/api/posts/${p.id}/reaction`, { emoji: '🔥' });
  await user.api('PUT', `/api/posts/${p.id}/reaction`, { emoji: '👍' });
  assert.deepEqual((await see(user)).reactions, { '🔥': 1, '👍': 1 });
  assert.equal((await see(user)).mine, '👍');
  await fails(user.api('PUT', `/api/posts/${p.id}/reaction`, { emoji: '<b>' }), 'bad_request');
  await fails(user.api('PUT', `/api/posts/${p.id}/vote`, { yes: true }), 'not_found');
  await fails(user.api('PATCH', '/api/posts/' + p.id, { pinned: true }), 'not_admin');
  await admin.api('PATCH', '/api/posts/' + p.id, { vote: true, pinned: true });
  await user.api('PUT', `/api/posts/${p.id}/vote`, { yes: true });
  await user.api('PUT', `/api/posts/${p.id}/vote`, { yes: false });
  assert.deepEqual((await see(user)).vote, { yes: 0, no: 1, mine: false });
  assert.deepEqual((await user.api('GET', `/api/spaces/${main.id}/posts`)).pinned.map((x: any) => x.id), [p.id]);
});

test('members cannot delete an admin post, deleting wipes it for good', async () => {
  const main = await space(admin, 'Main Group');
  const p = await post(admin, main.id, 'wrong price');
  await fails(user.api('DELETE', '/api/posts/' + p.id), 'not_admin');
  await admin.api('DELETE', '/api/posts/' + p.id);
  await fails(user.api('GET', '/api/posts/' + p.id), 'not_found');
  assert.equal((await s.db.query('SELECT text FROM posts WHERE id = $1', [p.id])).rows[0].text, '');
});

test('ordinary users cannot reach the admin panel, and admins must type their password', async () => {
  for (const path of ['overview', 'users', 'log']) await fails(user.api('GET', '/api/admin/' + path), 'not_admin');
  await fails(user.api('POST', '/api/admin/unlock', { password: 'correct horse a_buyer' }), 'not_admin');
  await fails(user.api('POST', '/api/admin/spaces', { kind: 'group', name: 'Mine' }), 'not_admin');
  const second = await new Device(s).login('the_helper');
  await fails(second.api('GET', '/api/admin/overview'), 'locked');
  await fails(second.api('POST', '/api/admin/unlock', { password: 'wrong' }), 'bad_password');
  await unlock(second);
  assert.ok((await second.api('GET', '/api/admin/overview')).users >= 3);
});

test('admins cannot raise anyone, touch the owner, or change themselves', async () => {
  await fails(admin.api('PATCH', '/api/admin/users/' + user.me.id, { role: 'admin' }), 'not_owner');
  await fails(admin.api('PATCH', '/api/admin/users/' + user.me.id, { verified: true }), 'not_owner');
  await fails(admin.api('PATCH', '/api/admin/users/' + owner.me.id, { status: 'suspended' }), 'protected');
  await fails(admin.api('PATCH', '/api/admin/users/' + admin.me.id, { status: 'suspended' }), 'protected');
  await fails(owner.api('PATCH', '/api/admin/users/' + user.me.id, { role: 'owner' }), 'bad_request');
  const other = await new Device(s).register('other_admin');
  await owner.api('PATCH', '/api/admin/users/' + other.me.id, { role: 'admin' });
  await fails(admin.api('PATCH', '/api/admin/users/' + other.me.id, { status: 'suspended' }), 'not_owner');
});

test('group rules: who gets the DM, who can post, and channels stay admin only', async () => {
  const main = await space(owner, 'Main Group');
  await fails(owner.api('PATCH', '/api/admin/spaces/' + main.id, { contact: 'nobody_here' }), 'no_user');
  await owner.api('PATCH', '/api/admin/spaces/' + main.id, { contact: '@the_helper', dmText: 'I want this ID' });
  const seen = await space(user, 'Main Group');
  assert.equal(seen.contact.username, 'the_helper');
  assert.equal(seen.dmText, 'I want this ID');
  const chat = (await admin.api('POST', '/api/admin/spaces', { kind: 'group', name: 'Community', membersCanPost: true, listed: true })).space;
  await fails(post(user, chat.id, 'hi'), 'not_found');
  await user.api('POST', `/api/spaces/${chat.id}/join`);
  const mine = await post(user, chat.id, 'hi all');
  await user.api('DELETE', '/api/posts/' + mine.id);
  const channel = (await admin.api('POST', '/api/admin/spaces', { kind: 'channel', name: 'News', membersCanPost: true, everyoneJoins: true })).space;
  assert.equal(channel.membersCanPost, false);
  await fails(post(user, channel.id, 'spam'), 'cannot_post');
  await fails(admin.api('DELETE', '/api/admin/spaces/' + channel.id), 'not_owner');
});

test('someone removed from a group cannot read, rejoin or post until let back in', async () => {
  const x = await new Device(s).register('trouble');
  const main = await space(x, 'Main Group');
  const p = await post(admin, main.id, 'members only');
  await admin.api('PUT', `/api/admin/spaces/${main.id}/bans/${x.me.id}`);
  assert.equal(await space(x, 'Main Group'), undefined);
  await fails(x.api('POST', `/api/spaces/${main.id}/join`), 'not_found');
  await fails(x.api('GET', `/api/spaces/${main.id}/posts`), 'not_found');
  await fails(x.api('GET', '/api/posts/' + p.id), 'not_found');
  await fails(x.api('PUT', `/api/posts/${p.id}/reaction`, { emoji: '👍' }), 'not_found');
  await owner.api('PATCH', '/api/admin/spaces/' + main.id, { everyoneJoins: true });
  assert.equal(await space(x, 'Main Group'), undefined, 'saving the group must not bring them back');
  await fails(admin.api('PUT', `/api/admin/spaces/${main.id}/bans/${owner.me.id}`), 'is_admin');
  await admin.api('DELETE', `/api/admin/spaces/${main.id}/bans/${x.me.id}`);
  assert.equal((await space(x, 'Main Group')).joined, true);
});

test('admin actions are logged', async () => {
  const { log } = await owner.api('GET', '/api/admin/log');
  for (const wanted of ['made admin:', 'removed @trouble', 'deleted a post', 'opened the admin panel']) assert.ok(log.some((l: any) => l.action === wanted), wanted);
});

test('lists belong to one person', async () => {
  const c = await user.chatWith(admin);
  const { lists } = await user.api('POST', '/api/lists', { name: 'Sellers' });
  assert.deepEqual((await user.api('PUT', `/api/lists/${lists[0].id}/chats/${c.id}`)).lists[0].chats, [c.id]);
  assert.deepEqual((await admin.api('GET', '/api/lists')).lists, []);
  await fails(admin.api('PUT', `/api/lists/${lists[0].id}/chats/${c.id}`), 'not_found');
  const theirs = await owner.chatWith(admin);
  await fails(user.api('PUT', `/api/lists/${lists[0].id}/chats/${theirs.id}`), 'not_found');
  assert.deepEqual((await user.api('DELETE', '/api/lists/' + lists[0].id)).lists, []);
});

test('reactions and deletions in private chats stay silent, and only the sender can erase', async () => {
  const a = await (await new Device(s).register('quiet_a')).keys(), b = await (await new Device(s).register('quiet_b')).keys();
  const c = await a.chatWith(b);
  const m = await a.say(c.id, [b], 'oops');
  const quiet = async (d: Device, to: Device, erases: string) => {
    const clientId = randomUUID();
    const sealed = await d.crypto.encrypt(c.id, [to.me.id], { v: 1, cid: clientId, from: d.me.id, text: '' });
    return d.api('POST', `/api/conversations/${c.id}/messages`, { clientId, ...sealed, silent: true, erases });
  };
  await quiet(b, a, m.clientId);
  const stored = async () => (await s.db.query('SELECT ciphertext FROM messages WHERE id = $1', [m.id])).rows[0].ciphertext;
  assert.ok(!(await stored()).erased, 'someone else cannot erase it');
  await quiet(a, b, m.clientId);
  assert.deepEqual(await stored(), { erased: true });
  assert.equal((await b.api('GET', '/api/conversations')).conversations[0].unread, 0, 'silent messages never count as unread');
});
