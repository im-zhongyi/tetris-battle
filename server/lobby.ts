/**
 * Transport-independent 1v1 lobby and match referee.
 * The server pairs players and gives each a piece seed. Players send only their inputs;
 * the server replays them on its own copy of each game, and that copy decides garbage,
 * K.O.s, the board the opponent sees and the result.
 */
import {
  MATCH_COUNTDOWN_MS, MATCH_DURATION_MS, chatText, playerName, roomCode,
  type ClientMessage, type EndReason, type Result, type ServerMessage,
} from '../src/engine/protocol.ts';
import { INPUT_CODES, PlayerSim, TICK_MS, type LogEntry } from '../src/engine/sim.ts';

export interface LobbyOptions {
  countdownMs?: number;
  durationMs?: number;
  /** Extra time to accept last-moment messages before declaring the result. */
  graceMs?: number;
  /** Makes each player's game; tests use this to set up a board. */
  createSim?: (seed: number) => PlayerSim;
}

export interface Connection {
  receive(message: unknown): void;
  close(): void;
}

interface Player {
  send: (m: ServerMessage) => void;
  room: Room | null;
  ready: boolean;
  /** Cleaned display name. */
  name: string;
  /** Knockouts this player has scored. */
  ko: number;
  /** Garbage lines this player has sent, including any used up cancelling incoming ones. */
  sent: number;
  /** When this player's recent chat messages were sent, for rate limiting. */
  chatTimes: number[];
  /** The server's copy of this player's game. */
  sim: PlayerSim | null;
  /** Inputs received for ticks not replayed yet. */
  queue: LogEntry[];
  /** Garbage sent to this player that they have not taken yet. */
  garbage: Map<number, { lines: number; deadline: number }>;
  /** The last board sent to the opponent. */
  shown: string;
}

interface Room {
  key: string;
  quick: boolean;
  players: Player[];
  running: boolean;
  startedAt: number;
  garbageId: number;
  timer?: ReturnType<typeof setTimeout>;
  watch?: ReturnType<typeof setInterval>;
}

/** At most CHAT_BURST messages from a player in any CHAT_WINDOW_MS. */
const CHAT_BURST = 5;
const CHAT_WINDOW_MS = 5000;

const ticks = (ms: number) => Math.ceil(ms / TICK_MS);
/** How far ahead of the server's clock a player may claim to be. */
const AHEAD_TICKS = ticks(1000);
/** A player this far behind has stalled (or is slowing their game down) and loses. */
const BEHIND_TICKS = ticks(5000);
/** Garbage not taken within this time is put on the player's board by the server. */
const GARBAGE_TICKS = ticks(3000);
const MAX_INPUTS_PER_TICK = 16;
const MAX_INPUTS_PER_MESSAGE = 1000;
const MAX_QUEUED_INPUTS = 5000;
const WATCH_MS = 500;

export class Lobby {
  private rooms = new Map<string, Room>();
  private quickId = 0;
  private readonly countdownMs: number;
  private readonly durationMs: number;
  private readonly graceMs: number;
  private readonly createSim: (seed: number) => PlayerSim;

  constructor(opts: LobbyOptions = {}) {
    this.countdownMs = opts.countdownMs ?? MATCH_COUNTDOWN_MS;
    this.durationMs = opts.durationMs ?? MATCH_DURATION_MS;
    this.graceMs = opts.graceMs ?? 1500;
    this.createSim = opts.createSim ?? ((seed) => new PlayerSim(seed));
  }

  connect(send: (m: ServerMessage) => void): Connection {
    const player: Player = {
      send, room: null, ready: false, name: '', ko: 0, sent: 0, chatTimes: [],
      sim: null, queue: [], garbage: new Map(), shown: '',
    };
    return {
      receive: (message) => this.handle(player, message),
      close: () => this.leave(player),
    };
  }

  private handle(p: Player, raw: unknown): void {
    if (typeof raw !== 'object' || raw === null) return;
    const m = raw as ClientMessage;
    if (m.t === 'join') {
      // Checked here as well as in the browser, which anyone can modify.
      const name = playerName(typeof m.name === 'string' ? m.name : '');
      if (!name) {
        p.send({ t: 'error', message: 'Enter your name to play 1v1.' });
        return;
      }
      p.name = name;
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
      case 'input':
        if (room.running) this.input(room, p, m.upTo, m.actions);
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
      room = { key, quick: !code, players: [], running: false, startedAt: 0, garbageId: 0 };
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
    // Separate seeds: each player gets a different piece sequence.
    const base = (Math.random() * 0xffffffff) >>> 0;
    room.players.forEach((p, i) => {
      const seed = (base + i * 0x6a09e667) >>> 0;
      const sim = this.createSim(seed);
      sim.onEvent = (e) => {
        if (e.type === 'attack') this.attack(room, p, e.lines);
        // Lines spent cancelling incoming garbage were still sent by this player.
        else if (e.type === 'garbageCancelled') this.countSent(room, p, e.lines);
      };
      sim.onKnockout = (final) => this.knockout(room, p, final);
      Object.assign(p, { sim, queue: [], garbage: new Map(), shown: '', ko: 0, sent: 0 });
      p.send({ t: 'start', seed, countdownMs: this.countdownMs, durationMs: this.durationMs });
    });
    for (const p of room.players) this.show(room, p);
    room.timer = setTimeout(() => this.timeUp(room), this.countdownMs + this.durationMs + this.graceMs);
    room.watch = setInterval(() => this.dropStalled(room), WATCH_MS);
  }

  /** The tick the match clock has reached: negative during the countdown. */
  private clockTick(room: Room): number {
    return Math.floor((Date.now() - room.startedAt - this.countdownMs) / TICK_MS);
  }

  private get finalTick(): number {
    return Math.floor(this.durationMs / TICK_MS);
  }

  /** A player reports their inputs and that they have played up to tick `upTo`. */
  private input(room: Room, p: Player, upTo: unknown, actions: unknown): void {
    if (!p.sim || !Number.isInteger(upTo) || !Array.isArray(actions)) return;
    const clock = this.clockTick(room);
    const allowed = clock < 0 ? 0 : clock + AHEAD_TICKS;
    for (const a of actions.slice(0, MAX_INPUTS_PER_MESSAGE)) {
      if (Array.isArray(a) && Number.isInteger(a[0]) && INPUT_CODES.includes(a[1])) p.queue.push(a as LogEntry);
    }
    if ((upTo as number) > allowed || p.queue.length > MAX_QUEUED_INPUTS) {
      this.forfeit(room, p);
      return;
    }
    this.advance(room, p, Math.min(upTo as number, this.finalTick));
    this.show(room, p);
  }

  /** Replay a player's game up to (not including) tick `upTo`. */
  private advance(room: Room, p: Player, upTo: number): void {
    const sim = p.sim!;
    while (room.running && sim.tick < upTo && !sim.toppedOut) {
      const tick = sim.tick;
      for (const [id, g] of p.garbage) {
        if (tick < g.deadline) continue;
        p.garbage.delete(id);
        sim.takeGarbage(id, g.lines);
      }
      let applied = 0;
      // Inputs for ticks already replayed are too late and are dropped.
      while (p.queue.length && p.queue[0][0] <= tick) {
        const entry = p.queue.shift()!;
        if (entry[0] === tick && applied++ < MAX_INPUTS_PER_TICK) this.apply(p, entry);
      }
      sim.step();
      sim.log.length = 0;
    }
  }

  private apply(p: Player, [, code, arg]: LogEntry): void {
    const sim = p.sim!;
    switch (code) {
      case 'L': sim.move(-1, true); break;
      case 'R': sim.move(1, true); break;
      case 'CW': sim.rotate(1); break;
      case 'CCW': sim.rotate(-1); break;
      case 'HD': sim.hardDrop(); break;
      case 'HO': sim.hold(); break;
      case 'S1': sim.softDrop = true; break;
      case 'S0': sim.softDrop = false; break;
      case 'RATE': sim.setSoftDropRate(Number(arg)); break;
      case 'GARBAGE': {
        // Only garbage the server actually sent counts, and only once.
        const g = p.garbage.get(Number(arg));
        if (!g) break;
        p.garbage.delete(Number(arg));
        sim.takeGarbage(Number(arg), g.lines);
        break;
      }
    }
  }

  private attack(room: Room, from: Player, lines: number): void {
    const to = room.players.find((o) => o !== from);
    if (!room.running || !to?.sim) return;
    const id = ++room.garbageId;
    to.garbage.set(id, { lines, deadline: Math.max(this.clockTick(room), to.sim.tick) + GARBAGE_TICKS });
    to.send({ t: 'garbage', id, lines });
    this.countSent(room, from, lines);
  }

  private countSent(room: Room, p: Player, lines: number): void {
    if (!room.running || room.players.length < 2) return;
    p.sent += lines;
    this.sendScore(room);
  }

  private knockout(room: Room, p: Player, final: boolean): void {
    const foe = room.players.find((o) => o !== p);
    if (!room.running || !foe) return;
    foe.ko++;
    this.sendScore(room);
    if (final) {
      this.show(room, p);
      this.finish(room, 'topOut', p);
      this.sendLobby(room);
    }
  }

  /** Send a player's board to their opponent if it has changed. */
  private show(room: Room, p: Player): void {
    const foe = room.players.find((o) => o !== p);
    if (!foe || !p.sim) return;
    const state = p.sim.boardState();
    const key = JSON.stringify(state);
    if (key === p.shown) return;
    p.shown = key;
    foe.send({ t: 'opponent', ...state });
  }

  private timeUp(room: Room): void {
    // Finish both games; a player whose last inputs never arrived just lets the piece fall.
    for (const p of [...room.players]) this.advance(room, p, this.finalTick);
    if (!room.running) return;
    this.finish(room, 'time');
    this.sendLobby(room);
  }

  private dropStalled(room: Room): void {
    const due = Math.min(this.clockTick(room), this.finalTick);
    const stalled = room.players.find((p) => p.sim && due - p.sim.tick > BEHIND_TICKS);
    if (stalled) this.forfeit(room, stalled);
  }

  private forfeit(room: Room, p: Player): void {
    this.finish(room, 'outOfSync', p);
    this.sendLobby(room);
  }

  /** `loser` is the player who topped out or lost sync. */
  private finish(room: Room, reason: EndReason, loser?: Player): void {
    clearTimeout(room.timer);
    clearInterval(room.watch);
    room.running = false;
    const [a, b] = room.players;
    for (const p of room.players) {
      const foe = p === a ? b : a;
      const foeKo = foe?.ko ?? 0;
      const foeSent = foe?.sent ?? 0;
      let result: Result = 'win';
      if (reason === 'topOut' || reason === 'outOfSync') {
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
      p.send({
        t: 'lobby', players: room.players.length, youReady: p.ready,
        opponentReady: foe?.ready ?? false, opponentName: foe?.name ?? '',
      });
    }
  }

  private sendScore(room: Room): void {
    for (const p of room.players) {
      const foe = room.players.find((o) => o !== p)!;
      p.send({ t: 'score', ko: p.ko, opponentKo: foe.ko, sent: p.sent, opponentSent: foe.sent });
    }
  }
}
