import type { Server } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import { WS_PATH } from '../src/engine/protocol.ts';
import { Lobby } from './lobby.ts';

const HEARTBEAT_MS = 10_000;

/** Serve the 1v1 WebSocket endpoint on an existing HTTP server. Other upgrade paths are left alone. */
export function attachMatchServer(http: Server, lobby = new Lobby()): void {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });
  const alive = new WeakSet<WebSocket>();

  http.on('upgrade', (req, socket, head) => {
    const { pathname } = new URL(req.url ?? '/', 'http://localhost');
    if (pathname !== WS_PATH) return;
    // Only pages served by this host may connect.
    const origin = req.headers.origin;
    if (origin && new URL(origin).host !== req.headers.host) {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });

  wss.on('connection', (ws) => {
    alive.add(ws);
    const conn = lobby.connect((m) => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m));
    });
    ws.on('pong', () => alive.add(ws));
    ws.on('message', (data) => {
      try {
        conn.receive(JSON.parse(String(data)));
      } catch (err) {
        console.warn('bad message', err);
      }
    });
    ws.on('close', () => conn.close());
    ws.on('error', () => ws.terminate());
  });

  // Drop connections that stopped answering, so their opponent is not left waiting.
  const timer = setInterval(() => {
    for (const ws of wss.clients) {
      if (!alive.has(ws)) {
        ws.terminate();
        continue;
      }
      alive.delete(ws);
      ws.ping();
    }
  }, HEARTBEAT_MS);
  timer.unref();
  http.on('close', () => clearInterval(timer));
}
