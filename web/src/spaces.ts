/** Groups and channels. Unlike private chats, the server can read these. */
import { batch } from 'solid-js';
import { createStore, produce, reconcile } from 'solid-js/store';
import { api, ApiError } from './api.ts';
import { fresh, notify, plugIn, recall, recent, remember, send, startChat, state } from './engine.ts';
import { loadPhoto, shrink, toBase64 } from './images.ts';

export type Person = { id: string; displayName: string; verified: boolean; admin?: boolean; photo?: string | null; username?: string };
export type Space = {
  id: string; kind: 'group' | 'channel'; name: string; description: string; photo: string | null; membersCanPost: boolean; everyoneJoins: boolean; pinned: boolean; listed: boolean; invite: string | null; position: number; dmText: string;
  lastSeq: number; readSeq: number; joined: boolean; muted: boolean; members: number; unread: number; canPost: boolean; contact: (Person & { username: string }) | null;
  last: { text: string; author: string; at: string; photos: number } | null;
};
export type Post = {
  id: string; spaceId: string; seq: number; clientId: string; createdAt: string; deleted: boolean; text: string; pinned: boolean; author: Person;
  reply: { id: string; name: string; text: string } | null; photos: { id: string; width: number; height: number }[]; reactions: Record<string, number>; mine: string | null;
  vote: { yes: number; no: number; mine: boolean | null } | null;
  key: string; at: number; senderId: string; pending?: boolean;
};
type Raw = Omit<Post, 'key' | 'at' | 'senderId'>;

export const [spaces, set] = createStore({ list: [] as Space[], openId: null as string | null, posts: [] as Post[], pinned: [] as Post[], hasOlder: false, newFrom: null as number | null, hidden: {} as Record<string, true> });
export const spaceOf = (id: string | null) => spaces.list.find((s) => s.id === id);
export const isAdmin = () => state.me?.role === 'admin' || state.me?.role === 'owner';
const local = (p: Raw): Post => ({ ...p, key: p.clientId, at: Date.parse(p.createdAt), senderId: p.author.id });

export async function refreshSpaces() {
  const { spaces: list } = await api('GET', '/api/spaces');
  set('list', reconcile(list, { key: 'id' }));
  remember('spaces', list);
  if (spaces.openId && !spaceOf(spaces.openId)) set({ openId: null, posts: [], pinned: [] });
}
let soon = 0;
plugIn({
  start: async () => { set({ list: (await recall<Space[]>('spaces')) ?? [], openId: null, posts: [], pinned: [], hidden: (await recall<Record<string, true>>('hidden')) ?? {} }); },
  sync: async () => { await refreshSpaces(); if (spaces.openId) await loadNewest(spaces.openId); },
  live: (e) => {
    if (e.t === 'spaces') { clearTimeout(soon); soon = window.setTimeout(() => refreshSpaces().catch(() => {}), 150); }
    if (e.t === 'post') arrived(e.post, e.fresh);
  },
});

function arrived(raw: Raw, isNew: boolean) {
  const mine = raw.author.id === state.me?.id;
  if (isNew) set('list', (s) => s.id === raw.spaceId, (s) => ({
    lastSeq: raw.seq, unread: mine || !s.joined ? s.unread : s.unread + 1, last: { text: raw.text, author: raw.author.displayName, at: raw.createdAt, photos: raw.photos.length },
  }));
  else if (raw.deleted) refreshSpaces().catch(() => {});
  if (raw.spaceId !== spaces.openId) return;
  put(raw, true);
  if (isNew) markRead();
}
/** Adds or updates one post on screen. Live events do not know this person's own reaction, so it is kept. */
function put(raw: Raw, live = false) {
  batch(() => {
    set('posts', produce((list) => {
      const at = list.findIndex((p) => p.key === raw.clientId);
      if (raw.deleted) return void (at >= 0 && list.splice(at, 1));
      const next = local(raw);
      if (at < 0) {
        if (list[0] && raw.seq < list[0].seq) return;
        fresh.add(next.key);
        return void list.push(next);
      }
      const old = list[at]!;
      Object.assign(old, next, { pending: undefined }, live && { mine: old.mine, vote: next.vote && { ...next.vote, mine: old.vote?.mine ?? null } });
    }));
    const next = local(raw);
    set('pinned', (l) => (raw.pinned && !raw.deleted ? [next, ...l.filter((p) => p.id !== raw.id)] : l.filter((p) => p.id !== raw.id)));
  });
}

async function loadNewest(id: string) {
  const { posts, more, pinned } = await api('GET', `/api/spaces/${id}/posts?limit=20`);
  if (spaces.openId !== id) return;
  const list = (posts as Raw[]).map(local);
  batch(() => {
    set('posts', reconcile(list, { key: 'key' }));
    set({ hasOlder: more, pinned: pinned.map(local) });
  });
  remember('posts:' + id, list);
  return list;
}
export async function openSpace(id: string | null) {
  if (id === spaces.openId) return;
  fresh.clear();
  bottom = true;
  set({ openId: id, posts: [], pinned: [], hasOlder: false, newFrom: null });
  if (!id) return;
  const { readSeq, unread } = spaceOf(id)!;
  const saved = await recall<Post[]>('posts:' + id);
  if (spaces.openId !== id) return;
  if (saved && !spaces.posts.length) set('posts', saved);
  try {
    const list = await loadNewest(id);
    if (list && unread) set('newFrom', list.find((p) => p.seq > readSeq && p.senderId !== state.me!.id)?.seq ?? null);
  } catch { /* the saved posts stay on screen until the connection is back */ }
  markRead();
}
export async function loadOlder() {
  const id = spaces.openId, first = spaces.posts[0];
  if (!id || !first || !spaces.hasOlder) return;
  const { posts, more } = await api('GET', `/api/spaces/${id}/posts?limit=20&before=${first.seq}`).catch(() => ({ posts: [], more: true }));
  if (spaces.openId !== id || spaces.posts[0]?.key !== first.key) return;
  batch(() => { set('posts', (l) => [...(posts as Raw[]).map(local), ...l]); set('hasOlder', more); });
}

let bottom = true;
export function setBottom(at: boolean) { bottom = at; if (at) markRead(); }
export function markRead() {
  const s = spaceOf(spaces.openId);
  if (s && s.joined && bottom && !document.hidden && document.hasFocus() && (s.unread || s.readSeq < s.lastSeq)) clearSpace(s);
}
export function clearSpace(s: Space) {
  const { id, lastSeq } = s;
  set('list', (x) => x.id === id, { unread: 0, readSeq: lastSeq });
  api('POST', `/api/spaces/${id}/read`, { seq: lastSeq }).catch(() => {});
}
addEventListener('focus', markRead);
document.addEventListener('visibilitychange', markRead);

export async function muteSpace(s: Space, muted: boolean) { await api('PUT', `/api/spaces/${s.id}/mute`, { muted }); set('list', (x) => x.id === s.id, 'muted', muted); }
export async function join(s: Space, joined: boolean) {
  const { space } = await api('POST', `/api/spaces/${s.id}/${joined ? 'join' : 'leave'}`);
  set('list', (x) => x.id === s.id, space);
}

let last = { text: '', count: -1, clientId: '' };
export async function publish(spaceId: string, text: string, photos: Blob[], reply: Post | null) {
  // Sending the same thing again after an error reuses its ID, so it can never be posted twice.
  const clientId = last.text === text && last.count === photos.length ? last.clientId : crypto.randomUUID();
  last = { text, count: photos.length, clientId };
  const me = state.me!;
  if (!photos.length && spaceId === spaces.openId) {
    fresh.add(clientId);
    set('posts', (l) => [...l.filter((p) => p.key !== clientId), { id: '', spaceId, seq: Number.MAX_SAFE_INTEGER, clientId, createdAt: new Date().toISOString(), deleted: false, text, pinned: false, author: me, reply: reply && { id: reply.id, name: reply.author.displayName, text: reply.text }, photos: [], reactions: {}, mine: null, vote: null, key: clientId, at: Date.now(), senderId: me.id, pending: true }]);
  }
  try {
    const ids: string[] = [];
    for (const photo of photos) ids.push((await api('POST', '/api/post-photos', photo)).id);
    const { post } = await api('POST', `/api/spaces/${spaceId}/posts`, { clientId, text, photos: ids, replyTo: reply?.id ?? null });
    last.count = -1;
    if (spaceId === spaces.openId) put(post);
    arrived(post, true);
    clearSpace(spaceOf(spaceId)!);
  } catch (e) {
    set('posts', (l) => l.filter((p) => !(p.key === clientId && p.pending)));
    throw e;
  }
}
export async function reactTo(p: Post, emoji: string | null) {
  const before = { mine: p.mine, reactions: { ...p.reactions } };
  const next = { ...p.reactions };
  if (p.mine && next[p.mine] && !--next[p.mine]!) delete next[p.mine];
  if (emoji) next[emoji] = (next[emoji] ?? 0) + 1;
  const change = (v: typeof before) => set('posts', (x) => x.key === p.key, produce((x) => { x.mine = v.mine; x.reactions = v.reactions; }));
  change({ mine: emoji, reactions: next });
  try { await api('PUT', `/api/posts/${p.id}/reaction`, { emoji }); } catch (e) { change(before); throw e; }
}
export async function vote(p: Post, yes: boolean) {
  await api('PUT', `/api/posts/${p.id}/vote`, { yes });
  set('posts', (x) => x.key === p.key, 'vote', (v) => v && { ...v, mine: yes });
}
export function hidePosts(ids: string[]) { set('hidden', Object.fromEntries(ids.map((x) => [x, true]))); remember('hidden', spaces.hidden); }

/** Opens the chat with this group's admin and sends the post along, so the admin sees which ID is meant. */
export async function dmAdmin(p: Post) {
  const space = spaceOf(p.spaceId);
  if (!space?.contact) return;
  const chat = await startChat(space.contact);
  location.hash = '/chat/' + chat;
  const asked = (await recent(chat)).some((m) => m.post?.postId === p.id && m.senderId === state.me!.id && !m.deleted);
  if (asked) return notify('You already asked about this one. Your message is in this chat.');
  let photo: string | undefined;
  if (p.photos[0]) try { photo = await toBase64(await shrink(await loadPhoto(p.photos[0].id), 720, 60_000)); } catch { /* the text still says which one */ }
  await send(chat, space.dmText, { post: { postId: p.id, space: space.name, text: p.text.slice(0, 800), photo } });
}
export async function fetchPost(id: string): Promise<Post | null> {
  try { return local((await api('GET', '/api/posts/' + id)).post); } catch (e) { if (e instanceof ApiError && e.status === 404) return null; throw e; }
}
