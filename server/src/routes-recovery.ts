import type { FastifyInstance } from 'fastify';
import type { Db } from './db.ts';
import { tx } from './db.ts';
import { AppError, notFound } from './errors.ts';
import type { Hub } from './hub.ts';
import { hit, throttle } from './limits.ts';
import { logAdmin, requireOwner } from './roles.ts';
import { memberIds } from './routes-chat.ts';
import { logEvent } from './sessions.ts';

export const keepDays = 180;
const perPerson = 20_000_000; // bytes
const uuid = { type: 'string', format: 'uuid' };
const params = { type: 'object', properties: { id: uuid } };
const text = (maxLength: number, minLength = 1) => ({ type: 'string', minLength, maxLength });
const body = (properties: Record<string, object>, required = Object.keys(properties)) => ({ type: 'object', additionalProperties: false, properties, required });
const packetColumns = `id, conversation_id AS "conversationId", vault_id AS "vaultId", to_seq AS "toSeq", count, iv, key, encode(data, 'base64') AS data, created_at AS "createdAt"`;

/** For every user: storing locked packets and asking for them back. */
export function recoveryRoutes(app: FastifyInstance, db: Db, hub: Hub) {
  const latest = async (userId: string) => (await db.query('SELECT id, status, note, created_at AS "createdAt" FROM recoveries WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1', [userId])).rows[0] ?? null;

  app.get('/api/backup', async (req) => {
    const vault = (await db.query('SELECT id, public_key AS "publicKey" FROM vaults WHERE retired_at IS NULL')).rows[0] ?? null;
    const { rows } = await db.query('SELECT conversation_id AS id, max(to_seq) AS seq FROM backups WHERE user_id = $1 AND vault_id = $2 GROUP BY conversation_id', [req.auth.userId, vault?.id ?? null]);
    return { vault, keepDays, covered: Object.fromEntries(rows.map((r) => [r.id, r.seq])) };
  });
  app.post('/api/backup', { bodyLimit: 400_000, schema: { body: body({ vaultId: uuid, conversationId: uuid, toSeq: { type: 'integer', minimum: 0 }, count: { type: 'integer', minimum: 1, maximum: 1000 }, iv: text(40), key: text(1000), data: text(380_000) }) } }, async (req) => {
    const b = req.body as { vaultId: string; conversationId: string; toSeq: number; count: number; iv: string; key: string; data: string };
    throttle('backup:' + req.auth.userId, 40, .5);
    await memberIds(db, b.conversationId, req.auth.userId);
    const used = (await db.query('SELECT coalesce(sum(length(data)), 0)::int AS n FROM backups WHERE user_id = $1', [req.auth.userId])).rows[0].n;
    if (used > perPerson) throw new AppError(413, 'backup_full', 'The backup is full.');
    const done = await db.query(
      "INSERT INTO backups (user_id, conversation_id, vault_id, to_seq, count, iv, key, data) SELECT $1, $2, id, $4, $5, $6, $7, decode($8, 'base64') FROM vaults WHERE id = $3 AND retired_at IS NULL",
      [req.auth.userId, b.conversationId, b.vaultId, b.toSeq, b.count, b.iv, b.key, b.data]);
    if (!done.rowCount) throw new AppError(409, 'vault_changed', 'The backup key changed.');
    return {};
  });

  app.get('/api/recovery', async (req) => ({
    request: await latest(req.auth.userId),
    packets: (await db.query('SELECT count(*)::int AS n FROM backups WHERE user_id = $1', [req.auth.userId])).rows[0].n,
  }));
  app.post('/api/recovery', { schema: { body: body({ reason: text(300, 3) }) } }, async (req) => {
    await hit(db, 'recovery:' + req.auth.userId, 5, 86400);
    const made = await db.query("INSERT INTO recoveries (user_id, reason) VALUES ($1, $2) ON CONFLICT DO NOTHING", [req.auth.userId, (req.body as { reason: string }).reason.trim()]);
    if (made.rowCount) {
      await logEvent(db, req, req.auth.userId, 'recovery_asked');
      hub.send((await db.query("SELECT id FROM users WHERE role <> 'member'")).rows.map((r) => r.id), { t: 'recovery' });
    }
    return { request: await latest(req.auth.userId) };
  });
  /** The locked packets, once an admin has approved. They still need the code the admin gives. */
  app.get('/api/recovery/packets', async (req) => {
    const r = (await db.query("SELECT salt, keys FROM recoveries WHERE user_id = $1 AND status = 'approved'", [req.auth.userId])).rows[0];
    if (!r) throw notFound();
    const { rows } = await db.query(`SELECT ${packetColumns} FROM backups WHERE user_id = $1 AND id = ANY($2) ORDER BY created_at`, [req.auth.userId, Object.keys(r.keys)]);
    return { salt: r.salt, packets: rows.map(({ key: _key, ...p }) => ({ ...p, locked: r.keys[p.id] })) };
  });
  app.post('/api/recovery/done', async (req) => {
    await db.query("UPDATE recoveries SET status = 'done', keys = NULL, salt = NULL WHERE user_id = $1 AND status = 'approved'", [req.auth.userId]);
    await logEvent(db, req, req.auth.userId, 'chats_recovered');
    return {};
  });
}

/** Inside the admin panel, so an open panel is already required. */
export function adminRecoveryRoutes(app: FastifyInstance, db: Db, hub: Hub) {
  const id = (req: { params: unknown }) => (req.params as { id: string }).id;
  const pending = async (requestId: string) => {
    const r = (await db.query("SELECT r.id, r.user_id, u.username FROM recoveries r JOIN users u ON u.id = r.user_id WHERE r.id = $1 AND r.status = 'pending'", [requestId])).rows[0];
    if (!r) throw notFound();
    return r;
  };
  app.get('/api/admin/vault', async () => ({ vault: (await db.query('SELECT id, public_key AS "publicKey", locked_key AS "lockedKey", created_at AS "createdAt" FROM vaults WHERE retired_at IS NULL')).rows[0] ?? null }));
  app.post('/api/admin/vault', { schema: { body: body({ publicKey: text(2000), lockedKey: { type: 'object', additionalProperties: false, required: ['salt', 'iv', 'data'], properties: { salt: text(60), iv: text(40), data: text(6000) } }, replace: { type: 'boolean' } }) } }, async (req) => {
    requireOwner(req.auth);
    const b = req.body as { publicKey: string; lockedKey: object; replace: boolean };
    await tx(db, async (q) => {
      const old = (await q.query('SELECT id FROM vaults WHERE retired_at IS NULL FOR UPDATE')).rows[0];
      if (old && !b.replace) throw new AppError(409, 'vault_exists', 'Chat backup is already set up.');
      // Without its code an old vault can never be opened again, so its packets go too.
      if (old) await q.query('DELETE FROM vaults WHERE id = $1', [old.id]);
      await q.query('INSERT INTO vaults (public_key, locked_key, created_by) VALUES ($1,$2,$3)', [b.publicKey, b.lockedKey, req.auth.userId]);
      await logAdmin(q, req.auth, old ? 'replaced the backup code' : 'set up chat backup');
    });
    hub.sendAll({ t: 'backup' });
    return {};
  });

  app.get('/api/admin/recoveries', async () => ({
    requests: (await db.query(
      `SELECT r.id, r.reason, r.status, r.note, r.created_at AS "createdAt", r.decided_at AS "decidedAt", a.display_name AS "decidedBy",
         json_build_object('id', u.id, 'username', u.username, 'displayName', u.display_name, 'memberId', u.member_id, 'createdAt', u.created_at, 'photo', (SELECT id FROM photos WHERE user_id = u.id)) AS "user",
         (SELECT count(*)::int FROM backups WHERE user_id = u.id) AS packets, (SELECT coalesce(sum(count), 0)::int FROM backups WHERE user_id = u.id) AS messages
       FROM recoveries r JOIN users u ON u.id = r.user_id LEFT JOIN users a ON a.id = r.decided_by ORDER BY r.status = 'pending' DESC, r.created_at DESC LIMIT 100`)).rows,
  }));
  /** Packets can be fetched only while that person is asking for them, and they are told. */
  app.post('/api/admin/recoveries/:id/open', { schema: { params } }, async (req) => {
    const r = await pending(id(req));
    const { rows } = await db.query(`SELECT ${packetColumns} FROM backups WHERE user_id = $1 ORDER BY created_at`, [r.user_id]);
    const chats = (await db.query(
      `SELECT DISTINCT p.conversation_id AS id, u.display_name AS name, u.username, u.role, u.verified FROM backups b
       JOIN conversation_members p ON p.conversation_id = b.conversation_id AND p.user_id <> b.user_id JOIN users u ON u.id = p.user_id WHERE b.user_id = $1`, [r.user_id])).rows;
    await logAdmin(db, req.auth, 'opened the chat backup of', '@' + r.username);
    await db.query("INSERT INTO security_events (user_id, type) VALUES ($1, 'backup_opened')", [r.user_id]);
    return { userId: r.user_id, packets: rows, chats };
  });
  app.post('/api/admin/recoveries/:id/approve', { bodyLimit: 2_000_000, schema: { params, body: body({ salt: text(60), keys: { type: 'object', additionalProperties: body({ iv: text(40), data: text(200) }) } }) } }, async (req) => {
    const r = await pending(id(req));
    const b = req.body as { salt: string; keys: object };
    await db.query("UPDATE recoveries SET status = 'approved', salt = $2, keys = $3, decided_by = $4, decided_at = now() WHERE id = $1 AND status = 'pending'", [r.id, b.salt, b.keys, req.auth.userId]);
    await logAdmin(db, req.auth, 'approved chat recovery for', '@' + r.username);
    hub.send([r.user_id], { t: 'recovery' });
    return {};
  });
  app.post('/api/admin/recoveries/:id/refuse', { schema: { params, body: body({ note: text(300, 0) }) } }, async (req) => {
    const r = await pending(id(req));
    await db.query("UPDATE recoveries SET status = 'refused', note = $2, decided_by = $3, decided_at = now() WHERE id = $1 AND status = 'pending'", [r.id, (req.body as { note: string }).note.trim(), req.auth.userId]);
    await logAdmin(db, req.auth, 'refused chat recovery for', '@' + r.username);
    hub.send([r.user_id], { t: 'recovery' });
    return {};
  });
}
