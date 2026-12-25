import type { Q } from './db.ts';
import type { Auth } from './sessions.ts';

/** Off by default: members talk to admins and trusted people, not to each other. */
export const memberChats = async (q: Q) => (await q.query("SELECT value FROM settings WHERE name = 'memberChats'")).rows[0]?.value === true;

/** One side must be an admin or carry the blue tick. */
export async function mayChat(q: Q, auth: Auth, others: string[]) {
  if (auth.role !== 'member' || auth.verified || (await memberChats(q))) return true;
  return !(await q.query("SELECT 1 FROM users WHERE id = ANY($1) AND role = 'member' AND NOT verified", [others])).rowCount;
}
