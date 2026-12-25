import type { Q } from './db.ts';
import { AppError } from './errors.ts';
import type { Auth } from './sessions.ts';

export const isAdmin = (auth: Auth) => auth.role !== 'member';
export function requireAdmin(auth: Auth) {
  if (!isAdmin(auth)) throw new AppError(403, 'not_admin', 'Only admins can do that.');
}
export function requireOwner(auth: Auth) {
  if (auth.role !== 'owner') throw new AppError(403, 'not_owner', 'Only the owner can do that.');
}
export const logAdmin = (q: Q, auth: Auth, action: string, target = '', detail: object = {}) =>
  q.query('INSERT INTO admin_log (admin_id, action, target, detail) VALUES ($1,$2,$3,$4)', [auth.userId, action, target, detail]);
