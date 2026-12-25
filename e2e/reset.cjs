// Empties the browser-test database, so every run starts the same. Refuses anything that is not a test database.
const pg = require('pg');
const url = process.env.DATABASE_URL;
if (!/_e2e$/.test(new URL(url).pathname)) throw new Error('This only resets databases whose name ends in _e2e');
(async () => { const db = new pg.Client(url); await db.connect(); await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public'); await db.end();
  // The browser tests need two ordinary people to chat. That is off by default.
  const { connect, migrate } = await import('../server/src/db.ts');
  const fresh = connect(url); await migrate(fresh); await fresh.query("UPDATE settings SET value = 'true' WHERE name = 'memberChats'"); await fresh.end(); })();
