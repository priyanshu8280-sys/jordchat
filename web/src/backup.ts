/** Keeps a locked copy of private chats, so they can be recovered after a cleared chat, a lost phone or a reset. */
import { createStore } from 'solid-js/store';
import { api, ApiError } from './api.ts';
import { forget, notify, plugIn, recall, remember, restore, state, storedAfter } from './engine.ts';
import { PENDING, type Message } from './store.ts';
import type { Entry } from './vault.ts';

type Request = { id: string; status: 'pending' | 'approved' | 'refused' | 'done'; note: string; createdAt: string };
export const [backup, set] = createStore({ vault: null as { id: string; publicKey: string } | null, keepDays: 180, covered: {} as Record<string, number>, told: true, request: null as Request | null, packets: 0, waiting: 0 });
type Extra = { conversationId: string; entry: Entry };
let extras: Extra[] = [];

const entry = (m: Message): Entry => JSON.parse(JSON.stringify({ id: m.id, cid: m.clientId, seq: m.seq, from: m.senderId, at: m.at, text: m.text ?? '', photo: m.photo ? true : undefined, deleted: m.deleted || undefined, forwarded: m.forwarded, reply: m.reply, post: m.post && { ...m.post, photo: undefined } }));

export async function refreshBackup() {
  const { vault, covered, keepDays } = await api('GET', '/api/backup');
  set({ vault, keepDays });
  set('covered', covered);
  const { request, packets } = await api('GET', '/api/recovery');
  set({ request, packets });
}
export async function countWaiting() {
  if (state.me?.role === 'member') return;
  try { set('waiting', (await api('GET', '/api/admin/recoveries')).requests.filter((r: { status: string }) => r.status === 'pending').length); } catch { /* the panel is closed, so the count is not known */ }
}

plugIn({
  start: async () => { extras = (await recall<Extra[]>('backupExtras')) ?? []; set({ told: (await recall<boolean>('backupTold')) ?? false }); },
  sync: async () => { await refreshBackup(); await countWaiting(); setTimeout(run, 1500); },
  live: (e) => {
    if (e.t === 'backup') refreshBackup().catch(() => {});
    if (e.t !== 'recovery') return;
    if (state.me?.role !== 'member') { notify('Someone asked to recover their chats. See Admin panel, Recovery.'); set('waiting', (n) => n + 1); }
    refreshBackup().then(() => { if (backup.request?.status === 'approved') notify('Your chat recovery was approved. Ask the admin for the code, then open Settings, Recover chats.'); }, () => {});
  },
  erase: async (m, forEveryone) => {
    if (m.text === null || m.deleted) return;
    if (m.seq > (backup.covered[m.conversationId] ?? 0)) extras.push({ conversationId: m.conversationId, entry: entry(m) });
    if (forEveryone) extras.push({ conversationId: m.conversationId, entry: { ...entry(m), text: '', photo: undefined, post: undefined, reply: undefined, deleted: true } });
    remember('backupExtras', extras);
  },
});
export function agree() { set('told', true); remember('backupTold', true); run(); }

let running: Promise<void> | null = null;
/** Sends everything not backed up yet. Nothing is sent before the person has seen the notice about it. */
export const run = () => (running ??= work().catch((e) => { if (e instanceof ApiError && e.code === 'vault_changed') refreshBackup().catch(() => {}); }).finally(() => { running = null; }));
async function work() {
  const vault = backup.vault, me = state.me;
  if (!vault || !me || !backup.told) return;
  const { seal } = await import('./vault.ts');
  const put = async (conversationId: string, toSeq: number, entries: Entry[]) => {
    await api('POST', '/api/backup', await seal(vault.publicKey, me.id, { conversationId, vaultId: vault.id, toSeq }, entries));
    set('covered', conversationId, Math.max(toSeq, backup.covered[conversationId] ?? 0));
  };
  for (const id of new Set(extras.map((x) => x.conversationId))) {
    const mine = extras.filter((x) => x.conversationId === id);
    await put(id, backup.covered[id] ?? 0, mine.map((x) => x.entry));
    extras = extras.filter((x) => !mine.includes(x));
    remember('backupExtras', extras);
  }
  for (const c of Object.values(state.chats)) {
    for (;;) {
      const list = (await storedAfter(c.id, backup.covered[c.id] ?? 0, 150)).filter((m) => m.seq < PENDING);
      if (!list.length) break;
      const readable = list.filter((m) => m.text !== null);
      if (readable.length) await put(c.id, list.at(-1)!.seq, readable.map(entry));
      else set('covered', c.id, list.at(-1)!.seq);
    }
  }
}
setInterval(() => { if (!document.hidden && navigator.onLine && state.phase === 'ready') run(); }, 60_000);
document.addEventListener('visibilitychange', () => { if (document.hidden && state.phase === 'ready') run(); });

export async function clearChat(id: string) {
  await running;
  if (backup.vault) { set('told', true); remember('backupTold', true); await work(); }
  await forget(id);
}

export async function askRecovery(reason: string) { await run(); const { request } = await api('POST', '/api/recovery', { reason }); set('request', request); }
export async function recover(code: string) {
  const { openAsPerson } = await import('./vault.ts');
  const { salt, packets } = await api('GET', '/api/recovery/packets');
  const found = await openAsPerson(code, salt, state.me!.id, packets);
  const all = new Map<string, Message>();
  for (const { conversationId, entries } of found) for (const e of entries) {
    const key = `${conversationId}|${e.from}|${e.cid}`;
    if (all.get(key)?.deleted) continue;
    all.set(key, { key, conversationId, seq: e.seq, id: e.id, clientId: e.cid, senderId: e.from, at: e.at, text: e.photo ? `${e.text ? e.text + '\n' : ''}(Photo, not in the backup)` : e.text, status: 'sent', ...(e.reply && { reply: e.reply }), ...(e.post && { post: e.post }), ...(e.forwarded && { forwarded: true }), ...(e.deleted && { deleted: true }) });
  }
  const n = await restore([...all.values()]);
  await api('POST', '/api/recovery/done');
  await refreshBackup();
  return n;
}
