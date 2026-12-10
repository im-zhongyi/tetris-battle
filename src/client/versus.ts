import { BUFFER, COLS, PIECE_TYPES, ROWS } from '../engine/constants';
import { Game, type GameEvent } from '../engine/game';
import {
  KO_PAUSE_MS, NEXT_COUNT, SNAPSHOT_LENGTH, WARNING_AT_MS,
  type BoardState, type ClientMessage, type ServerMessage,
} from '../engine/protocol';
import { playEventSound } from './audioBridge';
import type { Effects } from './fx';
import type { Input } from './input';
import type { MusicPlayer } from './music';
import type { SoundManager } from './sound';

const STATE_INTERVAL_MS = 66;
const DANGER_REPEAT_MS = 1600;
const MUSIC_FADE_MS = 4000;

/** 'toppedOut': knocked out with no garbage; waiting for the server to confirm the loss. */
export type VersusStage = 'countdown' | 'playing' | 'toppedOut' | 'timeup' | 'ended';
type StartMessage = Extract<ServerMessage, { t: 'start' }>;
type EndMessage = Extract<ServerMessage, { t: 'end' }>;

interface Deps {
  sound: SoundManager;
  music: MusicPlayer;
  fx: Effects;
  input: Input;
  send: (m: ClientMessage) => void;
  softDropRate: number;
}

/** One 2-minute 1v1 round as seen by this player. */
export class VersusMatch {
  readonly game: Game;
  stage: VersusStage = 'countdown';
  /** Milliseconds since the server said "start" (includes the countdown). */
  clock = 0;
  koRemaining = 0;
  score = { ko: 0, opponentKo: 0, sent: 0, opponentSent: 0 };
  opponent: BoardState = {
    board: '0'.repeat(SNAPSHOT_LENGTH), pending: 0, ko: false, hold: '', canHold: true, next: '',
  };
  result: EndMessage | null = null;
  readonly countdownMs: number;
  readonly durationMs: number;

  private readonly startedAt: number;
  private last: number;
  private countdownStep = -1;
  private warned = false;
  private lastDanger = -1e9;
  private lastStateAt = 0;
  private lastState = '';

  constructor(start: StartMessage, private deps: Deps, now: number) {
    this.countdownMs = start.countdownMs;
    this.durationMs = start.durationMs;
    this.startedAt = this.last = now;
    this.game = new Game({ seed: start.seed, fixedLevel: true });
    this.game.softDropRate = deps.softDropRate;
    this.game.onEvent = (e) => this.onGameEvent(e);
  }

  /** Time spent playing, from GO. */
  get elapsedMs(): number {
    return Math.max(0, this.clock - this.countdownMs);
  }

  get remainingMs(): number {
    return Math.max(0, this.durationMs - this.elapsedMs);
  }

  tick(now: number): void {
    const delta = Math.min(now - this.last, 1000);
    this.last = now;
    if (this.stage === 'ended') return;
    this.clock = now - this.startedAt;
    const { sound, music, input } = this.deps;

    if (this.stage === 'countdown') {
      if (this.clock < this.countdownMs) {
        const step = Math.floor(this.clock / 1000);
        if (step > this.countdownStep) {
          this.countdownStep = step;
          sound.play('countdown');
        }
        input.flush();
        // Lets the opponent see our hold and next pieces before GO.
        this.sendState(now);
        return;
      }
      this.stage = 'playing';
      sound.play('go');
      music.start('versus');
      input.flush();
      return;
    }

    if (this.stage !== 'playing') return;

    if (!this.warned && this.elapsedMs >= WARNING_AT_MS) {
      this.warned = true;
      sound.play('hurryup');
    }
    if (this.remainingMs < MUSIC_FADE_MS) music.fade = this.remainingMs / MUSIC_FADE_MS;
    if (this.remainingMs <= 0) {
      this.stage = 'timeup';
      music.stop();
      this.sendState(now, true);
      return;
    }

    if (this.koRemaining > 0) {
      this.koRemaining -= delta;
      input.flush();
      if (this.koRemaining <= 0) {
        this.koRemaining = 0;
        this.game.revive();
      }
    } else {
      // Small sub-steps keep the simulation right even if ticks arrive slowly (hidden tab).
      for (let left = delta; left > 0; left -= 50) {
        const dt = Math.min(left, 50);
        input.update(dt, this.game);
        this.game.update(dt);
      }
      if (!this.game.gameOver && this.game.isDanger() && now - this.lastDanger > DANGER_REPEAT_MS) {
        this.lastDanger = now;
        sound.play('danger');
      }
    }
    this.sendState(now);
  }

  onMessage(m: ServerMessage): void {
    switch (m.t) {
      case 'opponent': {
        const { t: _type, ...state } = m;
        this.opponent = state;
        break;
      }
      case 'garbage':
        // A knocked-out board is about to be reset, so attacks on it are wasted.
        if (this.stage === 'playing' && this.koRemaining === 0) {
          this.game.receiveGarbage(m.lines);
          this.deps.fx.sendLines(true);
        }
        break;
      case 'score':
        if (m.ko > this.score.ko) {
          this.deps.fx.popups.unshift({ text: 'YOU K.O.’d THEM!', color: '#fde047', age: 0, big: true });
        }
        this.score = { ko: m.ko, opponentKo: m.opponentKo, sent: m.sent, opponentSent: m.opponentSent };
        break;
      case 'end':
        if (this.stage === 'ended') return;
        this.stage = 'ended';
        this.result = m;
        this.score = { ko: m.ko, opponentKo: m.opponentKo, sent: m.sent, opponentSent: m.opponentSent };
        this.koRemaining = 0;
        this.deps.music.stop();
        this.deps.sound.play(
          m.result === 'win' ? 'excellent' : m.result === 'lose' ? 'gameover' : 'matchend',
          // A final K.O. has just played "died"; let it finish first.
          { delay: m.reason === 'topOut' && m.result === 'lose' ? 0.8 : 0 },
        );
        break;
      default:
        break;
    }
  }

  private onGameEvent(e: GameEvent): void {
    const { sound, fx, send } = this.deps;
    fx.onEvent(e);
    if (e.type === 'gameOver') {
      sound.play('died');
      if (this.game.hasGarbage()) {
        // K.O.: after a pause the garbage is removed and play continues.
        this.koRemaining = KO_PAUSE_MS;
        send({ t: 'ko', final: false });
      } else {
        // Nothing to remove: the round is lost.
        this.stage = 'toppedOut';
        this.deps.music.stop();
        this.sendState(this.last, true);
        send({ t: 'ko', final: true });
      }
      return;
    }
    playEventSound(sound, e);
    // Only the lines left after cancelling incoming garbage are sent.
    if (e.type === 'attack') {
      send({ t: 'attack', lines: e.lines });
      fx.sendLines(false);
    }
  }

  /** Visible 10x20 board, including the falling piece. */
  private snapshot(): string {
    const cells = Array.from(this.game.board.subarray(BUFFER * COLS, ROWS * COLS));
    const cur = this.game.cur;
    if (cur && !this.game.gameOver) {
      const id = PIECE_TYPES.indexOf(cur.type) + 1;
      for (const [x, y] of this.game.cellsOf(cur)) {
        if (y >= BUFFER) cells[(y - BUFFER) * COLS + x] = id;
      }
    }
    return cells.join('');
  }

  private sendState(now: number, force = false): void {
    if (!force && now - this.lastStateAt < STATE_INTERVAL_MS) return;
    const board = this.snapshot();
    const pending = this.game.pendingGarbage;
    const ko = this.koRemaining > 0 || this.stage === 'toppedOut';
    const hold = this.game.holdPiece ?? '';
    const canHold = this.game.canHold;
    const next = this.game.next(NEXT_COUNT).join('');
    const key = `${board}|${pending}|${ko}|${hold}|${canHold}|${next}`;
    if (!force && key === this.lastState) return;
    this.lastState = key;
    this.lastStateAt = now;
    this.deps.send({ t: 'state', board, pending, ko, hold, canHold, next });
  }
}
