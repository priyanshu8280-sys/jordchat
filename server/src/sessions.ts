import type { FastifyReply, FastifyRequest } from 'fastify';
import { config } from './config.ts';
import type { Db, Q } from './db.ts';
import { tx } from './db.ts';
import { AppError } from './errors.ts';
import type { Hub } from './hub.ts';
import { digest, newDeviceId, newToken } from './secrets.ts';

export type Auth = { userId: string; sessionId: string; deviceId: string; username: string; verified: boolean; accountAgeDays: number; role: 'member' | 'admin' | 'owner'; adminOpen: boolean };

const accessCookie = '__Host-jc_access';
const refreshCookie = '__Host-jc_refresh';
const cookie = (maxAge: number) => ({ path: '/', httpOnly: true, secure: true, sameSite: 'strict' as const, maxAge });

const agent = (req: FastifyRequest) => String(req.headers['user-agent'] ?? '').slice(0, 300);

export const logEvent = (q: Q, req: FastifyRequest, userId: string | null, type: string, detail: object = {}) =>
  q.query('INSERT INTO security_events (user_id, type, ip, user_agent, detail) VALUES ($1,$2,$3,$4,$5)', [userId, type, req.ip, agent(req), detail]);

function setCookies(reply: FastifyReply, access: string, refresh: string) {
  reply.setCookie(accessCookie, access, cookie(config.accessMinutes * 60)).setCookie(refreshCookie, refresh, cookie(config.refreshDays * 86400));
}
export const clearCookies = (reply: FastifyReply) => reply.clearCookie(accessCookie, cookie(0)).clearCookie(refreshCookie, cookie(0));

export async function createSession(q: Q, req: FastifyRequest, reply: FastifyReply, userId: string) {
  const access = newToken();
  const refresh = newToken();
  const deviceId = newDeviceId();
  const { rows } = await q.query(
    `INSERT INTO sessions (user_id, device_id, access_hash, access_expires_at, refresh_hash, refresh_expires_at, user_agent, ip)
     VALUES ($1,$2,$3, now() + $4 * interval '1 minute', $5, now() + $6 * interval '1 day', $7, $8) RETURNING id`,
    [userId, deviceId, digest(access), config.accessMinutes, digest(refresh), config.refreshDays, agent(req), req.ip]);
  setCookies(reply, access, refresh);
  return { sessionId: rows[0].id as string, deviceId };
}

export async function findAuth(db: Db, cookies: Record<string, string | undefined>): Promise<Auth | null> {
  const token = cookies[accessCookie];
  if (!token) return null;
  const { rows } = await db.query(
    `SELECT s.id, s.device_id, s.tokens_received, u.id AS user_id, u.username, u.verified, u.role, coalesce(s.admin_until > now(), false) AS admin_open, extract(epoch FROM now() - u.created_at)::float / 86400 AS age
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.access_hash = $1 AND s.revoked_at IS NULL AND s.access_expires_at > now() AND u.status = 'active'`,
    [digest(token)]);
  const r = rows[0];
  if (r && !r.tokens_received) await db.query('UPDATE sessions SET tokens_received = true WHERE id = $1', [r.id]);
  return r ? { userId: r.user_id, sessionId: r.id, deviceId: r.device_id, username: r.username, verified: r.verified, accountAgeDays: r.age, role: r.role, adminOpen: r.admin_open } : null;
}

/** Ends sessions and deletes their encryption keys, so nobody encrypts to them again. */
export async function revokeSessions(q: Q, hub: Hub, userId: string, which: { only?: string; except?: string } = {}) {
  const { rows } = await q.query(
    `UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL
       AND ($2::uuid IS NULL OR id = $2) AND ($3::uuid IS NULL OR id <> $3) RETURNING id`,
    [userId, which.only ?? null, which.except ?? null]);
  const ids = rows.map((r) => r.id as string);
  for (const table of ['device_keys', 'one_time_keys', 'to_device']) await q.query(`DELETE FROM ${table} WHERE session_id = ANY($1)`, [ids]);
  return { ids, close: () => hub.closeSessions(userId, ids) };
}

const signedOut = () => new AppError(401, 'signed_out', 'Please log in again.');

export async function refreshSession(db: Db, hub: Hub, req: FastifyRequest, reply: FastifyReply) {
  const old = req.cookies[refreshCookie];
  if (!old) throw signedOut();
  const oldHash = digest(old);
  let close = () => {};
  const outcome = await tx(db, async (q) => {
    const { rows } = await q.query(
      `SELECT s.id, s.user_id, s.refresh_hash, s.tokens_received, s.previous_refresh_hash = $1 AS is_previous,
         s.refresh_hash = $1 AS is_current, t.used_at > now() - interval '30 seconds' AS recent
       FROM sessions s JOIN users u ON u.id = s.user_id LEFT JOIN used_refresh_tokens t ON t.token_hash = $1
       WHERE (s.refresh_hash = $1 OR s.id = t.session_id)
         AND s.revoked_at IS NULL AND s.refresh_expires_at > now() AND u.status = 'active' FOR UPDATE OF s`, [oldHash]);
    const s = rows[0];
    if (!s) return 'signed_out';
    if (!s.is_current) {
      // Two tabs can refresh at the same moment. The slower one retries with the new cookie.
      if (s.recent) return 'retry';
      // The reply with the new tokens never arrived, so the device still holds the previous one.
      const replyWasLost = s.is_previous && !s.tokens_received;
      if (!replyWasLost) {
        close = (await revokeSessions(q, hub, s.user_id, { only: s.id })).close;
        await logEvent(q, req, s.user_id, 'refresh_token_reused', { session: s.id });
        return 'signed_out';
      }
    }
    const access = newToken();
    const refresh = newToken();
    await q.query('INSERT INTO used_refresh_tokens (token_hash, session_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [s.refresh_hash, s.id]);
    await q.query(
      `UPDATE sessions SET access_hash = $2, access_expires_at = now() + $3 * interval '1 minute', refresh_hash = $4,
         refresh_expires_at = now() + $5 * interval '1 day', previous_refresh_hash = $6, tokens_received = false,
         last_used_at = now(), ip = $7 WHERE id = $1`,
      [s.id, digest(access), config.accessMinutes, digest(refresh), config.refreshDays, oldHash, req.ip]);
    setCookies(reply, access, refresh);
    return 'ok';
  });
  close();
  if (outcome === 'retry') throw new AppError(409, 'retry', 'Try again.');
  if (outcome === 'signed_out') {
    clearCookies(reply);
    throw signedOut();
  }
}
