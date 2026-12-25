const env = process.env;
export const config = {
  port: Number(env.PORT ?? 8080),
  host: env.HOST ?? (env.RENDER ? '0.0.0.0' : '127.0.0.1'),
  databaseUrl: env.DATABASE_URL ?? 'postgres://jordchat@127.0.0.1:5433/jordchat',
  // Exact address the app is opened at. Requests from any other site are refused.
  origin: env.ORIGIN || env.RENDER_EXTERNAL_URL || 'http://localhost:8080',
  // Set to true only behind a proxy that overwrites X-Forwarded-For.
  trustProxy: env.TRUST_PROXY === 'true',
  // Header holding the visitor's real address, e.g. cf-connecting-ip. Set it only where the host always overwrites that header.
  clientIpHeader: env.CLIENT_IP_HEADER?.toLowerCase(),
  // Lets one person become the owner in the app. At least 12 characters, or setup stays off.
  setupCode: (env.SETUP_CODE ?? '').trim(),
  // Multiplies per-address limits. Automated tests share one address.
  limitScale: Number(env.LIMIT_SCALE ?? 1),
  liveCheckMs: Number(env.LIVE_CHECK_MS ?? 25_000),
  accessMinutes: 15,
  refreshDays: 60,
};
