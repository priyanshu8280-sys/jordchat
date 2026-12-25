/** Keeps this device and the server in step. The screens only read `state` and call the functions below. */
import { batch } from 'solid-js';
import { createStore, produce, reconcile } from 'solid-js/store';
import { api, ApiError, Offline, whenSignedOut } from './api.ts';
import type { Act, Crypto as CryptoType, Extras, Payload, Sealed } from './crypto.ts';
import { PENDING, Store, wipe, type Chat, type Message, type Peer, type Star } from './store.ts';

export type Me = { id: string; username: string; displayName: string; bio: string; verified: boolean; photo: string | null; role: 'member' | 'admin' | 'owner'; memberId: string; canMessageAnyone: boolean; showPresence: boolean; createdAt: string; recoveryCodesLeft: number };
type Session = { sessionId: string; deviceId: string };

export type ChatList = { id: string; name: string; chats: string[] };

export const [state, set] = createStore({
  phase: 'starting' as 'starting' | 'signed-out' | 'codes' | 'ready' | 'other-tab',
  me: null as Me | null,
  sessionId: '',
  codes: [] as string[],
  link: 'connecting' as 'connecting' | 'online' | 'offline',
  loaded: false,
  chats: {} as Record<string, Chat>,
  openId: null as string | null,
  messages: [] as Message[],
  hasOlder: false,
  /** First unread message when the chat was opened. */
  newFrom: null as number | null,
  typing: {} as Record<string, number>,
  lists: [] as ChatList[],
  stars: {} as Record<string, Star>,
  notice: '',
});

let store: Store;
let crypto_: CryptoType | null = null;
let stopped = true;

let noticeTimer = 0;
export function notify(text: string) {
  set('notice', text);
  clearTimeout(noticeTimer);
  noticeTimer = window.setTimeout(() => set('notice', ''), 5000);
}
export const explain = (e: unknown) => (e instanceof ApiError || e instanceof Offline ? e.message : 'Something went wrong. Try again.');

/* ---------- starting and stopping ---------- */

/** Two tabs changing the same encryption keys would damage them, so only one tab runs at a time. */
function takeOver() {
  return new Promise<void>((ready) => {
    if (!navigator.locks) return ready();
    let held = false;
    navigator.locks.request('jordchat', { steal: true }, () => {
      held = true;
      setTimeout(ready, 250); // lets the previous tab finish closing
      return new Promise(() => {});
    }).catch(() => {
      if (held) { stop(); set('phase', 'other-tab'); }
    });
  });
}

export async function start() {
  set('phase', 'starting');
  const saved = JSON.parse(localStorage.getItem('session') ?? 'null') as ({ userId: string } & Session) | null;
  if (saved) return run(saved.userId, saved);
  try {
    const { me, session } = await api('GET', '/api/me');
    await signedIn(me, session);
  } catch { set('phase', 'signed-out'); }
}

export async function signedIn(me: Me, session: Session, codes?: string[]) {
  await wipe();
  localStorage.setItem('session', JSON.stringify({ userId: me.id, ...session }));
  if (codes) set({ codes, me });
  await run(me.id, session, me);
}

async function run(userId: string, session: Session, me?: Me) {
  await takeOver();
  stopped = false;
  const name = `jordchat-${session.deviceId}`;
  store = await Store.open(name);
  if (me) await store.saveInfo('me', me);
  else me = await store.info<Me>('me');
  const chats = Object.fromEntries((await store.chats()).map((c) => [c.id, { ...c, peer: { ...c.peer, online: false } }]));
  set({ me: me ?? null, sessionId: session.sessionId, chats, loaded: Object.keys(chats).length > 0, phase: state.codes.length ? 'codes' : 'ready' });
  set({ stars: Object.fromEntries((await store.stars()).map((x) => [x.key, x])), lists: (await store.info<ChatList[]>('lists')) ?? [] });
  for (const f of onStart) await f();
  navigator.storage?.persist?.().catch(() => {});
  connect();
  const { Crypto } = await import('./crypto.ts');
  for (let pause = 1000; !stopped && !crypto_; pause = Math.min(pause * 2, 15_000)) {
    try {
      crypto_ = await Crypto.open(api, userId, session.deviceId, name + '-keys');
    } catch (e) {
      if (!(e instanceof Offline)) console.error(e);
      await new Promise((r) => setTimeout(r, pause));
    }
  }
  if (stopped) return;
  queue(fullSync);
}

function stop() {
  stopped = true;
  socket?.close();
  crypto_?.close();
  crypto_ = null;
  store?.close();
  set({ chats: {}, messages: [], openId: null, loaded: false });
}

whenSignedOut(async () => {
  if (state.phase === 'signed-out' || stopped) return;
  stop();
  await wipe();
  set({ phase: 'signed-out', me: null, codes: [] });
  notify('You were logged out on this device.');
});

export async function logOut(scope: 'this' | 'all') {
  await api('POST', '/api/auth/logout', { scope });
  stop();
  await wipe();
  location.replace('/');
}

/* ---------- groups and channels plug in here ---------- */

const beforeErase: ((m: Message, forEveryone: boolean) => Promise<unknown>)[] = [];
const onStart: (() => unknown)[] = [], onSync: (() => Promise<unknown>)[] = [], onLive: ((event: any) => void)[] = [];
export function plugIn(parts: { start: () => unknown; sync: () => Promise<unknown>; live: (event: any) => void; erase?: (m: Message, forEveryone: boolean) => Promise<unknown> }) {
  onStart.push(parts.start); onSync.push(parts.sync); onLive.push(parts.live);
  if (parts.erase) beforeErase.push(parts.erase);
}
export const remember = (key: string, value: unknown) => (stopped ? undefined : store.saveInfo(key, JSON.parse(JSON.stringify(value))));
export const recall = <T>(key: string) => store.info<T>(key);

/* ---------- one job at a time ---------- */

let chain: Promise<unknown> = Promise.resolve();
function queue(job: () => Promise<unknown>) {
  chain = chain.then(() => (stopped ? undefined : job())).catch((e) => {
    if (stopped) return;
    if (!(e instanceof Offline)) console.error(e);
    // One request can fail while the live connection stays up, so do not wait for a reconnect.
    catchUpSoon();
  });
  return chain;
}
let catchUpTimer = 0;
let catchUpPause = 2000;
function catchUpSoon() {
  clearTimeout(catchUpTimer);
  catchUpTimer = window.setTimeout(() => { if (!stopped && navigator.onLine) queue(fullSync); }, catchUpPause);
  catchUpPause = Math.min(catchUpPause * 2, 30_000);
}

/* ---------- live connection ---------- */

let socket: WebSocket | null = null;
let retry = 500;
let reconnectTimer = 0;
let heartbeat = 0;
let lastHeard = 0;

async function connect() {
  clearTimeout(reconnectTimer);
  if (stopped || (socket && socket.readyState < 2)) return;
  if (state.link !== 'offline') set('link', 'connecting');
  try {
    const { me } = await api('GET', '/api/me'); // renews the login if needed
    if (stopped) return;
    set('me', me);
    store.saveInfo('me', me);
  } catch (e) { return e instanceof ApiError && e.code === 'signed_out' ? undefined : later(); }
  if (socket && socket.readyState < 2) return;
  const ws = (socket = new WebSocket(location.origin.replace(/^http/, 'ws') + '/api/live'));
  ws.onmessage = (e) => { lastHeard = Date.now(); live(JSON.parse(e.data)); };
  ws.onclose = () => { if (socket === ws) { socket = null; later(); } };
}
function later() {
  if (stopped) return;
  set('link', 'offline');
  clearTimeout(reconnectTimer);
  reconnectTimer = window.setTimeout(connect, retry * (0.7 + Math.random() * 0.6));
  retry = Math.min(retry * 2, 15_000);
}
function connectNow() { retry = 500; if (!socket) connect(); else ping(); }
/** Phones often drop a connection without saying so. */
function ping() {
  if (socket?.readyState !== 1) return;
  const asked = Date.now();
  socket.send('{"t":"ping"}');
  setTimeout(() => { if (lastHeard < asked && socket) { const s = socket; socket = null; s.close(); later(); connectNow(); } }, 6000);
}
addEventListener('online', connectNow);
addEventListener('offline', () => { if (!stopped) set('link', 'offline'); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && !stopped) { connectNow(); markRead(); } });
addEventListener('focus', () => markRead());

function live(e: any) {
  switch (e.t) {
    case 'ready':
      retry = 500;
      set('link', 'online');
      clearInterval(heartbeat);
      heartbeat = window.setInterval(ping, 20_000);
      return void queue(fullSync);
    case 'to_device': return void queue(collectKeys);
    case 'message': return void queue(() => incoming(e.message));
    case 'chats': return void queue(refreshChats);
    case 'lists': return void queue(refreshLists);
    case 'me': return void api('GET', '/api/me').then((r) => set('me', r.me), () => {});
    case 'devices': return void queue(async () => { await crypto_?.devicesChanged([e.user]); flush(); });
    case 'new_login': return notify('Someone just logged in to your account on another device. Check Settings, then Devices.');
    case 'receipt': {
      if (!state.chats[e.conversationId]) return;
      const mine = e.userId === state.me?.id;
      set('chats', e.conversationId, (c) => mine
        ? { readSeq: Math.max(c.readSeq, e.read), unread: e.read >= c.lastSeq ? 0 : c.unread }
        : { peerReadSeq: Math.max(c.peerReadSeq, e.read), peerDeliveredSeq: Math.max(c.peerDeliveredSeq, e.delivered) });
      return void saveChat(e.conversationId);
    }
    case 'presence':
      for (const c of Object.values(state.chats)) if (c.peer.id === e.userId) set('chats', c.id, 'peer', { online: e.online, lastSeenAt: e.lastSeenAt });
      return;
    case 'typing':
      set('typing', e.conversationId, Date.now());
      setTimeout(() => { if (Date.now() - (state.typing[e.conversationId] ?? 0) >= 3900) set('typing', e.conversationId, 0); }, 4000);
      return;
    default: for (const f of onLive) f(e);
  }
}

/* ---------- receiving ---------- */

const saveChat = (id: string) => {
  const c = state.chats[id];
  return c && !stopped ? store.saveChat(JSON.parse(JSON.stringify(c))) : undefined;
};

type ServerChat = Omit<Chat, 'synced' | 'gap' | 'preview'> & { last: Sealed & { seq: number } | null };
function mergeChat({ last: _last, ...c }: ServerChat) {
  const old = state.chats[c.id];
  set('chats', c.id, reconcile({ ...c, synced: old?.synced ?? null, gap: old?.gap ?? false, preview: old?.preview ?? null }));
  return saveChat(c.id);
}

async function refreshChats() {
  const { conversations } = await api('GET', '/api/conversations');
  const ids = new Set(conversations.map((c: ServerChat) => c.id));
  batch(() => {
    for (const c of conversations) mergeChat(c);
    for (const id of Object.keys(state.chats)) if (!ids.has(id) && id !== state.openId) set('chats', produce((all) => { delete all[id]; }));
    set('loaded', true);
  });
}

async function refreshLists() { setLists((await api('GET', '/api/lists')).lists); }
export function setLists(lists: ChatList[]) { set('lists', reconcile(lists)); remember('lists', lists); }

async function fullSync() {
  await Promise.all([refreshChats(), refreshLists(), ...onSync.map((f) => f())]);
  if (!crypto_) return;
  await collectKeys();
  for (const c of Object.values(state.chats).sort((a, b) => time(b) - time(a))) if (c.synced === null || c.synced < c.lastSeq) await syncChat(c.id);
  catchUpPause = 2000;
  flush();
}
export const time = (c: Chat) => c.preview?.at ?? Date.parse(c.createdAt);

async function collectKeys() {
  if (!crypto_ || !(await crypto_.receive())) return;
  // A key can arrive after its message. Try those again.
  const opened: Message[] = [];
  for (const m of await store.locked()) {
    const payload = await open_({ id: m.id!, conversationId: m.conversationId, senderId: m.senderId, clientId: m.clientId, ciphertext: m.ciphertext!, createdAt: new Date(m.at).toISOString() });
    if (!payload) continue;
    if (payload.act) { await store.deleteMessage(m.key); await apply(m.conversationId, m.senderId, payload.act); if (state.openId === m.conversationId) set('messages', (l) => l.filter((x) => x.key !== m.key)); }
    else opened.push({ ...m, ...parts(payload), ciphertext: undefined });
  }
  await store.saveMessages(opened);
  opened.forEach(show);
}

const open_ = (m: Sealed) => crypto_!.decrypt(m).catch(() => null);
type Incoming = Sealed & { seq: number; silent?: boolean };
const keyOf = (conversationId: string, from: string, cid: string) => `${conversationId}|${from}|${cid}`;
const parts = ({ text, reply, photo, post, forwarded, act }: Payload) => ({ text, reply, photo, post, forwarded, act });

async function toLocal(m: Incoming): Promise<Message> {
  const key = keyOf(m.conversationId, m.senderId, m.clientId);
  const base = { key, conversationId: m.conversationId, seq: m.seq, id: m.id, clientId: m.clientId, senderId: m.senderId, at: Date.parse(m.createdAt), status: 'sent' as const };
  if ((m.ciphertext as { erased?: boolean }).erased) return { ...base, text: '', deleted: true };
  const known = await store.message(key);
  if (known && known.text !== null) return { ...known, ...base };
  const payload = await open_(m);
  return payload ? { ...base, ...parts(payload) } : { ...base, text: null, ciphertext: m.ciphertext };
}

/** Carries out a reaction or deletion on the message it points to. */
async function apply(conversationId: string, by: string, act: Act) {
  const target = await store.message(keyOf(conversationId, act.from, act.cid));
  if (!target || target.deleted) return;
  let next: Message;
  if (act.type === 'delete') {
    if (by !== act.from) return; // only the writer can delete for everyone
    for (const f of beforeErase) await f(target, true);
    next = { ...target, text: '', deleted: true, photo: undefined, post: undefined, reply: undefined, reactions: undefined, ciphertext: undefined };
  } else {
    const reactions = { ...target.reactions };
    if (act.emoji) reactions[by] = act.emoji; else delete reactions[by];
    next = { ...target, reactions };
  }
  await store.saveMessages([next]);
  show(next);
}

async function incoming(m: Incoming) {
  if (!crypto_) return;
  const c = state.chats[m.conversationId];
  if (!c) await mergeChat((await api('GET', '/api/conversations/' + m.conversationId)).conversation);
  else {
    if (m.seq <= (c.synced ?? 0)) return;
    set('chats', c.id, { lastSeq: Math.max(c.lastSeq, m.seq), unread: m.silent || m.senderId === state.me!.id ? c.unread : c.unread + 1 });
    set('typing', c.id, 0);
    if (c.synced === m.seq - 1) return store_(c.id, [await toLocal(m)], m.seq);
  }
  await syncChat(m.conversationId);
}

/** Saves first, then moves the marker, so a crash in between repeats work instead of losing a message. */
async function store_(id: string, list: Message[], synced: number) {
  const visible = list.filter((m) => !m.act);
  await store.saveMessages(visible);
  batch(() => { visible.forEach(show); set('chats', id, 'synced', synced); });
  for (const m of list) if (m.act) await apply(id, m.senderId, m.act);
  await saveChat(id);
  receipts(id);
}

async function syncChat(id: string) {
  const chat = state.chats[id]!;
  if (chat.synced === null) {
    // First time on this device. Messages sent before it joined were never locked for it.
    const { messages } = await api('GET', `/api/conversations/${id}/messages?limit=50`);
    await crypto_!.receive();
    const local = (await Promise.all(messages.map(toLocal))).filter((m: Message) => m.text !== null);
    set('chats', id, 'gap', local.length < messages.length || messages[0]?.seq > 1);
    return store_(id, local, Math.max(chat.lastSeq, messages.at(-1)?.seq ?? 0));
  }
  for (;;) {
    const { messages } = await api('GET', `/api/conversations/${id}/messages?after=${state.chats[id]!.synced}&limit=50`);
    if (!messages.length) return;
    await crypto_!.receive();
    await store_(id, await Promise.all(messages.map(toLocal)), messages.at(-1).seq);
    if (messages.length < 50) return;
  }
}

/** One line for the chat list. */
export const summary = (m: Pick<Message, 'text' | 'deleted' | 'photo' | 'post'>) =>
  m.deleted ? 'Message deleted' : m.text === null ? null : m.post ? `Asked about an ID: ${m.text}` : m.photo ? '📷 ' + (m.text || 'Photo') : m.text;

/** Messages that just appeared, so the screen animates them once. */
export const fresh = new Set<string>();

/** Puts a message on screen in its right place. */
function show(m: Message) {
  batch(() => {
    const p = state.chats[m.conversationId]?.preview;
    if (state.chats[m.conversationId] && (!p || m.seq >= p.seq || p.seq >= PENDING))
      set('chats', m.conversationId, 'preview', { text: summary(m), senderId: m.senderId, at: m.at, seq: m.seq, status: m.status });
    if (m.conversationId !== state.openId) return;
    set('messages', produce((list) => {
      const at = list.findIndex((x) => x.key === m.key);
      if (at < 0 && state.hasOlder && list[0] && m.seq < list[0].seq) return; // belongs to a part not loaded yet
      const old = at >= 0 ? list.splice(at, 1)[0]! : null;
      let i = list.length;
      while (i && list[i - 1]!.seq > m.seq) i--;
      // Keeping the same object keeps the same bubble on screen when only its ticks change.
      list.splice(i, 0, old ? Object.assign(old, { ciphertext: undefined }, m) : m);
      if (!old) fresh.add(m.key);
    }));
  });
}

/* ---------- receipts ---------- */

const looking = (id: string) => state.openId === id && !document.hidden && document.hasFocus() && atBottom;
let atBottom = true;
export function setAtBottom(value: boolean) { atBottom = value; if (value) markRead(); }

const sentReceipts = new Map<string, { delivered: number; read: number }>();
function receipts(id: string) {
  const c = state.chats[id];
  if (!c || c.synced === null) return;
  const last = sentReceipts.get(id) ?? { delivered: c.deliveredSeq, read: c.readSeq };
  const read = looking(id) ? c.synced : Math.max(last.read, c.readSeq);
  if (c.synced <= last.delivered && read <= last.read) return;
  sentReceipts.set(id, { delivered: c.synced, read });
  if (looking(id)) { set('chats', id, { unread: 0, readSeq: read }); saveChat(id); }
  api('POST', `/api/conversations/${id}/receipts`, { delivered: c.synced, read }).catch(() => sentReceipts.delete(id));
}
export const markRead = () => { if (state.openId && !stopped) receipts(state.openId); };

/* ---------- sending ---------- */

export async function send(conversationId: string, text: string, extras: Extras = {}) {
  const clientId = crypto.randomUUID();
  const at = Date.now();
  const m: Message = { ...extras, key: keyOf(conversationId, state.me!.id, clientId), conversationId, seq: PENDING + at, clientId, senderId: state.me!.id, at, text, status: 'pending' };
  if (extras.act) await apply(conversationId, m.senderId, extras.act);
  else show(m);
  await store.saveMessages([m]);
  saveChat(conversationId);
  flush();
}
const pointAt = (m: Message) => ({ cid: m.clientId, from: m.senderId });
export const react = (m: Message, emoji: string | null) => send(m.conversationId, '', { act: { type: 'react', ...pointAt(m), emoji } });
export async function deleteForEveryone(m: Message) {
  if (m.seq >= PENDING) return discardMessage(m);
  await send(m.conversationId, '', { act: { type: 'delete', ...pointAt(m) } });
}

export async function star(s: Star) {
  if (state.stars[s.key]) { await store.unstar(s.key); set('stars', produce((all) => { delete all[s.key]; })); }
  else { const copy = JSON.parse(JSON.stringify(s)); await store.star(copy); set('stars', s.key, copy); }
}

let flushing = false;
let again = false;
export async function flush() {
  if (flushing) return void (again = true);
  flushing = true;
  try {
    do {
      again = false;
      const stuck = new Set<string>(); // keeps each chat in order
      for (const m of stopped || !crypto_ ? [] : await store.unsent()) {
        if (stuck.has(m.conversationId)) continue;
        try { await deliver(m); } catch (e) {
          stuck.add(m.conversationId);
          if (stopped) return;
          if (e instanceof Offline) return catchUpSoon();
          if (!(e instanceof ApiError)) throw e;
          if (e.code === 'too_many') { setTimeout(flush, (e.data.retryAfter + 1) * 1000); continue; }
          if (e.code === 'signed_out') return;
          if (e.status >= 500) { setTimeout(flush, 5000); continue; }
          if (m.act && e.code !== 'no_devices') { await store.deleteMessage(m.key); notify(e.message); continue; }
          const next: Message = { ...m, status: e.code === 'no_devices' ? 'waiting' : 'failed' };
          await store.saveMessages([next]);
          if (!m.act) show(next);
          if (e.code !== 'no_devices') notify(e.message);
        }
      }
    } while (again);
  } catch (e) { console.error(e); } finally { flushing = false; }
}

async function deliver(m: Message) {
  const peer = state.chats[m.conversationId]?.peer.id;
  if (!peer) return;
  for (let i = 0; ; i++) {
    try {
      const sealed = await crypto_!.encrypt(m.conversationId, [peer], JSON.parse(JSON.stringify({ v: 1, cid: m.clientId, from: m.senderId, ...parts(m as unknown as Payload) })));
      const { message } = await api('POST', `/api/conversations/${m.conversationId}/messages`, { clientId: m.clientId, ...sealed, ...(m.act && { silent: true }), ...(m.act?.type === 'delete' && { erases: m.act.cid }) });
      // Read it again: a reaction or deletion may have changed it while it was on its way.
      const sent: Message = { ...((await store.message(m.key)) ?? m), id: message.id, seq: message.seq, at: Date.parse(message.createdAt), status: 'sent' };
      if (m.act) await store.deleteMessage(m.key);
      else { await store.saveMessages([sent]); show(sent); }
      const c = state.chats[m.conversationId]!;
      set('chats', c.id, { lastSeq: Math.max(c.lastSeq, sent.seq), readSeq: Math.max(c.readSeq, sent.seq), ...((c.synced ?? 0) === sent.seq - 1 && { synced: sent.seq }) });
      if (state.chats[c.id]!.synced !== sent.seq) queue(() => syncChat(c.id)); // something arrived in between
      return void saveChat(c.id);
    } catch (e) {
      if (!(e instanceof ApiError) || e.code !== 'devices_changed' || i >= 4) throw e;
      await crypto_!.devicesChanged(e.data.users);
    }
  }
}
export async function retryMessage(m: Message) {
  const next: Message = { ...JSON.parse(JSON.stringify(m)), status: 'pending' };
  await store.saveMessages([next]);
  show(next);
  flush();
}
export async function discardMessage(m: Message) {
  if (m.seq < PENDING) for (const f of beforeErase) await f(m, false);
  await store.deleteMessage(m.key);
  set('messages', (l) => l.filter((x) => x.key !== m.key));
  const [last] = await store.page(m.conversationId, Infinity, 1);
  set('chats', m.conversationId, 'preview', last ? { text: summary(last), senderId: last.senderId, at: last.at, seq: last.seq, status: last.status } : null);
  saveChat(m.conversationId);
}

/* ---------- opening chats ---------- */

export async function openChat(id: string | null) {
  if (id === state.openId) return;
  atBottom = true;
  const c = id ? state.chats[id] : undefined;
  batch(() => set({ openId: c ? id : null, messages: [], hasOlder: false, newFrom: c?.unread ? c.readSeq + 1 : null }));
  if (!c) return;
  const page = await store.page(c.id, Infinity, 20);
  if (state.openId !== id) return;
  fresh.clear();
  set({ messages: page, hasOlder: page.length === 20 });
  markRead();
}
export async function loadOlder() {
  const id = state.openId;
  const first = state.messages[0];
  if (!id || !first || !state.hasOlder) return;
  const page = await store.page(id, first.seq, 20);
  if (state.openId !== id || state.messages[0]?.key !== first.key) return;
  batch(() => { set('messages', (l) => [...page, ...l]); set('hasOlder', page.length === 20); });
}

export async function startChat(user: Pick<Peer, 'id'>) {
  const { conversation } = await api('POST', '/api/conversations', { userId: user.id });
  await mergeChat(conversation);
  if (state.chats[conversation.id]!.synced === null && conversation.lastSeq === 0) set('chats', conversation.id, 'synced', 0);
  saveChat(conversation.id);
  return conversation.id as string;
}
export async function mute(id: string, muted: boolean) {
  set('chats', id, 'muted', muted);
  try { await api('PUT', `/api/conversations/${id}/mute`, { muted }); saveChat(id); } catch (e) { set('chats', id, 'muted', !muted); notify(explain(e)); }
}
/** Clears the unread count without opening the chat. */
export function clearUnread(id: string) {
  const c = state.chats[id]!;
  set('chats', id, { unread: 0, readSeq: c.lastSeq });
  saveChat(id);
  api('POST', `/api/conversations/${id}/receipts`, { read: c.lastSeq }).catch((e) => notify(explain(e)));
}
/** After everything was erased on the server. */
export async function emptyDevice() { await store.empty(); location.replace('/'); }
export const storedAfter = (id: string, seq: number, limit: number) => store.after(id, seq, limit);
/** Empties a chat on this device. The backup is made first, see backup.ts. */
export async function forget(id: string) {
  await store.clear(id);
  batch(() => { if (state.openId === id) set({ messages: [], hasOlder: false, newFrom: null }); set('chats', id, { preview: null, gap: false, unread: 0 }); });
  await saveChat(id);
}
/** Puts recovered messages back. Anything already here stays as it is. */
export async function restore(list: Message[]) {
  const missing: Message[] = [];
  for (const m of list) if (state.chats[m.conversationId] && !(await store.message(m.key))) missing.push(m);
  await store.saveMessages(missing);
  for (const id of new Set(missing.map((m) => m.conversationId))) {
    const [last] = await store.page(id, Infinity, 1);
    if (last) set('chats', id, { gap: false, preview: { text: summary(last), senderId: last.senderId, at: last.at, seq: last.seq, status: last.status } });
    await saveChat(id);
    if (state.openId === id) { set('openId', null); await openChat(id); }
  }
  return missing.length;
}
/** Fetches everything new now. Loads the newest app version first when there is one. */
export async function refresh() {
  const page = await fetch('/', { cache: 'no-store' }).then((r) => r.text(), () => { throw new Offline(); });
  const newest = /assets\/index-[\w-]+\.js/.exec(page)?.[0];
  if (newest && !document.querySelector(`script[src$="${newest}"]`)) return location.reload();
  connectNow();
  await queue(fullSync);
}
export const recent = (id: string) => store.page(id, Infinity, 40);
export async function block(chatId: string, blocked: boolean) {
  await api(blocked ? 'PUT' : 'DELETE', '/api/blocks/' + state.chats[chatId]!.peer.id);
  set('chats', chatId, 'peer', { blocked, ...(blocked && { online: false, lastSeenAt: null }) });
  saveChat(chatId);
}
export async function updateMe(change: Partial<Me>) {
  const { me } = await api('PATCH', '/api/me', change);
  set('me', me);
  store.saveInfo('me', me);
}
/** Saves a new photo, or removes it when given null. */
export async function savePhoto(photo: Blob | null) {
  const { me } = await api(photo ? 'PUT' : 'DELETE', '/api/me/photo', photo ?? undefined);
  set('me', me);
  store.saveInfo('me', me);
}
export const setMe = (change: Partial<Me>) => { set('me', change); store.saveInfo('me', JSON.parse(JSON.stringify(state.me))); };
export const safetyCode = (peerId: string) => (crypto_ ? crypto_.safetyCode(peerId) : Promise.resolve(null));
let typedAt = 0;
export function typing() {
  if (!state.openId || Date.now() - typedAt < 2500 || socket?.readyState !== 1) return;
  typedAt = Date.now();
  socket.send(JSON.stringify({ t: 'typing', conversationId: state.openId }));
}
