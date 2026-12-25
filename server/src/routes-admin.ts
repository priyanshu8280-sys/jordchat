import type { FastifyInstance } from 'fastify';
import type { Db } from './db.ts';
import { tx } from './db.ts';
import { AppError, notFound } from './errors.ts';
import type { Hub } from './hub.ts';
import { clearLimit, hit } from './limits.ts';
import { logAdmin, requireAdmin, requireOwner } from './roles.ts';
import { adminRecoveryRoutes } from './routes-recovery.ts';
import { listSpaces } from './routes-spaces.ts';
import { checkPassword } from './secrets.ts';
import { logEvent, revokeSessions } from './sessions.ts';

const uuid = { type: 'string', format: 'uuid' };
const params = { type: 'object', properties: { id: uuid, userId: uuid } };
const flag = { type: 'boolean' };

/** The admin panel. Needs an admin account and the password typed again in the last 30 minutes. */
export function adminRoutes(app: FastifyInstance, db: Db, hub: Hub) {
  app.addHook('preHandler', async (req) => {
    requireAdmin(req.auth);
    if (!req.auth.adminOpen && !req.url.endsWith('/unlock')) throw new AppError(403, 'locked', 'Type your password to open the admin panel.');
  });

  app.post('/api/admin/unlock', { schema: { body: { type: 'object', additionalProperties: false, properties: { password: { type: 'string', minLength: 1, maxLength: 200 } }, required: ['password'] } } }, async (req) => {
    const { userId, sessionId } = req.auth;
    await hit(db, 'confirm:' + userId, 8, 900);
    const { rows } = await db.query('SELECT password_hash FROM users WHERE id = $1', [userId]);
    if (!(await checkPassword(rows[0].password_hash, (req.body as { password: string }).password))) {
      await logEvent(db, req, userId, 'admin_unlock_failed');
      throw new AppError(403, 'bad_password', 'That password is not right.');
    }
    await clearLimit(db, 'confirm:' + userId);
    await db.query("UPDATE sessions SET admin_until = now() + interval '30 minutes' WHERE id = $1", [sessionId]);
    await logAdmin(db, req.auth, 'opened the admin panel');
    return {};
  });

  app.get('/api/admin/overview', async () => {
    const { rows } = await db.query(
      `SELECT count(*)::int AS users, count(*) FILTER (WHERE created_at > now() - interval '1 day')::int AS "newToday", count(*) FILTER (WHERE created_at > now() - interval '7 days')::int AS "newWeek",
         count(*) FILTER (WHERE last_seen_at > now() - interval '7 days')::int AS "activeWeek", count(*) FILTER (WHERE status = 'suspended')::int AS suspended,
         (SELECT count(*)::int FROM posts WHERE deleted_at IS NULL) AS posts,
         (SELECT count(*)::int FROM security_events WHERE type = 'login_failed' AND created_at > now() - interval '1 day') AS "failedLogins",
         (SELECT round(pg_database_size(current_database()) / 1048576.0)::int) AS "storageMb" FROM users`);
    return { ...rows[0], online: hub.count() };
  });

  const fields = {
    kind: { enum: ['group', 'channel'] }, name: { type: 'string', minLength: 1, maxLength: 40 }, description: { type: 'string', maxLength: 300 }, membersCanPost: flag, everyoneJoins: flag, pinned: flag, listed: flag,
    position: { type: 'integer', minimum: 0, maximum: 999 }, contact: { type: 'string', maxLength: 21 }, dmText: { type: 'string', minLength: 1, maxLength: 300 }, photo: { ...uuid, nullable: true },
  };
  type Fields = Partial<{ kind: string; name: string; description: string; membersCanPost: boolean; everyoneJoins: boolean; pinned: boolean; listed: boolean; position: number; contact: string; dmText: string; photo: string | null }>;
  const columns: Record<string, string> = { kind: 'kind', name: 'name', description: 'description', membersCanPost: 'members_can_post', everyoneJoins: 'everyone_joins', pinned: 'pinned', listed: 'listed', position: 'position', dmText: 'dm_text', photo: 'photo_id' };

  const save = (spaceId: string | null) => async (req: any) => {
    const b = req.body as Fields;
    const target: string | null = spaceId === null ? null : req.params.id;
    const values: Record<string, unknown> = {};
    for (const [key, column] of Object.entries(columns)) if (b[key as keyof Fields] !== undefined) values[column] = typeof b[key as keyof Fields] === 'string' ? String(b[key as keyof Fields]).trim() : b[key as keyof Fields];
    if (values.name === '' || values.dm_text === '') throw new AppError(400, 'empty', 'The name and automatic message cannot be empty.');
    if (b.contact !== undefined) {
      const name = b.contact.trim().replace(/^@/, '').toLowerCase();
      const user = name ? (await db.query("SELECT id, role, verified FROM users WHERE username = $1 AND status = 'active'", [name])).rows[0] : null;
      if (name && !user) throw new AppError(400, 'no_user', `Nobody has the username @${name}.`);
      if (user && user.role === 'member' && !user.verified) throw new AppError(400, 'not_trusted', `@${name} needs to be an admin or have the blue tick first. Set that under People.`);
      values.contact_id = user?.id ?? null;
    }
    const spaceIdDone = await tx(db, async (q) => {
      const keys = Object.keys(values);
      const old = target ? (await q.query('SELECT * FROM spaces WHERE id = $1 AND archived_at IS NULL FOR UPDATE', [target])).rows[0] : null;
      if (target && !old) throw notFound();
      if ((values.kind ?? old?.kind) === 'channel') { values.members_can_post = false; if (!keys.includes('members_can_post')) keys.push('members_can_post'); }
      const { rows } = target
        ? await q.query(`UPDATE spaces SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ') || 'id = id'} WHERE id = $1 RETURNING *`, [target, ...keys.map((k) => values[k])])
        : await q.query(`INSERT INTO spaces (${keys.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`, keys.map((k) => values[k]));
      const s = rows[0];
      if (s.everyone_joins) await q.query('INSERT INTO space_members (space_id, user_id, read_seq) SELECT $1, id, $2 FROM users u WHERE NOT EXISTS (SELECT 1 FROM space_bans WHERE space_id = $1 AND user_id = u.id) ON CONFLICT DO NOTHING', [s.id, s.last_seq]);
      else if (!target) await q.query('INSERT INTO space_members (space_id, user_id) VALUES ($1,$2)', [s.id, req.auth.userId]);
      await logAdmin(q, req.auth, target ? 'changed a ' + s.kind : 'made a ' + s.kind, s.name, b);
      return s.id as string;
    });
    hub.sendAll({ t: 'spaces' });
    return { space: (await listSpaces(db, req.auth, spaceIdDone))[0] };
  };
  app.post('/api/admin/spaces', { schema: { body: { type: 'object', additionalProperties: false, properties: fields, required: ['kind', 'name'] } } }, save(null));
  app.patch('/api/admin/spaces/:id', { schema: { params, body: { type: 'object', additionalProperties: false, properties: fields } } }, save('existing'));
  app.delete('/api/admin/spaces/:id', { schema: { params } }, async (req) => {
    requireOwner(req.auth);
    const { rows } = await db.query('UPDATE spaces SET archived_at = now() WHERE id = $1 AND archived_at IS NULL RETURNING name, kind', [(req.params as { id: string }).id]);
    if (!rows[0]) throw notFound();
    await logAdmin(db, req.auth, 'removed a ' + rows[0].kind, rows[0].name);
    hub.sendAll({ t: 'spaces' });
    return {};
  });

  app.post('/api/admin/spaces/:id/invite', { schema: { params } }, async (req) => {
    const { rows } = await db.query("UPDATE spaces SET invite_code = replace(gen_random_uuid()::text, '-', '') WHERE id = $1 AND archived_at IS NULL RETURNING name, invite_code", [(req.params as { id: string }).id]);
    if (!rows[0]) throw notFound();
    await logAdmin(db, req.auth, 'made a new QR code for', rows[0].name);
    return { invite: rows[0].invite_code };
  });

  app.get('/api/admin/settings', async () => ({ settings: Object.fromEntries((await db.query('SELECT name, value FROM settings')).rows.map((r) => [r.name, r.value])) }));
  app.patch('/api/admin/settings', { schema: { body: { type: 'object', additionalProperties: false, properties: { memberChats: flag }, required: ['memberChats'] } } }, async (req) => {
    requireOwner(req.auth);
    const { memberChats } = req.body as { memberChats: boolean };
    await db.query("UPDATE settings SET value = $1::jsonb WHERE name = 'memberChats'", [String(memberChats)]);
    await logAdmin(db, req.auth, memberChats ? 'let members message each other' : 'stopped members messaging each other');
    hub.sendAll({ t: 'me' });
    return {};
  });
  adminRecoveryRoutes(app, db, hub);

  app.get('/api/admin/spaces/:id/bans', { schema: { params } }, async (req) => ({
    bans: (await db.query('SELECT u.id, u.username, u.display_name AS "displayName", b.created_at AS "createdAt" FROM space_bans b JOIN users u ON u.id = b.user_id WHERE b.space_id = $1 ORDER BY b.created_at DESC LIMIT 200', [(req.params as { id: string }).id])).rows,
  }));
  app.put('/api/admin/spaces/:id/bans/:userId', { schema: { params } }, async (req) => {
    const p = req.params as { id: string; userId: string };
    const user = (await db.query('SELECT username, role FROM users WHERE id = $1', [p.userId])).rows[0];
    const space = (await db.query('SELECT name FROM spaces WHERE id = $1', [p.id])).rows[0];
    if (!user || !space) throw notFound();
    if (user.role !== 'member') throw new AppError(403, 'is_admin', 'Admins cannot be removed from a group.');
    await tx(db, async (q) => {
      await q.query('INSERT INTO space_bans (space_id, user_id, banned_by) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [p.id, p.userId, req.auth.userId]);
      await q.query('DELETE FROM space_members WHERE space_id = $1 AND user_id = $2', [p.id, p.userId]);
      await logAdmin(q, req.auth, 'removed @' + user.username, space.name);
    });
    hub.send([p.userId], { t: 'spaces' });
    return {};
  });
  app.delete('/api/admin/spaces/:id/bans/:userId', { schema: { params } }, async (req) => {
    const p = req.params as { id: string; userId: string };
    await tx(db, async (q) => {
      const gone = await q.query('DELETE FROM space_bans WHERE space_id = $1 AND user_id = $2', [p.id, p.userId]);
      if (!gone.rowCount) throw notFound();
      await q.query('INSERT INTO space_members (space_id, user_id, read_seq) SELECT id, $2, last_seq FROM spaces WHERE id = $1 AND everyone_joins ON CONFLICT DO NOTHING', [p.id, p.userId]);
      await logAdmin(q, req.auth, 'let someone back in', '', p);
    });
    hub.send([p.userId], { t: 'spaces' });
    return {};
  });

  app.get('/api/admin/users', { schema: { querystring: { type: 'object', properties: { q: { type: 'string', maxLength: 40 } } } } }, async (req) => {
    const q = ((req.query as { q?: string }).q ?? '').trim().toLowerCase().replace(/^@/, '').replace(/[\\%_]/g, '\\$&');
    const { rows } = await db.query(
      `SELECT id, username, member_id AS "memberId", display_name AS "displayName", bio, verified, status, role,
         coalesce((SELECT json_agg(s.name ORDER BY s.position) FROM space_members m JOIN spaces s ON s.id = m.space_id WHERE m.user_id = u.id AND s.archived_at IS NULL), '[]') AS groups,
         (SELECT count(*)::int FROM conversation_members WHERE user_id = u.id) AS chats, created_at AS "createdAt", last_seen_at AS "lastSeenAt", (SELECT id FROM photos WHERE user_id = u.id) AS photo,
         (SELECT count(*)::int FROM sessions WHERE user_id = u.id AND revoked_at IS NULL) AS devices
       FROM users u WHERE $1 = '' OR username LIKE $1 || '%' OR lower(display_name) LIKE '%' || $1 || '%' OR (length($1) >= 4 AND member_id LIKE replace($1, ' ', '') || '%') ORDER BY role = 'owner' DESC, role = 'admin' DESC, created_at DESC LIMIT 50`, [q]);
    return { users: rows.map((u) => ({ ...u, online: hub.online(u.id) })) };
  });
  app.patch('/api/admin/users/:id', { schema: { params, body: { type: 'object', additionalProperties: false, properties: { verified: flag, status: { enum: ['active', 'suspended'] }, role: { enum: ['member', 'admin'] } } } } }, async (req) => {
    const target = (req.params as { id: string }).id;
    const b = req.body as { verified?: boolean; status?: string; role?: string };
    if (b.role !== undefined || b.verified !== undefined) requireOwner(req.auth);
    let close = () => {};
    await tx(db, async (q) => {
      const user = (await q.query('SELECT username, role FROM users WHERE id = $1 FOR UPDATE', [target])).rows[0];
      if (!user) throw notFound();
      if (target === req.auth.userId || user.role === 'owner') throw new AppError(403, 'protected', 'This account cannot be changed here.');
      if (user.role === 'admin') requireOwner(req.auth);
      // Admins always carry the tick, so people can recognise them.
      const verified = b.role === 'admin' ? true : b.verified;
      await q.query('UPDATE users SET verified = coalesce($2, verified), status = coalesce($3, status), role = coalesce($4, role) WHERE id = $1', [target, verified ?? null, b.status ?? null, b.role ?? null]);
      if (b.status === 'suspended') close = (await revokeSessions(q, hub, target)).close;
      const said = b.status ? (b.status === 'suspended' ? 'suspended' : 'restored') : b.role ? (b.role === 'admin' ? 'made admin:' : 'took admin from') : b.verified ? 'gave the blue tick to' : 'took the blue tick from';
      await logAdmin(q, req.auth, said, '@' + user.username);
    });
    close();
    hub.send([target], { t: 'me' });
    return {};
  });

  app.get('/api/admin/log', async () => ({
    log: (await db.query('SELECT l.id, l.action, l.target, l.created_at AS "createdAt", u.display_name AS admin FROM admin_log l LEFT JOIN users u ON u.id = l.admin_id ORDER BY l.id DESC LIMIT 100')).rows,
  }));
}
