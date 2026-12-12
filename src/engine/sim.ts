/**
 * One player's side of a 1v1 round, advanced in fixed ticks so that replaying the same
 * inputs always gives the same game. The browser plays it live; the server replays the
 * browser's inputs on its own copy and believes only that.
 */
import {
  BUFFER, COLS, PIECE_TYPES, ROWS, SOFT_DROP_MAX, SOFT_DROP_MIN, type PieceType,
} from './constants.ts';
import { Game, type GameEvent } from './game.ts';
import { KO_PAUSE_MS, NEXT_COUNT, type BoardState } from './protocol.ts';

export const TICK_MS = 16;
export const KO_PAUSE_TICKS = Math.ceil(KO_PAUSE_MS / TICK_MS);

/** Left, right, rotate, hard drop, hold, soft drop on/off and speed, and taking garbage. */
export const INPUT_CODES = ['L', 'R', 'CW', 'CCW', 'HD', 'HO', 'S1', 'S0', 'RATE', 'GARBAGE'] as const;
export type InputCode = (typeof INPUT_CODES)[number];
/** An input that happened on a tick. The argument is a soft-drop speed or a garbage id. */
export type LogEntry = [tick: number, code: InputCode, arg?: number];

export class PlayerSim {
  readonly game: Game;
  /** Ticks simulated so far. Inputs apply to the current tick, before `step`. */
  tick = 0;
  /** Ticks left of the pause after a K.O. */
  koTicks = 0;
  /** Knocked out with no garbage to remove: this side has lost. */
  toppedOut = false;
  /** Inputs that changed the game and have not been taken by the owner yet. */
  log: LogEntry[] = [];
  onEvent: (e: GameEvent) => void = () => {};
  onKnockout: (final: boolean) => void = () => {};

  constructor(seed: number, pieces?: PieceType[]) {
    this.game = new Game({ seed, fixedLevel: true, pieces });
    this.game.onEvent = (e) => {
      if (e.type === 'gameOver') this.knockOut();
      this.onEvent(e);
    };
  }

  /** True while input does nothing: after a K.O. or a final top-out. */
  get paused(): boolean {
    return this.koTicks > 0 || this.toppedOut;
  }

  move(dir: -1 | 1, quiet = false): boolean {
    return !this.paused && this.note(this.game.move(dir, quiet), dir < 0 ? 'L' : 'R');
  }

  rotate(dir: 1 | -1): boolean {
    return !this.paused && this.note(this.game.rotate(dir), dir > 0 ? 'CW' : 'CCW');
  }

  hardDrop(): void {
    if (this.paused || !this.game.cur) return;
    this.game.hardDrop();
    this.note(true, 'HD');
  }

  hold(): boolean {
    return !this.paused && this.note(this.game.hold(), 'HO');
  }

  get softDrop(): boolean {
    return this.game.softDrop;
  }

  set softDrop(on: boolean) {
    if (this.paused || on === this.game.softDrop) return;
    this.game.softDrop = on;
    this.note(true, on ? 'S1' : 'S0');
  }

  setSoftDropRate(rate: number): void {
    const clamped = Math.min(SOFT_DROP_MAX, Math.max(SOFT_DROP_MIN, rate || SOFT_DROP_MIN));
    if (clamped === this.game.softDropRate) return;
    this.game.softDropRate = clamped;
    this.note(true, 'RATE', clamped);
  }

  /** Accept garbage the server sent. It is noted even when a K.O. means it is wasted. */
  takeGarbage(id: number, lines: number): void {
    if (!this.paused) this.game.receiveGarbage(lines);
    this.note(true, 'GARBAGE', id);
  }

  /** Advance one tick. */
  step(): void {
    if (this.koTicks > 0) {
      this.koTicks--;
      if (this.koTicks === 0) this.game.revive();
    } else if (!this.toppedOut) {
      this.game.update(TICK_MS);
    }
    this.tick++;
  }

  /** What the other player needs to draw this side. */
  boardState(): BoardState {
    const { game } = this;
    const cells = Array.from(game.board.subarray(BUFFER * COLS, ROWS * COLS));
    const cur = game.cur;
    if (cur && !game.gameOver) {
      const id = PIECE_TYPES.indexOf(cur.type) + 1;
      for (const [x, y] of game.cellsOf(cur)) {
        if (y >= BUFFER) cells[(y - BUFFER) * COLS + x] = id;
      }
    }
    return {
      board: cells.join(''),
      pending: game.pendingGarbage,
      ko: this.paused,
      hold: game.holdPiece ?? '',
      canHold: game.canHold,
      next: game.next(NEXT_COUNT).join(''),
    };
  }

  private knockOut(): void {
    if (this.game.hasGarbage()) this.koTicks = KO_PAUSE_TICKS;
    else this.toppedOut = true;
    this.onKnockout(this.toppedOut);
  }

  private note(changed: boolean, code: InputCode, arg?: number): boolean {
    if (changed) this.log.push(arg === undefined ? [this.tick, code] : [this.tick, code, arg]);
    return changed;
  }
}
