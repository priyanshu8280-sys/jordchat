import { timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { config } from './config.ts';
import type { Db } from './db.ts';
import { tx } from './db.ts';
import { AppError, notFound } from './errors.ts';
import type { Hub } from './hub.ts';
import { hit } from './limits.ts';
import { digest } from './secrets.ts';

/**
 * First-time setup without a database tool. Works only while SETUP_CODE is set on the server,
 * so only someone who controls the hosting can use it. Removing the code switches it off.
 */
export function setupRoutes(app: FastifyInstance, db: Db, hub: Hub) {
  const on = () => config.setupCode.length >= 12;

  app.get('/api/setup', async (req) => {
    const other = (await db.query("SELECT 1 FROM users WHERE role = 'owner' AND id <> $1", [req.auth.userId])).rowCount;
    return { available: on() && !other };
  });

  app.post('/api/setup', { schema: { body: { type: 'object', additionalProperties: false, required: ['code', 'erase'], properties: { code: { type: 'string', maxLength: 200 }, erase: { type: 'boolean' } } } } }, async (req) => {
    if (!on()) throw notFound();
    const { userId } = req.auth;
    await hit(db, 'setup:' + userId, 5, 3600);
    await hit(db, 'setup-all', 30, 3600);
    const { code, erase } = req.body as { code: string; erase: boolean };
    if (!timingSafeEqual(digest(code.trim()), digest(config.setupCode))) throw new AppError(403, 'bad_code', 'That is not the setup code from Render.');
    await tx(db, async (q) => {
      if (erase) {
        for (const table of ['conversations', 'posts', 'post_photos', 'recoveries', 'chat_lists', 'admin_log', 'security_events', 'space_bans']) await q.query(`DELETE FROM ${table}`);
        await q.query('UPDATE spaces SET last_seq = 0, contact_id = NULL, photo_id = NULL');
        await q.query('UPDATE space_members SET read_seq = 0');
        await q.query('DELETE FROM users WHERE id <> $1', [userId]);
      }
      await q.query("UPDATE users SET role = 'owner', verified = true WHERE id = $1", [userId]);
      // The new owner receives "DM to admin" from the first group until someone else is chosen.
      await q.query("UPDATE spaces SET contact_id = $1 WHERE contact_id IS NULL AND id = (SELECT id FROM spaces WHERE kind = 'group' AND archived_at IS NULL ORDER BY pinned DESC, position, created_at LIMIT 1)", [userId]);
      await q.query('INSERT INTO admin_log (admin_id, action) VALUES ($1, $2)', [userId, erase ? 'became the owner and erased everything' : 'became the owner']);
    });
    if (erase) hub.closeOthers(userId);
    hub.sendAll({ t: 'spaces' });
    return {};
  });
}
