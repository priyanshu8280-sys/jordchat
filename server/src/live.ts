import type { Server } from 'node:http';
import { parse } from 'node:querystring';
import { WebSocketServer } from 'ws';
import { config } from './config.ts';
import type { Db } from './db.ts';
import type { Hub } from './hub.ts';
import { throttle } from './limits.ts';
import { findAuth } from './sessions.ts';

const cookies = (header = '') => parse(header, '; ', '=') as Record<string, string | undefined>;

export function live(server: Server, db: Db, hub: Hub) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 2000 });

  const announce = async (userId: string, online: boolean) => {
    const { rows } = await db.query(
      `SELECT p.user_id, me.last_seen_at FROM users me JOIN conversation_members m ON m.user_id = me.id
       JOIN conversations c ON c.id = m.conversation_id AND c.last_seq > 0
       JOIN conversation_members p ON p.conversation_id = m.conversation_id AND p.user_id <> me.id
       WHERE me.id = $1 AND me.show_presence
         AND NOT EXISTS (SELECT 1 FROM blocks WHERE (blocker_id, blocked_id) IN ((me.id, p.user_id), (p.user_id, me.id)))`, [userId]);
    hub.send(rows.map((r) => r.user_id), { t: 'presence', userId, online, lastSeenAt: rows[0]?.last_seen_at ?? null });
  };

  server.on('upgrade', async (req, socket, head) => {
    try {
      if (new URL(req.url ?? '', config.origin).pathname !== '/api/live' || req.headers.origin !== config.origin) return socket.destroy();
      const auth = await findAuth(db, cookies(req.headers.cookie));
      if (!auth) return socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      wss.handleUpgrade(req, socket, head, (ws) => {
        const client = { socket: ws, userId: auth.userId, sessionId: auth.sessionId };
        let alive = true;
        const timer = setInterval(() => {
          if (!alive) return ws.terminate();
          alive = false;
          ws.ping();
          // Catches suspensions and logouts made outside this process.
          db.query("SELECT 1 FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = $1 AND s.revoked_at IS NULL AND u.status = 'active'", [auth.sessionId])
            .then((r) => r.rowCount || ws.close(4001, 'signed out')).catch(() => {});
        }, config.liveCheckMs);
        ws.on('pong', () => (alive = true));
        ws.on('error', () => ws.terminate());
        ws.on('message', async (data) => {
          try {
            throttle('live:' + auth.sessionId, 20, 2);
            const event = JSON.parse(String(data));
            if (event.t === 'ping') return ws.send('{"t":"pong"}');
            if (event.t !== 'typing' || typeof event.conversationId !== 'string') return;
            const { rows } = await db.query(
              `SELECT p.user_id FROM conversation_members m JOIN conversation_members p ON p.conversation_id = m.conversation_id AND p.user_id <> m.user_id
               WHERE m.conversation_id = $1 AND m.user_id = $2
                 AND NOT EXISTS (SELECT 1 FROM blocks WHERE (blocker_id, blocked_id) IN ((m.user_id, p.user_id), (p.user_id, m.user_id)))`, [event.conversationId, auth.userId]);
            hub.send(rows.map((r) => r.user_id), { t: 'typing', conversationId: event.conversationId, userId: auth.userId });
          } catch { /* a bad or too frequent live event is dropped */ }
        });
        ws.on('close', async () => {
          clearInterval(timer);
          if (!hub.remove(client)) return;
          await db.query('UPDATE users SET last_seen_at = now() WHERE id = $1', [auth.userId]).then(() => announce(auth.userId, false)).catch(() => {});
        });
        if (hub.add(client)) announce(auth.userId, true).catch(() => {});
        ws.send('{"t":"ready"}');
      });
    } catch {
      socket.destroy();
    }
  });
  return () => { for (const c of wss.clients) c.terminate(); };
}
