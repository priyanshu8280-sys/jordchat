import type { FastifyInstance } from 'fastify';
import type { Db } from './db.ts';
import { tx } from './db.ts';
import { AppError } from './errors.ts';
import type { Hub } from './hub.ts';
import { throttle } from './limits.ts';

// The encryption library names people "@<id>:jordchat".
const mx = (id: string) => `@${id}:jordchat`;
const unmx = (name: string) => /^@([0-9a-f-]{36}):jordchat$/.exec(name)?.[1];

/** Carries public keys and sealed key messages between devices. It cannot open any of them. */
export function keyRoutes(app: FastifyInstance, db: Db, hub: Hub) {
  /** Keeps only the caller and people they share a chat with. */
  const reachable = async (userId: string, wanted: string[]) => {
    const { rows } = await db.query(
      `SELECT DISTINCT b.user_id FROM conversation_members a JOIN conversation_members b USING (conversation_id)
       WHERE a.user_id = $1 AND b.user_id = ANY($2::uuid[]) UNION SELECT $1::uuid WHERE $1 = ANY($2::uuid[])`, [userId, wanted]);
    return rows.map((r) => r.user_id as string);
  };
  const counts = async (sessionId: string) => {
    const { rows } = await db.query(
      'SELECT count(*) FILTER (WHERE NOT fallback)::int AS n, bool_or(fallback AND NOT used) AS spare FROM one_time_keys WHERE session_id = $1', [sessionId]);
    return { oneTimeKeys: rows[0].n as number, fallbackUnused: Boolean(rows[0].spare) };
  };

  app.addHook('preHandler', async (req) => throttle('keys:' + req.auth.sessionId, 80, 10));

  app.post('/api/keys/upload', { bodyLimit: 200_000 }, async (req) => {
    const { userId, sessionId, deviceId } = req.auth;
    const b = (req.body ?? {}) as { device_keys?: any; one_time_keys?: Record<string, object>; fallback_keys?: Record<string, object> };
    let isNew = false;
    await tx(db, async (q) => {
      if (b.device_keys) {
        const k = b.device_keys;
        if (k.user_id !== mx(userId) || k.device_id !== deviceId || !k.keys?.[`ed25519:${deviceId}`] || !k.keys?.[`curve25519:${deviceId}`])
          throw new AppError(400, 'bad_keys', 'These keys do not belong to this device.');
        const before = (await q.query('SELECT keys FROM device_keys WHERE session_id = $1 FOR UPDATE', [sessionId])).rows[0]?.keys;
        if (before && before.keys[`ed25519:${deviceId}`] !== k.keys[`ed25519:${deviceId}`])
          throw new AppError(409, 'keys_exist', 'This device already has different keys.');
        isNew = !before;
        await q.query('INSERT INTO device_keys (session_id, user_id, device_id, keys) VALUES ($1,$2,$3,$4) ON CONFLICT (session_id) DO UPDATE SET keys = EXCLUDED.keys', [sessionId, userId, deviceId, k]);
      }
      const oneTime = Object.entries(b.one_time_keys ?? {});
      if (oneTime.length > 100 || (await counts(sessionId)).oneTimeKeys + oneTime.length > 200) throw new AppError(400, 'too_many_keys', 'Too many keys.');
      for (const [id, key] of oneTime)
        await q.query('INSERT INTO one_time_keys (session_id, key_id, key) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [sessionId, id, key]);
      for (const [id, key] of Object.entries(b.fallback_keys ?? {}).slice(0, 1)) {
        await q.query('DELETE FROM one_time_keys WHERE session_id = $1 AND fallback', [sessionId]);
        await q.query('INSERT INTO one_time_keys (session_id, key_id, key, fallback) VALUES ($1,$2,$3,true) ON CONFLICT DO NOTHING', [sessionId, id, key]);
      }
    });
    if (isNew) {
      // People with a message waiting for this person can now send it.
      const peers = await db.query('SELECT DISTINCT b.user_id FROM conversation_members a JOIN conversation_members b USING (conversation_id) WHERE a.user_id = $1', [userId]);
      hub.send(peers.rows.map((r) => r.user_id), { t: 'devices', user: userId }, sessionId);
    }
    return { one_time_key_counts: { signed_curve25519: (await counts(sessionId)).oneTimeKeys } };
  });

  app.post('/api/keys/query', async (req) => {
    const asked = Object.keys((req.body as any)?.device_keys ?? {}).slice(0, 100);
    const ids = await reachable(req.auth.userId, asked.flatMap((n) => unmx(n) ?? []));
    const device_keys: Record<string, Record<string, object>> = Object.fromEntries(ids.map((id) => [mx(id), {}]));
    const { rows } = await db.query('SELECT user_id, device_id, keys FROM device_keys WHERE user_id = ANY($1)', [ids]);
    for (const r of rows) device_keys[mx(r.user_id)]![r.device_id] = r.keys;
    return { device_keys, failures: {}, master_keys: {}, self_signing_keys: {}, user_signing_keys: {} };
  });

  app.post('/api/keys/claim', async (req) => {
    const asked = Object.entries(((req.body as any)?.one_time_keys ?? {}) as Record<string, object>).slice(0, 100);
    const ids = new Set(await reachable(req.auth.userId, asked.flatMap(([n]) => unmx(n) ?? [])));
    const one_time_keys: Record<string, Record<string, object>> = {};
    for (const [name, devices] of asked) {
      const userId = unmx(name);
      if (!userId || !ids.has(userId)) continue;
      for (const deviceId of Object.keys(devices).slice(0, 50)) {
        const session = 'SELECT session_id FROM device_keys WHERE user_id = $1 AND device_id = $2';
        const taken = (await db.query(
          `DELETE FROM one_time_keys WHERE (session_id, key_id) = (SELECT session_id, key_id FROM one_time_keys
             WHERE session_id = (${session}) AND NOT fallback ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING session_id, key_id, key`, [userId, deviceId])).rows[0]
          ?? (await db.query(`UPDATE one_time_keys SET used = true WHERE session_id = (${session}) AND fallback RETURNING session_id, key_id, key`, [userId, deviceId])).rows[0];
        if (!taken) continue;
        (one_time_keys[name] ??= {})[deviceId] = { [taken.key_id]: taken.key };
        hub.sendToSession(userId, taken.session_id, { t: 'to_device' }); // it may need to add more keys
      }
    }
    return { one_time_keys, failures: {} };
  });

  app.put('/api/to-device/:type/:txn', { bodyLimit: 1_000_000, schema: { params: { type: 'object', properties: { type: { enum: ['m.room.encrypted', 'm.room_key.withheld'] }, txn: { type: 'string', maxLength: 100 } } } } }, async (req) => {
    const { type, txn } = req.params as { type: string; txn: string };
    const messages = Object.entries(((req.body as any)?.messages ?? {}) as Record<string, Record<string, object>>);
    const ids = new Set(await reachable(req.auth.userId, messages.flatMap(([n]) => unmx(n) ?? [])));
    for (const [name, devices] of messages) {
      const userId = unmx(name);
      if (!userId || !ids.has(userId)) continue;
      for (const [deviceId, content] of Object.entries(devices).slice(0, 50)) {
        const { rows } = await db.query(
          `INSERT INTO to_device (session_id, sender_session_id, sender_id, txn_id, type, content)
           SELECT session_id, $3, $4, $5, $6, $7 FROM device_keys WHERE user_id = $1 AND device_id = $2 ON CONFLICT DO NOTHING RETURNING session_id`,
          [userId, deviceId, req.auth.sessionId, req.auth.userId, txn, type, content]);
        if (rows[0]) hub.sendToSession(userId, rows[0].session_id, { t: 'to_device' });
      }
    }
    return {};
  });

  app.get('/api/to-device', async (req) => {
    const { rows } = await db.query('SELECT id, sender_id, type, content FROM to_device WHERE session_id = $1 ORDER BY id LIMIT 200', [req.auth.sessionId]);
    return { upTo: rows.at(-1)?.id ?? 0, more: rows.length === 200, events: rows.map((r) => ({ type: r.type, sender: mx(r.sender_id), content: r.content })), ...(await counts(req.auth.sessionId)) };
  });
  app.post('/api/to-device/ack', { schema: { body: { type: 'object', properties: { upTo: { type: 'integer' } }, required: ['upTo'] } } }, async (req) => {
    await db.query('DELETE FROM to_device WHERE session_id = $1 AND id <= $2', [req.auth.sessionId, (req.body as { upTo: number }).upTo]);
    return {};
  });
}
