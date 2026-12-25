import type { FastifyInstance } from 'fastify';
import type { Db, Q } from './db.ts';
import { tx } from './db.ts';
import { AppError, notFound } from './errors.ts';
import type { Hub } from './hub.ts';
import { throttle } from './limits.ts';
import { isAdmin, logAdmin, requireAdmin } from './roles.ts';
import { jpegSize } from './routes-photo.ts';
import type { Auth } from './sessions.ts';

const uuid = { type: 'string', format: 'uuid' };
const params = { type: 'object', properties: { id: uuid } };
const body = (properties: Record<string, object>, required = Object.keys(properties)) => ({ type: 'object', additionalProperties: false, properties, required });
const id = (req: { params: unknown }) => (req.params as { id: string }).id;
export const emojis = ['👍', '❤️', '😂', '😮', '😢', '🙏', '🔥'];
const nobody = '00000000-0000-0000-0000-000000000000';

/** Groups and channels as one person sees them. Admins also see the settings. */
export async function listSpaces(q: Q, auth: Auth, only?: string) {
  const { rows } = await q.query(
    `SELECT s.id, s.kind, s.name, s.description, s.photo_id AS photo, s.members_can_post AS "membersCanPost", s.everyone_joins AS "everyoneJoins", s.pinned, s.position,
       s.dm_text AS "dmText", s.listed, CASE WHEN $3 THEN s.invite_code END AS invite, s.last_seq AS "lastSeq", m.user_id IS NOT NULL AS joined, coalesce(m.muted, false) AS muted, coalesce(m.read_seq, s.last_seq) AS "readSeq",
       (SELECT count(*)::int FROM space_members WHERE space_id = s.id) AS members,
       CASE WHEN m.user_id IS NULL THEN 0 ELSE (SELECT count(*)::int FROM posts p WHERE p.space_id = s.id AND p.seq > m.read_seq AND p.author_id <> $1 AND p.deleted_at IS NULL) END AS unread,
       CASE WHEN m.user_id IS NOT NULL OR $3 THEN (SELECT json_build_object('text', p.text, 'author', u.display_name, 'at', p.created_at, 'photos', (SELECT count(*)::int FROM post_photos WHERE post_id = p.id))
        FROM posts p JOIN users u ON u.id = p.author_id WHERE p.space_id = s.id AND p.deleted_at IS NULL ORDER BY p.seq DESC LIMIT 1) END AS last,
       (SELECT json_build_object('id', u.id, 'username', u.username, 'displayName', u.display_name, 'verified', u.verified) FROM users u WHERE u.id = s.contact_id AND u.status = 'active' AND (u.role <> 'member' OR u.verified)) AS contact
     FROM spaces s LEFT JOIN space_members m ON m.space_id = s.id AND m.user_id = $1
     WHERE s.archived_at IS NULL AND ($2::uuid IS NULL OR s.id = $2) AND (m.user_id IS NOT NULL OR s.listed OR $3)
       AND NOT EXISTS (SELECT 1 FROM space_bans WHERE space_id = s.id AND user_id = $1)
     ORDER BY s.pinned DESC, s.position, s.created_at`, [auth.userId, only ?? null, isAdmin(auth)]);
  return rows.map((s) => ({ ...s, canPost: isAdmin(auth) || (s.membersCanPost && s.joined) }));
}

/** The one gate for reading and writing. Only people who joined see anything inside. */
async function openSpace(q: Q, spaceId: string, auth: Auth, allowOutside = false) {
  const { rows } = await q.query(
    `SELECT s.*, m.user_id IS NOT NULL AS joined FROM spaces s LEFT JOIN space_members m ON m.space_id = s.id AND m.user_id = $2
     WHERE s.id = $1 AND s.archived_at IS NULL AND NOT EXISTS (SELECT 1 FROM space_bans WHERE space_id = s.id AND user_id = $2)`, [spaceId, auth.userId]);
  if (!rows[0] || !(rows[0].joined || isAdmin(auth) || allowOutside)) throw notFound();
  return rows[0];
}
async function openPost(q: Q, postId: string, auth: Auth) {
  const post = (await q.query('SELECT * FROM posts WHERE id = $1 AND deleted_at IS NULL', [postId])).rows[0];
  if (!post) throw notFound();
  return { post, space: await openSpace(q, post.space_id, auth) };
}

const postColumns = `p.id, p.space_id AS "spaceId", p.seq, p.client_id AS "clientId", p.created_at AS "createdAt", p.deleted_at IS NOT NULL AS deleted, p.text, p.pinned_at IS NOT NULL AS pinned,
  json_build_object('id', u.id, 'displayName', u.display_name, 'verified', u.verified, 'admin', u.role <> 'member', 'photo', (SELECT id FROM photos WHERE user_id = u.id)) AS author,
  (SELECT json_build_object('id', r.id, 'name', ru.display_name, 'text', left(r.text, 140)) FROM posts r JOIN users ru ON ru.id = r.author_id WHERE r.id = p.reply_to AND r.deleted_at IS NULL) AS reply,
  coalesce((SELECT json_agg(json_build_object('id', f.id, 'width', f.width, 'height', f.height) ORDER BY f.position) FROM post_photos f WHERE f.post_id = p.id), '[]') AS photos,
  coalesce((SELECT json_object_agg(emoji, n) FROM (SELECT emoji, count(*)::int AS n FROM post_reactions WHERE post_id = p.id GROUP BY emoji) x), '{}') AS reactions,
  (SELECT emoji FROM post_reactions WHERE post_id = p.id AND user_id = $1) AS mine,
  CASE WHEN p.vote THEN (SELECT json_build_object('yes', count(*) FILTER (WHERE yes), 'no', count(*) FILTER (WHERE NOT yes), 'mine', bool_or(yes) FILTER (WHERE user_id = $1)) FROM post_votes WHERE post_id = p.id) END AS vote`;
const getPosts = async (q: Q, viewer: string, where: string, values: unknown[]) =>
  (await q.query(`SELECT ${postColumns} FROM posts p JOIN users u ON u.id = p.author_id WHERE ${where}`, [viewer, ...values])).rows;

export function spaceRoutes(app: FastifyInstance, db: Db, hub: Hub) {
  const memberIds = async (spaceId: string) => (await db.query('SELECT user_id FROM space_members WHERE space_id = $1', [spaceId])).rows.map((r) => r.user_id as string);
  /** Sends the post to every member. "mine" is left out, because it differs per person. */
  const announce = async (postId: string, fresh = false) => {
    const [post] = await getPosts(db, nobody, 'p.id = $2', [postId]);
    if (post) hub.send(await memberIds(post.spaceId), { t: 'post', fresh, post });
  };

  app.get('/api/spaces', async (req) => ({ spaces: await listSpaces(db, req.auth) }));

  const joinSpace = async (auth: Auth, s: { id: string; last_seq: number }) => {
    // The newest posts count as unread, so a new member sees there is something to read.
    await db.query('INSERT INTO space_members (space_id, user_id, read_seq) VALUES ($1,$2, greatest(0, $3::bigint - 3)) ON CONFLICT DO NOTHING', [s.id, auth.userId, s.last_seq]);
    return { space: (await listSpaces(db, auth, s.id))[0] };
  };
  app.post('/api/spaces/:id/join', { schema: { params } }, async (req) => {
    const s = await openSpace(db, id(req), req.auth, true);
    if (!s.listed && !isAdmin(req.auth) && !s.joined) throw notFound();
    return joinSpace(req.auth, s);
  });
  // QR codes. A wrong code and a removed person get the same answer.
  const byCode = async (req: { params: unknown; auth: Auth }) => {
    throttle('invite:' + req.auth.userId, 15, .2);
    const found = (await db.query('SELECT id FROM spaces WHERE invite_code = $1 AND archived_at IS NULL', [(req.params as { code: string }).code])).rows[0];
    if (!found) throw new AppError(404, 'bad_code', 'This code does not work anymore. Ask for a new one.');
    return openSpace(db, found.id, req.auth, true).catch(() => { throw new AppError(404, 'bad_code', 'This code does not work anymore. Ask for a new one.'); });
  };
  const code = { params: { type: 'object', properties: { code: { type: 'string', pattern: '^[0-9a-f]{32}$' } } } };
  app.get('/api/invites/:code', { schema: code }, async (req) => {
    const s = await byCode(req);
    const members = (await db.query('SELECT count(*)::int AS n FROM space_members WHERE space_id = $1', [s.id])).rows[0].n;
    return { space: { id: s.id, kind: s.kind, name: s.name, description: s.description, photo: s.photo_id, members, joined: s.joined } };
  });
  app.post('/api/invites/:code', { schema: code }, async (req) => joinSpace(req.auth, await byCode(req)));
  app.post('/api/spaces/:id/leave', { schema: { params } }, async (req) => {
    const s = await openSpace(db, id(req), req.auth);
    if (s.everyone_joins) throw new AppError(400, 'stays', 'Everyone stays in this one. You can mute it.');
    await db.query('DELETE FROM space_members WHERE space_id = $1 AND user_id = $2', [s.id, req.auth.userId]);
    return { space: (await listSpaces(db, req.auth, s.id))[0] };
  });
  app.post('/api/spaces/:id/read', { schema: { params, body: body({ seq: { type: 'integer', minimum: 0 } }) } }, async (req) => {
    throttle('receipt:' + req.auth.userId, 100, 10);
    await db.query('UPDATE space_members m SET read_seq = greatest(m.read_seq, least($3, s.last_seq)) FROM spaces s WHERE s.id = m.space_id AND m.space_id = $1 AND m.user_id = $2', [id(req), req.auth.userId, (req.body as { seq: number }).seq]);
    hub.send([req.auth.userId], { t: 'spaces' }, req.auth.sessionId);
    return {};
  });
  app.put('/api/spaces/:id/mute', { schema: { params, body: body({ muted: { type: 'boolean' } }) } }, async (req) => {
    await db.query('UPDATE space_members SET muted = $3 WHERE space_id = $1 AND user_id = $2', [id(req), req.auth.userId, (req.body as { muted: boolean }).muted]);
    return {};
  });

  app.get('/api/spaces/:id/posts', { schema: { params, querystring: { type: 'object', properties: { before: { type: 'integer' }, limit: { type: 'integer', minimum: 1, maximum: 50, default: 20 } } } } }, async (req) => {
    const { before, limit } = req.query as { before?: number; limit: number };
    const s = await openSpace(db, id(req), req.auth);
    const posts = await getPosts(db, req.auth.userId, `p.space_id = $2 AND p.seq < $3 AND p.deleted_at IS NULL ORDER BY p.seq DESC LIMIT $4`, [s.id, before ?? Number.MAX_SAFE_INTEGER, limit]);
    const pinned = before === undefined ? await getPosts(db, req.auth.userId, 'p.space_id = $2 AND p.pinned_at IS NOT NULL AND p.deleted_at IS NULL ORDER BY p.pinned_at DESC LIMIT 5', [s.id]) : undefined;
    return { posts: posts.reverse(), more: posts.length === limit, pinned };
  });
  app.get('/api/posts/:id', { schema: { params } }, async (req) => {
    const { post } = await openPost(db, id(req), req.auth);
    return { post: (await getPosts(db, req.auth.userId, 'p.id = $2', [post.id]))[0] };
  });

  app.addContentTypeParser('image/jpeg', { parseAs: 'buffer', bodyLimit: 260_000 }, (_req, data, done) => done(null, data));
  app.post('/api/post-photos', { bodyLimit: 260_000 }, async (req) => {
    throttle('upload:' + req.auth.userId, 24, .3);
    const size = Buffer.isBuffer(req.body) ? jpegSize(req.body) : null;
    if (!size || size.width > 2048 || size.height > 2048) throw new AppError(400, 'bad_photo', 'That picture could not be used. Try another one.');
    const { rows } = await db.query('INSERT INTO post_photos (owner_id, width, height, data) VALUES ($1,$2,$3,$4) RETURNING id', [req.auth.userId, size.width, size.height, req.body]);
    return { id: rows[0].id };
  });
  app.get('/api/post-photos/:id', { schema: { params } }, async (req, reply) => {
    const { rows } = await db.query(
      `SELECT f.data FROM post_photos f LEFT JOIN posts p ON p.id = f.post_id
       WHERE f.id = $1 AND (f.owner_id = $2 OR EXISTS (SELECT 1 FROM spaces s WHERE (s.photo_id = f.id OR (s.id = p.space_id AND ($3 OR EXISTS (SELECT 1 FROM space_members WHERE space_id = s.id AND user_id = $2)))) AND s.archived_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM space_bans WHERE space_id = s.id AND user_id = $2)))`, [id(req), req.auth.userId, isAdmin(req.auth)]);
    if (!rows[0]) throw notFound();
    return reply.header('cache-control', 'private, max-age=2592000, immutable').type('image/jpeg').send(rows[0].data);
  });

  app.post('/api/spaces/:id/posts', { schema: { params, body: body({ clientId: uuid, text: { type: 'string', maxLength: 4000 }, photos: { type: 'array', maxItems: 6, items: uuid }, replyTo: { ...uuid, nullable: true } }, ['clientId', 'text']) } }, async (req) => {
    const b = req.body as { clientId: string; text: string; photos?: string[]; replyTo?: string };
    const { auth } = req;
    throttle('post:' + auth.userId, 12, .3);
    const text = b.text.trim();
    const photos = [...new Set(b.photos ?? [])];
    if (!text && !photos.length) throw new AppError(400, 'empty', 'Write something or add a photo.');
    const result = await tx(db, async (q) => {
      const s = await openSpace(q, id(req), auth);
      if (!isAdmin(auth) && !(s.members_can_post && s.joined)) throw new AppError(403, 'cannot_post', 'Only admins can post here.');
      await q.query('SELECT 1 FROM spaces WHERE id = $1 FOR UPDATE', [s.id]);
      const old = (await q.query('SELECT id FROM posts WHERE space_id = $1 AND author_id = $2 AND client_id = $3', [s.id, auth.userId, b.clientId])).rows[0];
      if (old) return { postId: old.id as string, isNew: false };
      const { rows } = await q.query(
        `WITH s AS (UPDATE spaces SET last_seq = last_seq + 1 WHERE id = $1 RETURNING last_seq)
         INSERT INTO posts (space_id, seq, author_id, client_id, text, reply_to) SELECT $1, last_seq, $2, $3, $4, (SELECT id FROM posts WHERE id = $5 AND space_id = $1 AND deleted_at IS NULL) FROM s RETURNING id, seq`,
        [s.id, auth.userId, b.clientId, text, b.replyTo ?? null]);
      for (const [i, photo] of photos.entries())
        if (!(await q.query('UPDATE post_photos SET post_id = $1, position = $2 WHERE id = $3 AND owner_id = $4 AND post_id IS NULL', [rows[0].id, i, photo, auth.userId])).rowCount) throw new AppError(400, 'bad_photo', 'A photo did not upload. Try again.');
      await q.query('UPDATE space_members SET read_seq = $3 WHERE space_id = $1 AND user_id = $2', [s.id, auth.userId, rows[0].seq]);
      return { postId: rows[0].id as string, isNew: true };
    });
    if (result.isNew) await announce(result.postId, true);
    return { post: (await getPosts(db, auth.userId, 'p.id = $2', [result.postId]))[0] };
  });

  app.put('/api/posts/:id/reaction', { schema: { params, body: body({ emoji: { enum: [...emojis, null] } }) } }, async (req) => {
    throttle('react:' + req.auth.userId, 30, 1);
    const { post } = await openPost(db, id(req), req.auth);
    const { emoji } = req.body as { emoji: string | null };
    if (emoji) await db.query('INSERT INTO post_reactions (post_id, user_id, emoji) VALUES ($1,$2,$3) ON CONFLICT (post_id, user_id) DO UPDATE SET emoji = EXCLUDED.emoji', [post.id, req.auth.userId, emoji]);
    else await db.query('DELETE FROM post_reactions WHERE post_id = $1 AND user_id = $2', [post.id, req.auth.userId]);
    await announce(post.id);
    return {};
  });
  app.put('/api/posts/:id/vote', { schema: { params, body: body({ yes: { type: 'boolean' } }) } }, async (req) => {
    throttle('react:' + req.auth.userId, 30, 1);
    const { post } = await openPost(db, id(req), req.auth);
    if (!post.vote) throw notFound();
    await db.query('INSERT INTO post_votes (post_id, user_id, yes) VALUES ($1,$2,$3) ON CONFLICT (post_id, user_id) DO UPDATE SET yes = EXCLUDED.yes', [post.id, req.auth.userId, (req.body as { yes: boolean }).yes]);
    await announce(post.id);
    return {};
  });
  app.patch('/api/posts/:id', { schema: { params, body: body({ pinned: { type: 'boolean' }, vote: { type: 'boolean' } }, []) } }, async (req) => {
    requireAdmin(req.auth);
    const { post, space } = await openPost(db, id(req), req.auth);
    const b = req.body as { pinned?: boolean; vote?: boolean };
    await db.query('UPDATE posts SET pinned_at = CASE WHEN $2::boolean IS NULL THEN pinned_at WHEN $2 THEN now() END, vote = coalesce($3, vote) WHERE id = $1', [post.id, b.pinned ?? null, b.vote ?? null]);
    await logAdmin(db, req.auth, b.pinned !== undefined ? (b.pinned ? 'pinned a post' : 'unpinned a post') : 'changed voting', space.name);
    await announce(post.id);
    return {};
  });
  app.delete('/api/posts/:id', { schema: { params } }, async (req) => {
    const { post, space } = await openPost(db, id(req), req.auth);
    if (post.author_id !== req.auth.userId) requireAdmin(req.auth);
    await tx(db, async (q) => {
      await q.query("UPDATE posts SET deleted_at = now(), text = '', pinned_at = NULL, vote = false WHERE id = $1", [post.id]);
      for (const table of ['post_photos', 'post_reactions', 'post_votes']) await q.query(`DELETE FROM ${table} WHERE post_id = $1`, [post.id]);
      if (isAdmin(req.auth)) await logAdmin(q, req.auth, 'deleted a post', space.name, { author: post.author_id });
    });
    await announce(post.id);
    return {};
  });
  app.get('/api/posts/:id/seen', { schema: { params } }, async (req) => {
    requireAdmin(req.auth);
    const { post } = await openPost(db, id(req), req.auth);
    return { seen: (await db.query('SELECT count(*)::int AS n FROM space_members WHERE space_id = $1 AND read_seq >= $2 AND user_id <> $3', [post.space_id, post.seq, post.author_id])).rows[0].n };
  });
}
