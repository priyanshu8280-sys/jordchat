import type { FastifyInstance } from 'fastify';
import type { Db, Q } from './db.ts';
import { tx } from './db.ts';
import { AppError, notFound } from './errors.ts';
import type { Hub } from './hub.ts';
import { hit, throttle } from './limits.ts';
import { mayChat, memberChats } from './settings.ts';

const uuid = { type: 'string', format: 'uuid' };
const params = { type: 'object', properties: { id: uuid } };

/** The one gate for every chat action. Not being a member looks the same as the chat not existing. */
export async function memberIds(q: Q, conversationId: string, userId: string): Promise<string[]> {
  const { rows } = await q.query('SELECT user_id FROM conversation_members WHERE conversation_id = $1', [conversationId]);
  const ids = rows.map((r) => r.user_id as string);
  if (!ids.includes(userId)) throw notFound();
  return ids;
}

const blockedBetween = async (q: Q, me: string, others: string[]) =>
  Boolean((await q.query('SELECT 1 FROM blocks WHERE (blocker_id = $1 AND blocked_id = ANY($2)) OR (blocked_id = $1 AND blocker_id = ANY($2))', [me, others])).rowCount);

const messageColumns = 'id, conversation_id AS "conversationId", seq, sender_id AS "senderId", client_id AS "clientId", ciphertext, silent, created_at AS "createdAt"';

export function chatRoutes(app: FastifyInstance, db: Db, hub: Hub) {
  const list = async (userId: string, only?: string) => {
    const { rows } = await db.query(
      `SELECT c.id, c.last_seq AS "lastSeq", c.created_at AS "createdAt", m.muted, m.read_seq AS "readSeq",
         m.delivered_seq AS "deliveredSeq", p.read_seq AS "peerReadSeq", p.delivered_seq AS "peerDeliveredSeq",
         (SELECT count(*)::int FROM messages x WHERE x.conversation_id = c.id AND x.seq > m.read_seq AND x.sender_id <> $1 AND NOT x.silent) AS unread,
         u.id AS "peerId", u.username, u.display_name AS "displayName", u.bio, u.verified, u.role, u.show_presence, u.last_seen_at, (SELECT id FROM photos WHERE user_id = u.id) AS photo,
         EXISTS (SELECT 1 FROM blocks WHERE blocker_id = $1 AND blocked_id = u.id) AS blocked,
         EXISTS (SELECT 1 FROM blocks WHERE blocker_id = u.id AND blocked_id = $1) AS blocked_me,
         (SELECT row_to_json(l) FROM (SELECT ${messageColumns} FROM messages WHERE conversation_id = c.id ORDER BY seq DESC LIMIT 1) l) AS last
       FROM conversation_members m JOIN conversations c ON c.id = m.conversation_id
       JOIN conversation_members p ON p.conversation_id = c.id AND p.user_id <> $1 JOIN users u ON u.id = p.user_id
       WHERE m.user_id = $1 AND ($2::uuid IS NULL OR c.id = $2) AND (c.last_seq > 0 OR c.created_by = $1)
       ORDER BY coalesce(c.last_message_at, c.created_at) DESC LIMIT 500`, [userId, only ?? null]);
    return rows.map(({ peerId, username, displayName, bio, verified, show_presence, last_seen_at, blocked, blocked_me, photo, role, ...c }) => {
      const visible = show_presence && !blocked && !blocked_me;
      return { ...c, peer: { id: peerId, username, displayName, bio, verified, admin: role !== 'member', blocked, photo: blocked_me ? null : photo, online: visible && hub.online(peerId), lastSeenAt: visible ? last_seen_at : null } };
    });
  };

  app.get('/api/users/search', { schema: { querystring: { type: 'object', properties: { q: { type: 'string', minLength: 3, maxLength: 20 } }, required: ['q'] } } }, async (req) => {
    throttle('search:' + req.auth.userId, 20, 1);
    const q = (req.query as { q: string }).q.toLowerCase().replace(/^@/, '').replace(/[^a-z0-9_]/g, '');
    if (q.length < 3) return { users: [] };
    // Members find only admins and trusted people, unless the owner allows member chats.
    const everyone = req.auth.role !== 'member' || req.auth.verified || (await memberChats(db));
    const { rows } = await db.query(
      `SELECT id, username, display_name AS "displayName", verified, role <> 'member' AS admin, (SELECT id FROM photos WHERE user_id = u.id) AS photo FROM users u
       WHERE username LIKE $1 AND id <> $2 AND status = 'active' AND ($4 OR role <> 'member' OR verified) AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocker_id = u.id AND blocked_id = $2)
       ORDER BY username = $3 DESC, verified DESC, username LIMIT 10`, [q.replaceAll('_', '\\_') + '%', req.auth.userId, q, everyone]);
    return { users: rows };
  });

  app.get('/api/conversations', async (req) => ({ conversations: await list(req.auth.userId) }));
  app.get('/api/conversations/:id', { schema: { params } }, async (req) => {
    const [conversation] = await list(req.auth.userId, (req.params as { id: string }).id);
    if (!conversation) throw notFound();
    return { conversation };
  });

  /** Who the other person is. Admins see every group they are in and their member ID, members only the groups both share. */
  app.get('/api/conversations/:id/about', { schema: { params } }, async (req) => {
    const { userId, role } = req.auth;
    const other = (await memberIds(db, (req.params as { id: string }).id, userId)).find((x) => x !== userId)!;
    const { rows } = await db.query(
      `SELECT u.created_at AS "joinedAt", CASE WHEN $3 THEN u.member_id END AS "memberId",
         coalesce((SELECT json_agg(json_build_object('id', s.id, 'name', s.name, 'kind', s.kind, 'photo', s.photo_id) ORDER BY s.position) FROM spaces s JOIN space_members m ON m.space_id = s.id AND m.user_id = u.id
           WHERE s.archived_at IS NULL AND ($3 OR EXISTS (SELECT 1 FROM space_members WHERE space_id = s.id AND user_id = $2))), '[]') AS groups
       FROM users u WHERE u.id = $1`, [other, userId, role !== 'member']);
    return { about: rows[0] };
  });

  app.post('/api/conversations', { schema: { body: { type: 'object', properties: { userId: uuid }, required: ['userId'] } } }, async (req) => {
    const me = req.auth.userId;
    const other = (req.body as { userId: string }).userId;
    if (other === me) throw new AppError(400, 'self', 'You cannot chat with yourself.');
    const key = [me, other].sort().join(':');
    let id = (await db.query('SELECT id FROM conversations WHERE direct_key = $1', [key])).rows[0]?.id;
    if (!id) {
      const target = await db.query("SELECT 1 FROM users WHERE id = $1 AND status = 'active'", [other]);
      if (!target.rowCount || (await blockedBetween(db, me, [other])) || !(await mayChat(db, req.auth, [other]))) throw notFound();
      await hit(db, 'new-chat:' + me, req.auth.verified ? 500 : req.auth.accountAgeDays < 7 ? 20 : 60, 86400);
      id = await tx(db, async (q) => {
        const made = (await q.query('INSERT INTO conversations (direct_key, created_by) VALUES ($1,$2) ON CONFLICT (direct_key) DO NOTHING RETURNING id', [key, me])).rows[0];
        if (!made) return (await q.query('SELECT id FROM conversations WHERE direct_key = $1', [key])).rows[0].id;
        await q.query('INSERT INTO conversation_members (conversation_id, user_id) SELECT $1, unnest($2::uuid[])', [made.id, [me, other]]);
        return made.id;
      });
    }
    // An empty chat stays hidden from the other person, so show it to whoever opens it.
    await db.query('UPDATE conversations SET created_by = $2 WHERE id = $1 AND last_seq = 0', [id, me]);
    return { conversation: (await list(me, id))[0] };
  });

  app.get('/api/conversations/:id/messages', { schema: { params, querystring: { type: 'object', properties: { before: { type: 'integer' }, after: { type: 'integer' }, limit: { type: 'integer', minimum: 1, maximum: 200, default: 50 } } } } }, async (req) => {
    const { id } = req.params as { id: string };
    const { before, after, limit } = req.query as { before?: number; after?: number; limit: number };
    await memberIds(db, id, req.auth.userId);
    const forward = after !== undefined;
    const { rows } = await db.query(
      `SELECT ${messageColumns} FROM messages WHERE conversation_id = $1 AND seq ${forward ? '>' : '<'} $2 ORDER BY seq ${forward ? 'ASC' : 'DESC'} LIMIT $3`,
      [id, forward ? after : before ?? Number.MAX_SAFE_INTEGER, limit]);
    return { messages: forward ? rows : rows.reverse() };
  });

  app.post('/api/conversations/:id/messages', {
    bodyLimit: 260_000,
    schema: { params, body: { type: 'object', additionalProperties: false, required: ['clientId', 'devices', 'ciphertext'], properties: {
      clientId: uuid,
      silent: { type: 'boolean' },
      erases: uuid,
      devices: { type: 'array', maxItems: 200, items: { type: 'string', maxLength: 40 } },
      ciphertext: { type: 'object', additionalProperties: false, required: ['algorithm', 'ciphertext', 'session_id'], properties: {
        algorithm: { const: 'm.megolm.v1.aes-sha2' }, ciphertext: { type: 'string', maxLength: 240_000 }, session_id: { type: 'string', maxLength: 100 },
        sender_key: { type: 'string', maxLength: 100 }, device_id: { type: 'string', maxLength: 100 } } } } } },
  }, async (req) => {
    const { id } = req.params as { id: string };
    const { userId, sessionId, deviceId } = req.auth;
    const b = req.body as { clientId: string; devices: string[]; ciphertext: object; silent?: boolean; erases?: string };
    throttle('send:' + userId, 40, 3);
    const members = await memberIds(db, id, userId);
    const others = members.filter((m) => m !== userId);
    const result = await tx(db, async (q) => {
      // Locking the chat gives every message its own number, in order.
      await q.query('SELECT 1 FROM conversations WHERE id = $1 FOR UPDATE', [id]);
      const existing = (await q.query(`SELECT ${messageColumns} FROM messages WHERE conversation_id = $1 AND sender_id = $2 AND client_id = $3`, [id, userId, b.clientId])).rows[0];
      if (existing) return { message: existing, isNew: false };
      if (await blockedBetween(q, userId, others)) throw new AppError(403, 'cannot_send', 'You cannot send messages in this chat.');
      if (!(await mayChat(q, req.auth, others))) throw new AppError(403, 'admins_only', 'Members can only message admins and trusted people.');
      const devices = (await q.query('SELECT user_id, device_id FROM device_keys WHERE user_id = ANY($1) AND device_id <> $2', [members, deviceId])).rows;
      if (!devices.some((d) => others.includes(d.user_id))) throw new AppError(409, 'no_devices', 'They are not signed in on any device yet.');
      // The sender must have encrypted for exactly the devices that exist now.
      const wrong = devices.filter((d) => !b.devices.includes(d.device_id)).map((d) => d.user_id);
      if (wrong.length || b.devices.some((d) => !devices.some((x) => x.device_id === d)))
        throw new AppError(409, 'devices_changed', 'Devices changed.', { users: wrong.length ? wrong : members });
      const { rows } = await q.query(
        `WITH c AS (UPDATE conversations SET last_seq = last_seq + 1, last_message_at = CASE WHEN $5 THEN last_message_at ELSE now() END WHERE id = $1 RETURNING last_seq)
         INSERT INTO messages (conversation_id, seq, sender_id, client_id, ciphertext, silent) SELECT $1, last_seq, $2, $3, $4, $5 FROM c RETURNING ${messageColumns}`,
        [id, userId, b.clientId, b.ciphertext, b.silent ?? false]);
      // Deleting for everyone also removes the locked copy kept here. Only your own messages can be erased.
      if (b.erases) await q.query(`UPDATE messages SET ciphertext = '{"erased": true}' WHERE conversation_id = $1 AND sender_id = $2 AND client_id = $3`, [id, userId, b.erases]);
      await q.query('UPDATE conversation_members SET read_seq = $3, delivered_seq = $3 WHERE conversation_id = $1 AND user_id = $2', [id, userId, rows[0].seq]);
      return { message: rows[0], isNew: true };
    });
    if (result.isNew) hub.send(members, { t: 'message', message: result.message }, sessionId);
    return { message: result.message };
  });

  app.post('/api/conversations/:id/receipts', { schema: { params, body: { type: 'object', additionalProperties: false, properties: { delivered: { type: 'integer', minimum: 0 }, read: { type: 'integer', minimum: 0 } } } } }, async (req) => {
    const { id } = req.params as { id: string };
    const { delivered = 0, read = 0 } = req.body as { delivered?: number; read?: number };
    throttle('receipt:' + req.auth.userId, 100, 10);
    const members = await memberIds(db, id, req.auth.userId);
    // Receipts only move forward and never past the newest message.
    const { rows } = await db.query(
      `UPDATE conversation_members m SET read_seq = greatest(m.read_seq, least($4, c.last_seq)), delivered_seq = greatest(m.delivered_seq, least(greatest($3, $4), c.last_seq))
       FROM conversations c WHERE c.id = $1 AND m.conversation_id = $1 AND m.user_id = $2
         AND (m.read_seq < least($4, c.last_seq) OR m.delivered_seq < least(greatest($3, $4), c.last_seq))
       RETURNING m.read_seq AS read, m.delivered_seq AS delivered`, [id, req.auth.userId, delivered, read]);
    if (rows[0]) hub.send(members, { t: 'receipt', conversationId: id, userId: req.auth.userId, ...rows[0] }, req.auth.sessionId);
    return {};
  });

  app.put('/api/conversations/:id/mute', { schema: { params, body: { type: 'object', additionalProperties: false, properties: { muted: { type: 'boolean' } }, required: ['muted'] } } }, async (req) => {
    const { id } = req.params as { id: string };
    await memberIds(db, id, req.auth.userId);
    await db.query('UPDATE conversation_members SET muted = $3 WHERE conversation_id = $1 AND user_id = $2', [id, req.auth.userId, (req.body as { muted: boolean }).muted]);
    hub.send([req.auth.userId], { t: 'chats' }, req.auth.sessionId);
    return {};
  });

  // Lists: a person's own way of sorting chats, such as "Buyers".
  const listsOf = async (userId: string) => (await db.query(
    `SELECT l.id, l.name, coalesce((SELECT json_agg(conversation_id) FROM chat_list_items WHERE list_id = l.id), '[]') AS chats FROM chat_lists l WHERE l.user_id = $1 ORDER BY l.created_at`, [userId])).rows;
  const ownList = async (listId: string, userId: string) => { if (!(await db.query('SELECT 1 FROM chat_lists WHERE id = $1 AND user_id = $2', [listId, userId])).rowCount) throw notFound(); };
  const changed = async (req: { auth: { userId: string; sessionId: string } }) => { hub.send([req.auth.userId], { t: 'lists' }, req.auth.sessionId); return { lists: await listsOf(req.auth.userId) }; };
  const itemParams = { type: 'object', properties: { id: uuid, chat: uuid } };
  app.get('/api/lists', async (req) => ({ lists: await listsOf(req.auth.userId) }));
  app.post('/api/lists', { schema: { body: { type: 'object', additionalProperties: false, properties: { name: { type: 'string', minLength: 1, maxLength: 24 } }, required: ['name'] } } }, async (req) => {
    const name = (req.body as { name: string }).name.replace(/\s+/g, ' ').trim();
    if (!name) throw new AppError(400, 'empty', 'Give the list a name.');
    if ((await listsOf(req.auth.userId)).length >= 20) throw new AppError(400, 'too_many_lists', 'You can have up to 20 lists.');
    await db.query('INSERT INTO chat_lists (user_id, name) VALUES ($1,$2) ON CONFLICT DO NOTHING', [req.auth.userId, name]);
    return changed(req);
  });
  app.delete('/api/lists/:id', { schema: { params } }, async (req) => {
    await db.query('DELETE FROM chat_lists WHERE id = $1 AND user_id = $2', [(req.params as { id: string }).id, req.auth.userId]);
    return changed(req);
  });
  app.put('/api/lists/:id/chats/:chat', { schema: { params: itemParams } }, async (req) => {
    const p = req.params as { id: string; chat: string };
    await ownList(p.id, req.auth.userId);
    await memberIds(db, p.chat, req.auth.userId);
    await db.query('INSERT INTO chat_list_items (list_id, conversation_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [p.id, p.chat]);
    return changed(req);
  });
  app.delete('/api/lists/:id/chats/:chat', { schema: { params: itemParams } }, async (req) => {
    const p = req.params as { id: string; chat: string };
    await ownList(p.id, req.auth.userId);
    await db.query('DELETE FROM chat_list_items WHERE list_id = $1 AND conversation_id = $2', [p.id, p.chat]);
    return changed(req);
  });

  app.put('/api/blocks/:id', { schema: { params } }, async (req) => {
    const { id } = req.params as { id: string };
    if (id === req.auth.userId) throw notFound();
    const done = await db.query('INSERT INTO blocks (blocker_id, blocked_id) SELECT $1, id FROM users WHERE id = $2 ON CONFLICT DO NOTHING', [req.auth.userId, id]);
    if (done.rowCount) hub.send([req.auth.userId, id], { t: 'chats' });
    return {};
  });
  app.delete('/api/blocks/:id', { schema: { params } }, async (req) => {
    const { id } = req.params as { id: string };
    await db.query('DELETE FROM blocks WHERE blocker_id = $1 AND blocked_id = $2', [req.auth.userId, id]);
    hub.send([req.auth.userId, id], { t: 'chats' });
    return {};
  });
}
