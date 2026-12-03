/**
 * Transport-independent 1v1 lobby and match referee.
 * Clients simulate their own boards; the server pairs players, shares the piece seed,
 * relays garbage and board snapshots, keeps the score, and ends the match on time.
 */
import {
  MATCH_COUNTDOWN_MS, MATCH_DURATION_MS, SNAPSHOT_LENGTH, chatText, roomCode,
  NEXT_COUNT, type ClientMessage, type EndReason, type Result, type ServerMessage,
} from '../src/engine/protocol.ts';

export interface LobbyOptions {
  countdownMs?: number;
  durationMs?: number;
  /** Extra time to accept last-moment messages before declaring the result. */
  graceMs?: number;
}

export interface Connection {
  receive(message: unknown): void;
  close(): void;
}

interface Player {
  send: (m: ServerMessage) => void;
  room: Room | null;
  ready: boolean;
  /** Knockouts this player has scored. */
  ko: number;
  /** Garbage lines this player has sent. */
  sent: number;
  /** When this player's recent chat messages were sent, for rate limiting. */
  chatTimes: number[];
}

interface Room {
  key: string;
  quick: boolean;
  players: Player[];
  running: boolean;
  startedAt: number;
  timer?: ReturnType<typeof setTimeout>;
}

const BOARD_PATTERN = new RegExp(`^[0-8]{${SNAPSHOT_LENGTH}}$`);
const HOLD_PATTERN = /^[IOTSZJL]?$/;
const NEXT_PATTERN = new RegExp(`^[IOTSZJL]{0,${NEXT_COUNT}}$`);
const MAX_ATTACK = 40;
/** At most CHAT_BURST messages from a player in any CHAT_WINDOW_MS. */
const CHAT_BURST = 5;
const CHAT_WINDOW_MS = 5000;

export class Lobby {
  private rooms = new Map<string, Room>();
  private quickId = 0;
  private readonly countdownMs: number;
  private readonly durationMs: number;
  private readonly graceMs: number;

  constructor(opts: LobbyOptions = {}) {
    this.countdownMs = opts.countdownMs ?? MATCH_COUNTDOWN_MS;
    this.durationMs = opts.durationMs ?? MATCH_DURATION_MS;
    this.graceMs = opts.graceMs ?? 800;
  }

  connect(send: (m: ServerMessage) => void): Connection {
    const player: Player = { send, room: null, ready: false, ko: 0, sent: 0, chatTimes: [] };
    return {
      receive: (message) => this.handle(player, message),
      close: () => this.leave(player),
    };
  }

  private handle(p: Player, raw: unknown): void {
    if (typeof raw !== 'object' || raw === null) return;
    const m = raw as ClientMessage;
    if (m.t === 'join') {
      this.join(p, typeof m.room === 'string' ? m.room : '');
      return;
    }
    const room = p.room;
    if (!room) return;
    const foe = room.players.find((o) => o !== p);

    switch (m.t) {
      case 'ready':
        if (room.running) return;
        p.ready = true;
        this.sendLobby(room);
        if (room.players.length === 2 && room.players.every((o) => o.ready)) this.start(room);
        break;
      case 'state':
        if (
          room.running && foe &&
          typeof m.board === 'string' && BOARD_PATTERN.test(m.board) &&
          typeof m.hold === 'string' && HOLD_PATTERN.test(m.hold) &&
          typeof m.next === 'string' && NEXT_PATTERN.test(m.next)
        ) {
          foe.send({
            t: 'opponent', board: m.board, pending: Number(m.pending) || 0, ko: m.ko === true,
            hold: m.hold, canHold: m.canHold === true, next: m.next,
          });
        }
        break;
      case 'attack':
        if (foe && this.isLive(room) && Number.isInteger(m.lines) && m.lines > 0 && m.lines <= MAX_ATTACK) {
          p.sent += m.lines;
          foe.send({ t: 'garbage', lines: m.lines });
          this.sendScore(room);
        }
        break;
      case 'ko':
        if (foe && this.isLive(room)) {
          foe.ko++;
          this.sendScore(room);
          if (m.final === true) {
            this.finish(room, 'topOut', p);
            this.sendLobby(room);
          }
        }
        break;
      case 'chat':
        if (foe && typeof m.text === 'string') this.chat(p, foe, m.text);
        break;
      case 'leave':
        this.leave(p);
        break;
    }
  }

  private chat(p: Player, foe: Player, raw: string): void {
    const text = chatText(raw);
    if (!text) return;
    const now = Date.now();
    p.chatTimes = p.chatTimes.filter((t) => now - t < CHAT_WINDOW_MS);
    if (p.chatTimes.length >= CHAT_BURST) {
      p.send({ t: 'chat', from: 'system', text: 'Too many messages. Wait a few seconds.' });
      return;
    }
    p.chatTimes.push(now);
    // Echoed to the sender, so each log shows only what was actually delivered.
    p.send({ t: 'chat', from: 'you', text });
    foe.send({ t: 'chat', from: 'opponent', text });
  }

  private join(p: Player, requested: string): void {
    this.leave(p);
    const code = roomCode(requested);
    let room: Room | undefined;
    if (code) {
      room = this.rooms.get(code);
      if (room && room.players.length >= 2) {
        p.send({ t: 'error', message: `Room ${code} is full.` });
        return;
      }
    } else {
      room = [...this.rooms.values()].find((r) => r.quick && r.players.length === 1 && !r.running);
    }
    if (!room) {
      // '#' never appears in a sanitised code, so quick rooms cannot be joined by name.
      const key = code || `#${++this.quickId}`;
      room = { key, quick: !code, players: [], running: false, startedAt: 0 };
      this.rooms.set(key, room);
    }
    p.room = room;
    p.ready = false;
    room.players.push(p);
    p.send({ t: 'joined', room: code });
    this.sendLobby(room);
  }

  private leave(p: Player): void {
    const room = p.room;
    if (!room) return;
    room.players = room.players.filter((o) => o !== p);
    p.room = null;
    p.ready = false;
    if (room.running) this.finish(room, 'opponentLeft');
    // A Start pressed for the player who left must not carry over to the next opponent.
    for (const o of room.players) o.ready = false;
    if (room.players.length === 0) this.rooms.delete(room.key);
    else this.sendLobby(room);
  }

  private start(room: Room): void {
    room.running = true;
    room.startedAt = Date.now();
    for (const p of room.players) {
      p.ko = 0;
      p.sent = 0;
    }
    // Separate seeds: each player gets a different piece sequence.
    const base = (Math.random() * 0xffffffff) >>> 0;
    room.players.forEach((p, i) => {
      const seed = (base + i * 0x6a09e667) >>> 0;
      p.send({ t: 'start', seed, countdownMs: this.countdownMs, durationMs: this.durationMs });
    });
    room.timer = setTimeout(
      () => {
        this.finish(room, 'time');
        this.sendLobby(room);
      },
      this.countdownMs + this.durationMs + this.graceMs,
    );
  }

  /** Attacks and KOs only count once the countdown is over. */
  private isLive(room: Room): boolean {
    return room.running && Date.now() - room.startedAt >= this.countdownMs - 250;
  }

  /** `loser` is the player who topped out, for reason 'topOut'. */
  private finish(room: Room, reason: EndReason, loser?: Player): void {
    clearTimeout(room.timer);
    room.running = false;
    const [a, b] = room.players;
    for (const p of room.players) {
      const foe = p === a ? b : a;
      const foeKo = foe?.ko ?? 0;
      const foeSent = foe?.sent ?? 0;
      let result: Result = 'win';
      if (reason === 'topOut') {
        result = p === loser ? 'lose' : 'win';
      } else if (reason === 'time') {
        const diff = p.ko - foeKo || p.sent - foeSent;
        result = diff > 0 ? 'win' : diff < 0 ? 'lose' : 'draw';
      }
      p.ready = false;
      p.send({ t: 'end', result, reason, ko: p.ko, opponentKo: foeKo, sent: p.sent, opponentSent: foeSent });
    }
  }

  private sendLobby(room: Room): void {
    for (const p of room.players) {
      const foe = room.players.find((o) => o !== p);
      p.send({ t: 'lobby', players: room.players.length, youReady: p.ready, opponentReady: foe?.ready ?? false });
    }
  }

  private sendScore(room: Room): void {
    for (const p of room.players) {
      const foe = room.players.find((o) => o !== p)!;
      p.send({ t: 'score', ko: p.ko, opponentKo: foe.ko, sent: p.sent, opponentSent: foe.sent });
    }
  }
}
