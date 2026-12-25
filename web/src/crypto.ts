/**
 * End-to-end encryption. Uses the Matrix project's reviewed Rust library (Olm and Megolm).
 * Nothing here invents cryptography: this file only moves the library's requests to our server.
 */
import {
  CollectStrategy, DecryptionSettings, DeviceId, DeviceLists, EncryptionSettings, initAsync, OlmMachine, RequestType, RoomId, TrustRequirement, UserId,
} from '@matrix-org/matrix-sdk-crypto-wasm';

export type Api = (method: string, path: string, body?: unknown) => Promise<any>;
export type Quote = { cid: string; from: string; text: string };
/** A group post sent along, so the other person sees exactly which one is meant. */
export type SharedPost = { postId: string; space: string; text: string; photo?: string };
export type Act = { type: 'react'; cid: string; from: string; emoji: string | null } | { type: 'delete'; cid: string; from: string };
/** Everything here is sealed. Photos are small JPEGs in base64. */
export type Extras = { reply?: Quote; photo?: string; post?: SharedPost; forwarded?: boolean; act?: Act };
export type Payload = { v: 1; cid: string; from: string; text: string } & Extras;
export type Sealed = { id: string; conversationId: string; senderId: string; clientId: string; ciphertext: object; createdAt: string };

const user = (id: string) => new UserId(`@${id}:jordchat`);
const room = (id: string) => new RoomId(`!${id}:jordchat`);
const DAY = 86_400_000_000n; // microseconds

export class Crypto {
  private api: Api;
  private me: string;
  private machine: OlmMachine;
  private queue: Promise<unknown> = Promise.resolve();

  private constructor(api: Api, me: string, machine: OlmMachine) {
    this.api = api;
    this.me = me;
    this.machine = machine;
  }

  static async open(api: Api, me: string, deviceId: string, store?: string) {
    await initAsync();
    const machine = await OlmMachine.initialize(user(me), new DeviceId(deviceId), store);
    machine.roomKeyRequestsEnabled = false;
    machine.roomKeyForwardingEnabled = false;
    const crypto = new Crypto(api, me, machine);
    await crypto.run(() => crypto.pump()).catch(() => {}); // offline is fine: every sync tries again
    return crypto;
  }

  close() {
    return this.run(async () => this.machine.close());
  }

  /** One job at a time, so two sends cannot mix up the key state. */
  private run<T>(job: () => Promise<T>): Promise<T> {
    const next = this.queue.then(job, job);
    this.queue = next.catch(() => {});
    return next;
  }

  private async send(request: { id?: string; type: RequestType; body: string; event_type?: string; txn_id?: string }) {
    const body = JSON.parse(request.body);
    let answer: unknown;
    if (request.type === RequestType.KeysUpload) answer = await this.api('POST', '/api/keys/upload', body);
    else if (request.type === RequestType.KeysQuery) answer = await this.api('POST', '/api/keys/query', body);
    else if (request.type === RequestType.KeysClaim) answer = await this.api('POST', '/api/keys/claim', body);
    else if (request.type === RequestType.ToDevice) answer = await this.api('PUT', `/api/to-device/${request.event_type}/${encodeURIComponent(request.txn_id!)}`, body);
    else return;
    if (request.id) await this.machine.markRequestAsSent(request.id, request.type, JSON.stringify(answer));
  }

  private async pump() {
    for (const request of await this.machine.outgoingRequests()) await this.send(request as any);
  }

  /** Collects sealed keys other devices sent us. Returns true when something arrived. */
  receive() {
    return this.run(async () => {
      let any = false;
      for (;;) {
        const batch = await this.api('GET', '/api/to-device');
        await this.machine.receiveSyncChanges(
          JSON.stringify(batch.events), new DeviceLists(), new Map([['signed_curve25519', batch.oneTimeKeys]]),
          new Set(batch.fallbackUnused ? ['signed_curve25519'] : []), new DecryptionSettings(TrustRequirement.Untrusted));
        if (batch.events.length) {
          any = true;
          await this.api('POST', '/api/to-device/ack', { upTo: batch.upTo });
        }
        await this.pump();
        if (!batch.more) return any;
      }
    });
  }

  devicesChanged(ids: string[]) {
    return this.run(async () => {
      await this.machine.receiveSyncChanges('[]', new DeviceLists(ids.map(user)), new Map());
    });
  }

  /** Locks a message for every current device of everyone in the chat. */
  encrypt(conversationId: string, others: string[], payload: Payload) {
    return this.run(async () => {
      const everyone = [this.me, ...others];
      await this.machine.updateTrackedUsers(everyone.map(user));
      await this.pump();
      const claim = await this.machine.getMissingSessions(everyone.map(user));
      if (claim) await this.send(claim as any);
      const settings = new EncryptionSettings();
      settings.rotationPeriodMessages = 100n;
      settings.rotationPeriod = 7n * DAY;
      settings.sharingStrategy = CollectStrategy.allDevices();
      for (const request of await this.machine.shareRoomKey(room(conversationId), everyone.map(user), settings)) await this.send(request as any);
      const ciphertext = JSON.parse(await this.machine.encryptRoomEvent(room(conversationId), 'jordchat.message', JSON.stringify(payload)));
      const own = this.machine.deviceId.toString();
      const devices: string[] = [];
      for (const id of everyone)
        for (const d of (await this.machine.getUserDevices(user(id))).devices()) if (d.deviceId.toString() !== own) devices.push(d.deviceId.toString());
      return { ciphertext, devices };
    });
  }

  /** Opens a message and checks that it is what it claims to be. Throws if the key is missing or anything was altered. */
  decrypt(m: Sealed): Promise<Payload> {
    return this.run(async () => {
      const event = { type: 'm.room.encrypted', event_id: '$' + m.id, room_id: `!${m.conversationId}:jordchat`, sender: `@${m.senderId}:jordchat`, origin_server_ts: Date.parse(m.createdAt), content: m.ciphertext };
      const opened = await this.machine.decryptRoomEvent(JSON.stringify(event), room(m.conversationId), new DecryptionSettings(TrustRequirement.Untrusted));
      const inner = JSON.parse(opened.event);
      const payload = inner.content as Payload;
      // The server chose the outer labels, so compare them with the sealed ones inside.
      if (inner.type !== 'jordchat.message' || payload.from !== m.senderId || payload.cid !== m.clientId || typeof payload.text !== 'string')
        throw new Error('Message labels do not match its contents');
      return payload;
    });
  }

  /** The same 40 digits on both phones when nobody swapped the keys in between. */
  safetyCode(other: string) {
    return this.run(async () => {
      await this.machine.updateTrackedUsers([this.me, other].map(user));
      await this.pump();
      const parts: string[] = [];
      for (const id of [this.me, other].sort()) {
        const keys = (await this.machine.getUserDevices(user(id))).devices().map((d) => d.ed25519Key!.toBase64()).sort();
        if (!keys.length) return null;
        parts.push(id, ...keys);
      }
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(parts.join('|'))));
      return Array.from({ length: 8 }, (_, i) => String(((hash[i * 4]! << 24 | hash[i * 4 + 1]! << 16 | hash[i * 4 + 2]! << 8 | hash[i * 4 + 3]!) >>> 0) % 100000).padStart(5, '0'));
    });
  }
}
