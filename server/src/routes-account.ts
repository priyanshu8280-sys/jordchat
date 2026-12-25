import type { FastifyInstance } from 'fastify';
import { config } from './config.ts';
import type { Db, Q } from './db.ts';
import { tx } from './db.ts';
import { AppError, notFound } from './errors.ts';
import type { Hub } from './hub.ts';
import { clearLimit, hit, throttle } from './limits.ts';
import { checkNewPassword, cleanDisplayName, skeleton, usernamePattern, usernameProblem } from './names.ts';
import { checkPassword, hashPassword, newRecoveryCodes, recoveryHash } from './secrets.ts';
import { clearCookies, createSession, logEvent, refreshSession, revokeSessions } from './sessions.ts';

const str = (maxLength: number, extra: object = {}) => ({ type: 'string', maxLength, ...extra });
const body = (properties: Record<string, object>, required = Object.keys(properties)) =>
  ({ schema: { body: { type: 'object', additionalProperties: false, properties, required } } });
const password = str(200, { minLength: 1 });
const username = str(20, { pattern: usernamePattern });

export async function profile(q: Q, userId: string) {
  const { rows } = await q.query(
    `SELECT id, username, display_name AS "displayName", bio, verified, role, member_id AS "memberId", (role <> 'member' OR verified OR (SELECT value = 'true' FROM settings WHERE name = 'memberChats')) AS "canMessageAnyone", show_presence AS "showPresence", created_at AS "createdAt",
       (SELECT id FROM photos WHERE user_id = users.id) AS photo,
       (SELECT count(*)::int FROM recovery_codes WHERE user_id = users.id AND used_at IS NULL) AS "recoveryCodesLeft"
     FROM users WHERE id = $1`, [userId]);
  return rows[0];
}

async function replaceRecoveryCodes(q: Q, userId: string) {
  const codes = newRecoveryCodes();
  await q.query('DELETE FROM recovery_codes WHERE user_id = $1', [userId]);
  await q.query('INSERT INTO recovery_codes (user_id, code_hash) SELECT $1, unnest($2::bytea[])', [userId, codes.map(recoveryHash)]);
  return codes;
}

export function publicAccountRoutes(app: FastifyInstance, db: Db, hub: Hub) {
  const scale = config.limitScale;

  app.get('/api/auth/available', { schema: { querystring: { type: 'object', properties: { username }, required: ['username'] } } }, async (req) => {
    throttle('available:' + req.ip, 30 * scale, 2 * scale);
    const problem = await usernameProblem(db, (req.query as { username: string }).username);
    return { available: !problem, reason: problem };
  });

  app.post('/api/auth/register', body({ username, displayName: str(80), password }), async (req, reply) => {
    const b = req.body as { username: string; displayName: string; password: string };
    await hit(db, 'register:' + req.ip, 5 * scale, 3600);
    checkNewPassword(b.password, b.username);
    const displayName = await cleanDisplayName(db, b.displayName);
    const taken = (reason: string) => new AppError(409, 'username_' + reason, reason === 'taken' ? 'That username is taken.' : 'That username looks like an official account. Choose another.');
    const problem = await usernameProblem(db, b.username);
    if (problem) throw taken(problem);
    const hash = await hashPassword(b.password);
    try {
      return await tx(db, async (q) => {
        const { rows } = await q.query(
          'INSERT INTO users (username, username_skeleton, display_name, password_hash) VALUES ($1,$2,$3,$4) RETURNING id',
          [b.username, skeleton(b.username), displayName, hash]);
        const userId = rows[0].id;
        await q.query('INSERT INTO space_members (space_id, user_id, read_seq) SELECT id, $1, last_seq FROM spaces WHERE everyone_joins AND archived_at IS NULL', [userId]);
        const recoveryCodes = await replaceRecoveryCodes(q, userId);
        const session = await createSession(q, req, reply, userId);
        await logEvent(q, req, userId, 'registered');
        return { me: await profile(q, userId), session, recoveryCodes };
      });
    } catch (error) {
      if ((error as { code?: string }).code === '23505') throw taken('taken');
      throw error;
    }
  });

  app.post('/api/auth/login', body({ username: str(40), password }), async (req, reply) => {
    const b = req.body as { username: string; password: string };
    const name = b.username.trim().toLowerCase();
    // Per person and address first, so a stranger cannot easily lock someone out.
    const pair = `login:${name}:${req.ip}`;
    await hit(db, pair, 8, 900);
    await hit(db, 'login-ip:' + req.ip, 40 * scale, 900);
    await hit(db, 'login-name:' + name, 100, 3600);
    const user = (await db.query('SELECT id, password_hash, status FROM users WHERE username = $1', [name])).rows[0];
    if (!(await checkPassword(user?.password_hash, b.password))) {
      await logEvent(db, req, user?.id ?? null, 'login_failed');
      throw new AppError(401, 'bad_login', 'Wrong username or password.');
    }
    if (user.status !== 'active') {
      await logEvent(db, req, user.id, 'login_refused_suspended');
      throw new AppError(403, 'suspended', 'This account is suspended.');
    }
    await clearLimit(db, pair);
    const result = await tx(db, async (q) => {
      const session = await createSession(q, req, reply, user.id);
      await logEvent(q, req, user.id, 'login', { session: session.sessionId });
      return { me: await profile(q, user.id), session };
    });
    hub.send([user.id], { t: 'new_login' }, result.session.sessionId);
    return result;
  });

  app.post('/api/auth/refresh', async (req, reply) => {
    throttle('refresh:' + req.ip, 60 * scale, 1 * scale);
    await refreshSession(db, hub, req, reply);
    return { ok: true };
  });

  app.post('/api/auth/recover', body({ username: str(40), code: str(40), newPassword: password }), async (req, reply) => {
    const b = req.body as { username: string; code: string; newPassword: string };
    const name = b.username.trim().toLowerCase();
    await hit(db, 'recover-ip:' + req.ip, 10 * scale, 3600);
    await hit(db, 'recover-name:' + name, 20, 3600);
    checkNewPassword(b.newPassword, name);
    const hash = await hashPassword(b.newPassword);
    let close = () => {};
    const result = await tx(db, async (q) => {
      const { rows } = await q.query(
        `UPDATE recovery_codes r SET used_at = now() FROM users u
         WHERE u.id = r.user_id AND u.username = $1 AND u.status = 'active' AND r.code_hash = $2 AND r.used_at IS NULL RETURNING u.id`,
        [name, recoveryHash(b.code)]);
      if (!rows[0]) return null;
      const userId = rows[0].id;
      await q.query('UPDATE users SET password_hash = $2 WHERE id = $1', [userId, hash]);
      close = (await revokeSessions(q, hub, userId)).close;
      const session = await createSession(q, req, reply, userId);
      await logEvent(q, req, userId, 'recovered');
      return { me: await profile(q, userId), session };
    });
    close();
    if (!result) {
      await logEvent(db, req, null, 'recovery_failed', { username: name });
      throw new AppError(401, 'bad_code', 'That username and recovery code do not match, or the code was already used.');
    }
    return result;
  });
}

export function accountRoutes(app: FastifyInstance, db: Db, hub: Hub) {
  const confirmPassword = async (userId: string, given: string) => {
    await hit(db, 'confirm:' + userId, 8, 900);
    const { rows } = await db.query('SELECT password_hash FROM users WHERE id = $1', [userId]);
    if (!(await checkPassword(rows[0].password_hash, given))) throw new AppError(403, 'bad_password', 'That password is not right.');
    await clearLimit(db, 'confirm:' + userId);
  };

  app.get('/api/me', async (req) => ({ me: await profile(db, req.auth.userId), session: { sessionId: req.auth.sessionId, deviceId: req.auth.deviceId } }));

  app.patch('/api/me', body({ displayName: str(80), bio: str(160), showPresence: { type: 'boolean' } }, []), async (req) => {
    const b = req.body as { displayName?: string; bio?: string; showPresence?: boolean };
    const { userId, verified } = req.auth;
    await hit(db, 'profile:' + userId, 30, 3600);
    const name = b.displayName === undefined ? null : await cleanDisplayName(db, b.displayName, { id: userId, verified });
    await db.query(
      'UPDATE users SET display_name = coalesce($2, display_name), bio = coalesce($3, bio), show_presence = coalesce($4, show_presence) WHERE id = $1',
      [userId, name, b.bio?.replace(/[\p{Cc}\p{Cf}]/gu, ' ').trim() ?? null, b.showPresence ?? null]);
    return { me: await profile(db, userId) };
  });

  app.post('/api/me/password', body({ password, newPassword: password }), async (req) => {
    const b = req.body as { password: string; newPassword: string };
    await confirmPassword(req.auth.userId, b.password);
    checkNewPassword(b.newPassword, req.auth.username);
    const hash = await hashPassword(b.newPassword);
    const { close } = await tx(db, async (q) => {
      await q.query('UPDATE users SET password_hash = $2 WHERE id = $1', [req.auth.userId, hash]);
      await logEvent(q, req, req.auth.userId, 'password_changed');
      return revokeSessions(q, hub, req.auth.userId, { except: req.auth.sessionId });
    });
    close();
    return { ok: true };
  });

  app.post('/api/me/recovery-codes', body({ password }), async (req) => {
    await confirmPassword(req.auth.userId, (req.body as { password: string }).password);
    return tx(db, async (q) => {
      await logEvent(q, req, req.auth.userId, 'recovery_codes_replaced');
      return { recoveryCodes: await replaceRecoveryCodes(q, req.auth.userId) };
    });
  });

  app.get('/api/me/security-events', async (req) => ({
    events: (await db.query('SELECT id, type, ip, user_agent AS "userAgent", created_at AS "createdAt" FROM security_events WHERE user_id = $1 ORDER BY id DESC LIMIT 30', [req.auth.userId])).rows,
  }));

  app.get('/api/sessions', async (req) => ({
    sessions: (await db.query(
      `SELECT id, user_agent AS "userAgent", ip, created_at AS "createdAt", last_used_at AS "lastUsedAt", id = $2 AS current
       FROM sessions WHERE user_id = $1 AND revoked_at IS NULL AND refresh_expires_at > now() ORDER BY id = $2 DESC, last_used_at DESC`,
      [req.auth.userId, req.auth.sessionId])).rows,
  }));

  const id = { schema: { params: { type: 'object', properties: { id: { type: 'string', format: 'uuid' } } } } };
  app.delete('/api/sessions/:id', id, async (req) => {
    const { ids, close } = await tx(db, async (q) => {
      const gone = await revokeSessions(q, hub, req.auth.userId, { only: (req.params as { id: string }).id });
      if (gone.ids.length) await logEvent(q, req, req.auth.userId, 'device_logged_out');
      return gone;
    });
    if (!ids.length) throw notFound();
    close();
    return { ok: true };
  });

  app.post('/api/auth/logout', body({ scope: { enum: ['this', 'others', 'all'] } }), async (req, reply) => {
    const { scope } = req.body as { scope: 'this' | 'others' | 'all' };
    const which = scope === 'this' ? { only: req.auth.sessionId } : scope === 'others' ? { except: req.auth.sessionId } : {};
    const { close } = await tx(db, async (q) => {
      await logEvent(q, req, req.auth.userId, 'logout_' + scope);
      return revokeSessions(q, hub, req.auth.userId, which);
    });
    close();
    if (scope !== 'others') clearCookies(reply);
    return { ok: true };
  });
}
