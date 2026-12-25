import { buildApp } from './app.ts';
import { config } from './config.ts';
import { connect, migrate } from './db.ts';

const db = connect(config.databaseUrl);
await migrate(db);
const app = await buildApp(db);
await app.listen({ port: config.port, host: config.host });
console.log(`JordChat is running at ${config.origin}`);
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.once(signal, async () => { await app.close(); await db.end(); process.exit(0); });
