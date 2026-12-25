import { existsSync } from 'node:fs';
import { isIP } from 'node:net';
import { fileURLToPath } from 'node:url';
import cookie from '@fastify/cookie';
import files from '@fastify/static';
import Fastify from 'fastify';
import { config } from './config.ts';
import type { Db } from './db.ts';
import { AppError } from './errors.ts';
import { Hub } from './hub.ts';
import { sweepBuckets } from './limits.ts';
import { live } from './live.ts';
import { accountRoutes, publicAccountRoutes } from './routes-account.ts';
import { adminRoutes } from './routes-admin.ts';
import { chatRoutes } from './routes-chat.ts';
import { keyRoutes } from './routes-keys.ts';
import { photoRoutes } from './routes-photo.ts';
import { keepDays, recoveryRoutes } from './routes-recovery.ts';
import { setupRoutes } from './routes-setup.ts';
import { spaceRoutes } from './routes-spaces.ts';
import type { Auth } from './sessions.ts';
import { findAuth, revokeSessions } from './sessions.ts';

declare module 'fastify' {
  interface FastifyRequest { auth: Auth }
}

const csp = [
  "default-src 'none'", "script-src 'self' 'wasm-unsafe-eval'", "style-src 'self'", "img-src 'self' data: blob:", "font-src 'self'",
  `connect-src 'self' ${config.origin.replace(/^http/, 'ws')}`, "manifest-src 'self'", "worker-src 'self'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
].join('; ');

export async function buildApp(db: Db, { log = true } = {}) {
  const app = Fastify({ logger: log ? { level: 'warn' } : false, trustProxy: config.trustProxy, bodyLimit: 20_000 });
  const hub = new Hub();
  await app.register(cookie);
  app.decorateRequest('auth');

  app.addHook('onRequest', async (req, reply) => {
    const address = config.clientIpHeader && req.headers[config.clientIpHeader];
    if (typeof address === 'string' && isIP(address)) Object.defineProperty(req, 'ip', { value: address });
    reply.headers({
      'content-security-policy': csp, 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cross-origin-opener-policy': 'same-origin',
      'cross-origin-resource-policy': 'same-origin', 'permissions-policy': 'camera=(self), microphone=(), geolocation=(), payment=()',
      ...(config.origin.startsWith('https') && { 'strict-transport-security': 'max-age=31536000' }),
    });
    if (!req.url.startsWith('/api/')) return;
    reply.header('cache-control', 'no-store');
    // Another website cannot make a visitor's browser change anything here.
    if (req.method !== 'GET' && req.headers.origin !== config.origin) throw new AppError(403, 'wrong_origin', 'Request refused.');
  });

  app.setErrorHandler((error: any, req, reply) => {
    if (error instanceof AppError) return reply.status(error.status).send({ code: error.code, message: error.message, ...error.extra });
    if (error.validation || (error.statusCode >= 400 && error.statusCode < 500)) return reply.status(error.statusCode ?? 400).send({ code: 'bad_request', message: 'That request was not valid.' });
    req.log.error(error);
    return reply.status(500).send({ code: 'server', message: 'Something went wrong. Try again.' });
  });

  app.get('/api/health', async () => ({ ok: Boolean(await db.query('SELECT 1')) }));
  publicAccountRoutes(app, db, hub);

  const signedIn = (routes: (app: any, db: Db, hub: Hub) => void) =>
    app.register(async (scope) => {
      scope.addHook('preValidation', async (req) => {
        const auth = await findAuth(db, req.cookies);
        if (!auth) throw new AppError(401, 'signed_out', 'Please log in again.');
        req.auth = auth;
      });
      routes(scope, db, hub);
    });
  await signedIn(accountRoutes);
  await signedIn(chatRoutes);
  await signedIn(keyRoutes);
  await signedIn(photoRoutes);
  await signedIn(spaceRoutes);
  await signedIn(recoveryRoutes);
  await signedIn(setupRoutes);
  await signedIn(adminRoutes);

  const web = fileURLToPath(new URL('../../web/dist', import.meta.url));
  if (existsSync(web)) {
    await app.register(files, {
      root: web, cacheControl: false, preCompressed: true,
      setHeaders: (res, path) => void res.header('cache-control', path.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache'),
    });
  }
  app.setNotFoundHandler((req, reply) =>
    req.method === 'GET' && !req.url.startsWith('/api/') && existsSync(web) && !/\.\w+$/.test(req.url.split('?')[0]!)
      ? reply.sendFile('index.html') : reply.status(404).send({ code: 'not_found', message: 'Not found.' }));

  const stopLive = live(app.server, db, hub);
  const tidy = async () => {
    sweepBuckets();
    await db.query('DELETE FROM rate_limits WHERE resets_at < now()');
    await db.query("DELETE FROM used_refresh_tokens WHERE used_at < now() - interval '90 days'");
    await db.query("DELETE FROM backups WHERE created_at < now() - $1 * interval '1 day'", [keepDays]);
    await db.query("DELETE FROM post_photos f WHERE post_id IS NULL AND created_at < now() - interval '1 day' AND NOT EXISTS (SELECT 1 FROM spaces WHERE photo_id = f.id)");
    for (const r of (await db.query('SELECT DISTINCT user_id, id FROM sessions WHERE revoked_at IS NULL AND refresh_expires_at < now()')).rows)
      (await revokeSessions(db, hub, r.user_id, { only: r.id })).close();
  };
  const timer = setInterval(() => tidy().catch((e) => app.log.error(e)), 600_000);
  app.addHook('preClose', async () => { clearInterval(timer); stopLive(); });
  return app;
}
