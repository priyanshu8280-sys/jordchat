/**
 * Locks chat backups. Standard browser cryptography only: each packet has its own AES-256-GCM key,
 * wrapped with the vault's RSA-OAEP key. The vault's private key is locked with a code that never leaves the owner's hands.
 */
const letters = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';
const rounds = 310_000;
type Bytes = Uint8Array<ArrayBuffer>;
export type Locked = { salt: string; iv: string; data: string };
export type Entry = { id?: string; cid: string; seq: number; from: string; at: number; text: string; photo?: true; deleted?: true; forwarded?: boolean; reply?: { cid: string; from: string; text: string }; post?: { postId: string; space: string; text: string } };
export type Packet = { id: string; conversationId: string; vaultId: string; toSeq: number; count: number; iv: string; key: string; data: string; createdAt: string };

const utf8 = (s: string) => new TextEncoder().encode(s) as Bytes;
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n)) as Bytes;
export const encode = (b: ArrayBuffer | Bytes) => { let s = ''; const u = new Uint8Array(b); for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s); };
export const decode = (s: string) => Uint8Array.from(atob(s.replace(/\s/g, '')), (c) => c.charCodeAt(0)) as Bytes;

/** 20 characters, about 98 bits. Not guessable, even by someone holding the whole database. */
export function newCode() {
  let out = '';
  while (out.length < 20) for (const n of random(32)) if (n < 240 && out.length < 20) out += letters[n % letters.length];
  return out.match(/.{4}/g)!.join('-');
}
async function codeKey(code: string, salt: Bytes, use: KeyUsage) {
  const base = await crypto.subtle.importKey('raw', utf8(code.toUpperCase().replace(/[^A-Z0-9]/g, '')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: rounds }, base, { name: 'AES-GCM', length: 256 }, false, [use]);
}
const pipe = async (data: Bytes, through: CompressionStream | DecompressionStream) => new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(through as any)).arrayBuffer()) as Bytes;

export async function makeVault() {
  const pair = await crypto.subtle.generateKey({ name: 'RSA-OAEP', modulusLength: 3072, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['encrypt', 'decrypt']);
  const code = newCode(), salt = random(16), iv = random(12);
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await codeKey(code, salt, 'encrypt'), await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  return { code, publicKey: encode(await crypto.subtle.exportKey('spki', pair.publicKey)), lockedKey: { salt: encode(salt), iv: encode(iv), data: encode(data) } };
}
export async function openVault(locked: Locked, code: string) {
  let raw: ArrayBuffer;
  try { raw = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: decode(locked.iv) }, await codeKey(code, decode(locked.salt), 'decrypt'), decode(locked.data)); } catch { throw new Error('That code does not open the backup.'); }
  return crypto.subtle.importKey('pkcs8', raw, { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['decrypt']);
}

/** Ties a packet to its owner and chat, so it cannot be passed off as another one. */
const label = (userId: string, p: { conversationId: string; vaultId: string; toSeq: number }) => utf8(['jordchat-backup-1', userId, p.conversationId, p.vaultId, p.toSeq].join('|'));

export async function seal(publicKey: string, userId: string, where: { conversationId: string; vaultId: string; toSeq: number }, entries: Entry[]) {
  const vault = await crypto.subtle.importKey('spki', decode(publicKey), { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt']);
  const raw = random(32), iv = random(12);
  const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt']);
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: label(userId, where) }, key, await pipe(utf8(JSON.stringify(entries)), new CompressionStream('gzip')));
  return { ...where, count: entries.length, iv: encode(iv), key: encode(await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, vault, raw)), data: encode(data) };
}
export const packetKey = async (vault: CryptoKey, p: Packet) => new Uint8Array(await crypto.subtle.decrypt({ name: 'RSA-OAEP' }, vault, decode(p.key))) as Bytes;
export async function openPacket(raw: Bytes, userId: string, p: Omit<Packet, 'key'>): Promise<Entry[]> {
  const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
  const data = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: decode(p.iv), additionalData: label(userId, p) }, key, decode(p.data)) as ArrayBuffer;
  return JSON.parse(new TextDecoder().decode(await pipe(new Uint8Array(data), new DecompressionStream('gzip'))));
}

/** Locks the packet keys again with a fresh one-time code for one person. */
export async function lockForPerson(keys: Record<string, Bytes>) {
  const code = newCode(), salt = random(16), key = await codeKey(code, salt, 'encrypt');
  const out: Record<string, { iv: string; data: string }> = {};
  for (const [id, raw] of Object.entries(keys)) { const iv = random(12); out[id] = { iv: encode(iv), data: encode(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf8(id) }, key, raw)) }; }
  return { code, salt: encode(salt), keys: out };
}
export async function openAsPerson(code: string, salt: string, userId: string, packets: (Omit<Packet, 'key'> & { locked: { iv: string; data: string } })[]) {
  const key = await codeKey(code, decode(salt), 'decrypt');
  const out: { conversationId: string; entries: Entry[] }[] = [];
  for (const p of packets) {
    let raw: ArrayBuffer;
    try { raw = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: decode(p.locked.iv), additionalData: utf8(p.id) }, key, decode(p.locked.data)); } catch { throw new Error('That code is not right. Check it with the admin.'); }
    out.push({ conversationId: p.conversationId, entries: await openPacket(new Uint8Array(raw), userId, p) });
  }
  return out;
}
