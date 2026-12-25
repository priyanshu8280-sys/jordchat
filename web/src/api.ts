export class ApiError extends Error {
  status: number;
  code: string;
  data: any;
  constructor(status: number, data: any) {
    super(data?.message ?? 'Something went wrong. Try again.');
    this.status = status;
    this.code = data?.code ?? 'server';
    this.data = data;
  }
}
export class Offline extends Error {
  constructor() { super('No connection. Check your internet and try again.'); }
}

let onSignedOut = () => {};
export const whenSignedOut = (f: () => void) => { onSignedOut = f; };

async function call(method: string, path: string, body?: unknown) {
  let res: Response;
  try {
    res = await fetch(path, {
      method, credentials: 'same-origin', signal: AbortSignal.timeout(30_000),
      ...(body instanceof Blob ? { headers: { 'content-type': body.type }, body } : body !== undefined && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    });
  } catch { throw new Offline(); }
  if (res.status === 502 || res.status === 503 || res.status === 504) throw new Offline();
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data);
  return data;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
let refreshing: Promise<void> | null = null;
const refresh = () => (refreshing ??= (async () => {
  try {
    // "retry" means another tab just renewed, or the last reply was lost. Both settle within 35 seconds.
    for (let i = 0; ; i++) {
      try { return void (await call('POST', '/api/auth/refresh')); } catch (e) {
        if (!(e instanceof ApiError) || e.code !== 'retry' || i > 40) throw e;
        await wait(1000);
        if (await call('GET', '/api/me').then(() => true, () => false)) return;
      }
    }
  } finally { refreshing = null; }
})());

/** Calls the server. Renews the login once when it has expired. */
export async function api(method: string, path: string, body?: unknown): Promise<any> {
  try { return await call(method, path, body); } catch (e) {
    if (!(e instanceof ApiError) || e.code !== 'signed_out') throw e;
  }
  try { await refresh(); } catch (e) {
    if (e instanceof ApiError && e.code === 'signed_out') onSignedOut();
    throw e;
  }
  return call(method, path, body);
}
