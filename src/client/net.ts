import { WS_PATH, type ClientMessage, type ServerMessage } from '../engine/protocol';

const CONNECT_TIMEOUT_MS = 5000;

/** Thin JSON WebSocket wrapper for the match server. */
export class MatchSocket {
  private ws: WebSocket | null = null;
  onMessage: (m: ServerMessage) => void = () => {};
  /** Called when the connection drops without `close()` being asked for. */
  onLost: () => void = () => {};

  connect(): Promise<void> {
    this.close();
    const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${scheme}://${location.host}${WS_PATH}`);
    this.ws = ws;
    return new Promise((resolve, reject) => {
      // A server without the match endpoint may never answer the upgrade.
      const timeout = setTimeout(() => ws.close(), CONNECT_TIMEOUT_MS);
      ws.onopen = () => {
        clearTimeout(timeout);
        resolve();
      };
      ws.onmessage = (e) => {
        if (this.ws === ws) this.onMessage(JSON.parse(String(e.data)) as ServerMessage);
      };
      ws.onclose = () => {
        clearTimeout(timeout);
        reject(new Error('Could not reach the match server.'));
        if (this.ws === ws) {
          this.ws = null;
          this.onLost();
        }
      };
    });
  }

  send(m: ClientMessage): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }

  close(): void {
    const ws = this.ws;
    this.ws = null;
    ws?.close();
  }
}
