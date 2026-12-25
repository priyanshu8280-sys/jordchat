import type { WebSocket } from 'ws';

type Client = { socket: WebSocket; userId: string; sessionId: string };

/** Live connections on this server. A second server would need Redis between them. */
export class Hub {
  private users = new Map<string, Set<Client>>();

  add(client: Client) {
    const set = this.users.get(client.userId) ?? new Set();
    set.add(client);
    this.users.set(client.userId, set);
    return set.size === 1;
  }
  /** Returns true when that was the user's last connection. */
  remove(client: Client) {
    const set = this.users.get(client.userId);
    if (!set?.delete(client) || set.size) return false;
    this.users.delete(client.userId);
    return true;
  }
  online(userId: string) {
    return this.users.has(userId);
  }
  send(userIds: string[], event: object, exceptSession?: string) {
    const text = JSON.stringify(event);
    for (const id of new Set(userIds))
      for (const c of this.users.get(id) ?? []) if (c.sessionId !== exceptSession && c.socket.readyState === 1) c.socket.send(text);
  }
  sendAll(event: object) {
    this.send([...this.users.keys()], event);
  }
  count() {
    return this.users.size;
  }
  sendToSession(userId: string, sessionId: string, event: object) {
    for (const c of this.users.get(userId) ?? []) if (c.sessionId === sessionId && c.socket.readyState === 1) c.socket.send(JSON.stringify(event));
  }
  closeOthers(userId: string) {
    for (const [id, set] of [...this.users]) if (id !== userId) for (const c of [...set]) c.socket.close(4001, 'signed out');
  }
  closeSessions(userId: string, sessionIds: string[]) {
    for (const c of [...(this.users.get(userId) ?? [])]) if (sessionIds.includes(c.sessionId)) c.socket.close(4001, 'signed out');
  }
}
