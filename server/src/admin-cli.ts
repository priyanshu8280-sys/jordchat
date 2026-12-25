/** Owner tasks, run on the server itself. Badges can only be given here until the admin dashboard exists. */
import { config } from './config.ts';
import { connect, migrate } from './db.ts';
import { skeleton } from './names.ts';

const [action, username, ...rest] = process.argv.slice(2);
const changes: Record<string, string> = {
  verify: 'verified = true', unverify: 'verified = false', suspend: "status = 'suspended'", restore: "status = 'active'", owner: "role = 'owner', verified = true",
};
if (!action || !username || !(action in changes || action === 'name' || action === 'username')) {
  console.log('Use: npm run admin -- owner|verify|unverify|suspend|restore <username>\n     npm run admin -- name <username> <display name>\n     npm run admin -- username <old username> <new username>');
  process.exit(1);
}
const db = connect(config.databaseUrl);
await migrate(db);
const value = rest.join(' ');
const renames = action === 'name' || action === 'username';
const set = action === 'name' ? 'display_name = $2' : action === 'username' ? 'username = $2, username_skeleton = $3' : changes[action];
const { rows } = await db.query(`UPDATE users SET ${set} WHERE username = $1 RETURNING id`, renames ? [username, value, ...(action === 'username' ? [skeleton(value)] : [])] : [username]);
if (rows[0]) await db.query("INSERT INTO security_events (user_id, type, detail) VALUES ($1, $2, '{\"by\":\"server owner\"}')", [rows[0].id, 'admin_' + action]);
console.log(rows[0] ? `Done: ${action} ${username}` : `No user called ${username}`);
await db.end();
process.exit(rows[0] ? 0 : 1);
