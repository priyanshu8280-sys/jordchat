import type { Q } from './db.ts';
import { AppError } from './errors.ts';

const tooMany = (seconds: number) =>
  new AppError(429, 'too_many', `Too many tries. Wait ${seconds > 90 ? Math.ceil(seconds / 60) + ' minutes' : Math.max(1, Math.ceil(seconds)) + ' seconds'} and try again.`, { retryAfter: Math.ceil(seconds) });

/** Counts one use. Kept in the database, so a restart does not reset it. */
export async function hit(q: Q, key: string, max: number, windowSeconds: number) {
  const { rows } = await q.query(
    `INSERT INTO rate_limits (key, count, resets_at) VALUES ($1, 1, now() + $2 * interval '1 second')
     ON CONFLICT (key) DO UPDATE SET
       count = CASE WHEN rate_limits.resets_at < now() THEN 1 ELSE rate_limits.count + 1 END,
       resets_at = CASE WHEN rate_limits.resets_at < now() THEN EXCLUDED.resets_at ELSE rate_limits.resets_at END
     RETURNING count, extract(epoch FROM resets_at - now())::float AS left`,
    [key, windowSeconds]);
  if (rows[0].count > max) throw tooMany(rows[0].left);
}
export const clearLimit = (q: Q, key: string) => q.query('DELETE FROM rate_limits WHERE key = $1', [key]);

const buckets = new Map<string, { left: number; at: number }>();
/** Fast in-memory limit for frequent actions. */
export function throttle(key: string, burst: number, perSecond: number) {
  const now = Date.now();
  const b = buckets.get(key) ?? { left: burst, at: now };
  b.left = Math.min(burst, b.left + ((now - b.at) / 1000) * perSecond);
  b.at = now;
  if (b.left < 1) throw tooMany((1 - b.left) / perSecond);
  b.left--;
  buckets.set(key, b);
}
export const sweepBuckets = () => {
  const old = Date.now() - 600_000;
  for (const [key, b] of buckets) if (b.at < old) buckets.delete(key);
};
