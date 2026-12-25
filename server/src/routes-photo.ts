import type { FastifyInstance } from 'fastify';
import type { Db } from './db.ts';
import { tx } from './db.ts';
import { AppError, notFound } from './errors.ts';
import type { Hub } from './hub.ts';
import { hit } from './limits.ts';
import { profile } from './routes-account.ts';

/** Reads the size from a JPEG's own headers. Returns null for anything that is not a plain JPEG. */
export function jpegSize(d: Buffer): { width: number; height: number } | null {
  if (d.length < 100 || d.readUInt16BE(0) !== 0xffd8 || d.readUInt16BE(d.length - 2) !== 0xffd9) return null;
  for (let at = 2; at + 9 < d.length;) {
    if (d[at] !== 0xff) return null;
    const marker = d[at + 1]!;
    if (marker >= 0xc0 && marker <= 0xc2) return { height: d.readUInt16BE(at + 5), width: d.readUInt16BE(at + 7) };
    if (marker === 0xda) return null;
    at += 2 + d.readUInt16BE(at + 2);
  }
  return null;
}

export function photoRoutes(app: FastifyInstance, db: Db, hub: Hub) {
  app.addContentTypeParser('image/jpeg', { parseAs: 'buffer', bodyLimit: 100_000 }, (_req, body, done) => done(null, body));

  const tellOthers = async (userId: string) => {
    const { rows } = await db.query('SELECT DISTINCT b.user_id FROM conversation_members a JOIN conversation_members b USING (conversation_id) WHERE a.user_id = $1', [userId]);
    hub.send([userId, ...rows.map((r) => r.user_id)], { t: 'chats' });
  };

  app.put('/api/me/photo', { bodyLimit: 100_000 }, async (req) => {
    const { userId } = req.auth;
    await hit(db, 'photo:' + userId, 20, 3600);
    const size = Buffer.isBuffer(req.body) ? jpegSize(req.body) : null;
    if (!size || size.width > 512 || size.height > 512 || size.width < 32 || size.height < 32) throw new AppError(400, 'bad_photo', 'That picture could not be used. Try another one.');
    await tx(db, async (q) => {
      // A new id each time, so every device fetches the new picture.
      await q.query('DELETE FROM photos WHERE user_id = $1', [userId]);
      await q.query('INSERT INTO photos (user_id, data) VALUES ($1, $2)', [userId, req.body]);
    });
    await tellOthers(userId);
    return { me: await profile(db, userId) };
  });

  app.delete('/api/me/photo', async (req) => {
    await db.query('DELETE FROM photos WHERE user_id = $1', [req.auth.userId]);
    await tellOthers(req.auth.userId);
    return { me: await profile(db, req.auth.userId) };
  });

  app.get('/api/photos/:id', { schema: { params: { type: 'object', properties: { id: { type: 'string', format: 'uuid' } } } } }, async (req, reply) => {
    const { rows } = await db.query(
      'SELECT data FROM photos p WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocker_id = p.user_id AND blocked_id = $2)',
      [(req.params as { id: string }).id, req.auth.userId]);
    if (!rows[0]) throw notFound();
    return reply.header('cache-control', 'private, max-age=2592000, immutable').type('image/jpeg').send(rows[0].data);
  });
}
