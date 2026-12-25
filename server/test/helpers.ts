import { randomUUID } from 'node:crypto';
import WebSocket from 'ws';
process.env.ORIGIN = 'http://jordchat.test';
process.env.LIMIT_SCALE = '1000';
process.env.LIVE_CHECK_MS = '300';
const { buildApp } = await import('../src/app.ts');
const { connect, migrate } = await import('../src/db.ts');
const { Crypto } = await import('../../web/src/crypto.ts');
type Engine = Awaited<ReturnType<typeof Crypto.open>>;

export async function startServer() {
  // Each test file gets its own space in the database, so files can run at the same time.
  const space = 'test_' + process.pid;
  const url = new URL(process.env.TEST_DATABASE_URL ?? 'postgres://jordchat@127.0.0.1:5433/jordchat_test');
  url.searchParams.set('options', `-c search_path=${space}`);
  const db = connect(url.href);
  await db.query(`CREATE SCHEMA ${space}`);
  await migrate(db);
  await db.query("UPDATE settings SET value = 'true' WHERE name = 'memberChats'"); // most tests need two ordinary people to talk
  const app = await buildApp(db, { log: false });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const port = (app.server.address() as { port: number }).port;
  return { db, port, stop: async () => { await app.close(); await db.query(`DROP SCHEMA ${space} CASCADE`); await db.end(); } };
}
export type Server = Awaited<ReturnType<typeof startServer>>;

export class ApiError extends Error {
  status: number; code: string; data: any;
  constructor(status: number, data: any) { super(`${status} ${data.code}`); this.status = status; this.code = data.code; this.data = data; }
}

/** Behaves like one browser: keeps cookies, sends the Origin header. */
export class Device {
  server: Server;
  jar = new Map<string, string>();
  origin = 'http://jordchat.test';
  me: any;
  session: any;
  recoveryCodes: string[] = [];
  crypto!: Engine;
  events: any[] = [];
  socket?: WebSocket;
  constructor(server: Server) { this.server = server; }

  api = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`http://127.0.0.1:${this.server.port}${path}`, {
      method, headers: { origin: this.origin, cookie: this.cookie(), ...(body !== undefined && { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    for (const line of res.headers.getSetCookie()) {
      const [, k, v] = /^([^=]+)=([^;]*)/.exec(line)!;
      v ? this.jar.set(k!, v) : this.jar.delete(k!);
    }
    const data = await res.json() as any;
    if (!res.ok) throw new ApiError(res.status, data);
    return data;
  };
  cookie() { return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '); }
  async register(username: string, displayName = username) {
    Object.assign(this, await this.api('POST', '/api/auth/register', { username, displayName, password: 'correct horse ' + username }));
    return this;
  }
  async login(username: string) {
    Object.assign(this, await this.api('POST', '/api/auth/login', { username, password: 'correct horse ' + username }));
    return this;
  }
  async keys() { this.crypto = await Crypto.open(this.api, this.me.id, this.session.deviceId); return this; }
  live() {
    return new Promise<this>((ok, fail) => {
      const ws = this.socket = new WebSocket(`ws://127.0.0.1:${this.server.port}/api/live`, { headers: { cookie: this.cookie(), origin: this.origin } });
      ws.on('message', (d) => { const e = JSON.parse(String(d)); this.events.push(e); if (e.t === 'ready') ok(this); });
      ws.on('error', fail);
    });
  }
  async chatWith(other: Device) { return (await this.api('POST', '/api/conversations', { userId: other.me.id })).conversation; }
  async say(conversationId: string, others: Device[], text: string, clientId = randomUUID()) {
    for (let i = 0; i < 4; i++) {
      const sealed = await this.crypto.encrypt(conversationId, others.map((o) => o.me.id), { v: 1, cid: clientId, from: this.me.id, text });
      try {
        return (await this.api('POST', `/api/conversations/${conversationId}/messages`, { clientId, ...sealed })).message;
      } catch (e) {
        if (!(e instanceof ApiError) || e.code !== 'devices_changed') throw e;
        await this.crypto.devicesChanged(e.data.users);
      }
    }
    throw new Error('devices never settled');
  }
  async read(conversationId: string) {
    await this.crypto.receive();
    const { messages } = await this.api('GET', `/api/conversations/${conversationId}/messages`);
    return Promise.all(messages.map((m: any) => this.crypto.decrypt(m).then((p) => p.text, () => '[locked]')));
  }
}
export const until = async (check: () => unknown, what: string) => {
  for (let i = 0; i < 100; i++) { if (await check()) return; await new Promise((r) => setTimeout(r, 30)); }
  throw new Error('Timed out waiting for ' + what);
};
