/** Messages and chats saved on this device. */
import type { Extras } from './crypto.ts';

export type Status = 'pending' | 'waiting' | 'failed' | 'sent';
export type Message = {
  key: string; conversationId: string; seq: number; id?: string; clientId: string; senderId: string;
  at: number; text: string | null; status: Status; ciphertext?: object;
  deleted?: boolean; reactions?: Record<string, string>;
} & Extras;
/** A saved copy of a starred message or post. */
export type Star = { key: string; from: string; place: string; link: string; text: string; photo?: string; at: number };
export type Peer = { id: string; username: string; displayName: string; bio: string; verified: boolean; admin?: boolean; photo?: string | null; blocked: boolean; online: boolean; lastSeenAt: string | null };
export type Chat = {
  id: string; peer: Peer; lastSeq: number; createdAt: string; muted: boolean; unread: number;
  readSeq: number; deliveredSeq: number; peerReadSeq: number; peerDeliveredSeq: number;
  /** Newest message number saved here with nothing missing before it. */
  synced: number | null;
  /** True when older messages exist that this device can never open. */
  gap: boolean;
  preview: { text: string | null; senderId: string; at: number; seq: number; status: Status } | null;
};

/** Unsent messages sort after every sent one. */
export const PENDING = 1e15;
const done = <T>(r: IDBRequest<T>) => new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });

export class Store {
  private db: IDBDatabase;
  private constructor(db: IDBDatabase) { this.db = db; }

  static async open(name: string) {
    const request = indexedDB.open(name, 2);
    request.onupgradeneeded = (e) => {
      if (e.oldVersion < 2) request.result.createObjectStore('stars', { keyPath: 'key' });
      if (e.oldVersion >= 1) return;
      const m = request.result.createObjectStore('messages', { keyPath: 'key' });
      m.createIndex('order', ['conversationId', 'seq']);
      request.result.createObjectStore('chats', { keyPath: 'id' });
      request.result.createObjectStore('info');
    };
    return new Store(await done(request));
  }
  close() { this.db.close(); }

  private at(name: string, mode: IDBTransactionMode = 'readonly') { return this.db.transaction(name, mode).objectStore(name); }

  chats(): Promise<Chat[]> { return done(this.at('chats').getAll()); }
  saveChat(chat: Chat) { return done(this.at('chats', 'readwrite').put(chat)); }
  info<T>(key: string): Promise<T | undefined> { return done(this.at('info').get(key)); }
  saveInfo(key: string, value: unknown) { return done(this.at('info', 'readwrite').put(value, key)); }

  message(key: string): Promise<Message | undefined> { return done(this.at('messages').get(key)); }
  /** Saves everything or nothing. */
  saveMessages(list: Message[]) {
    if (!list.length) return Promise.resolve();
    return new Promise<void>((ok, no) => {
      const t = this.db.transaction('messages', 'readwrite', { durability: 'strict' });
      for (const m of list) t.objectStore('messages').put(m);
      t.oncomplete = () => ok();
      t.onabort = t.onerror = () => no(t.error);
    });
  }
  deleteMessage(key: string) { return done(this.at('messages', 'readwrite').delete(key)); }

  /** Newest first page before a point, returned oldest to newest. */
  page(conversationId: string, before: number, limit: number): Promise<Message[]> {
    return new Promise((ok, no) => {
      const out: Message[] = [];
      const range = IDBKeyRange.bound([conversationId, -1], [conversationId, before], false, true);
      const cursor = this.at('messages').index('order').openCursor(range, 'prev');
      cursor.onerror = () => no(cursor.error);
      cursor.onsuccess = () => {
        const c = cursor.result;
        if (!c || out.length >= limit) return ok(out.reverse());
        // Unsent reactions and deletions wait here too, but are not messages to show.
        if (!c.value.act) out.push(c.value);
        c.continue();
      };
    });
  }
  stars(): Promise<Star[]> { return done(this.at('stars').getAll()); }
  star(s: Star) { return done(this.at('stars', 'readwrite').put(s)); }
  unstar(key: string) { return done(this.at('stars', 'readwrite').delete(key)); }

  /** Removes every chat and message, but keeps the login. */
  empty() {
    return new Promise<void>((ok, no) => {
      const t = this.db.transaction(['messages', 'chats', 'stars'], 'readwrite');
      for (const name of ['messages', 'chats', 'stars']) t.objectStore(name).clear();
      t.oncomplete = () => ok();
      t.onabort = t.onerror = () => no(t.error);
    });
  }
  /** Sent messages newer than a point, oldest first. */
  after(conversationId: string, seq: number, limit: number): Promise<Message[]> {
    return done(this.at('messages').index('order').getAll(IDBKeyRange.bound([conversationId, seq], [conversationId, PENDING], true, true), limit));
  }
  clear(conversationId: string) {
    return new Promise<void>((ok, no) => {
      const t = this.db.transaction('messages', 'readwrite');
      const cursor = t.objectStore('messages').index('order').openCursor(IDBKeyRange.bound([conversationId, -1], [conversationId, Infinity]));
      cursor.onsuccess = () => { cursor.result?.delete(); cursor.result?.continue(); };
      t.oncomplete = () => ok();
      t.onabort = t.onerror = () => no(t.error);
    });
  }

  async unsent(): Promise<Message[]> {
    const all: Message[] = await done(this.at('messages').getAll());
    return all.filter((m) => m.status === 'pending' || m.status === 'waiting').sort((a, b) => a.seq - b.seq);
  }
  async locked(): Promise<Message[]> {
    const all: Message[] = await done(this.at('messages').getAll());
    return all.filter((m) => m.ciphertext);
  }
}

/** Removes every trace of an account from this browser. */
export async function wipe() {
  localStorage.removeItem('session');
  const names = indexedDB.databases ? (await indexedDB.databases()).map((d) => d.name!) : [];
  await Promise.all(names.filter((n) => n.startsWith('jordchat')).map((n) => new Promise<void>((ok) => {
    const r = indexedDB.deleteDatabase(n);
    r.onsuccess = r.onerror = r.onblocked = () => ok();
  })));
}
