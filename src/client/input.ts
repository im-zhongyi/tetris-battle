import type { Game } from '../engine/game';

/** What held and pressed keys act on: a game, or a 1v1 side that also records inputs. */
export type Controls = Pick<Game, 'move' | 'rotate' | 'hardDrop' | 'hold' | 'softDrop'>;

/** Default hold time before a sideways key starts repeating (DAS). */
export const DAS_MS = 150;
/** Default time between repeats (ARR). */
export const ARR_MS = 28;

export type MetaAction = 'pause' | 'restart' | 'mute' | 'debugGarbage' | 'confirm' | 'menu' | 'chat';

const CODE_TO_ACTION: Record<string, string> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowDown: 'down',
  ArrowUp: 'cw',
  KeyX: 'cw',
  KeyZ: 'ccw',
  ControlLeft: 'ccw',
  ControlRight: 'ccw',
  Space: 'hard',
  KeyC: 'hold',
  ShiftLeft: 'hold',
  ShiftRight: 'hold',
  Escape: 'pause',
  KeyP: 'pause',
  KeyR: 'restart',
  KeyM: 'mute',
  KeyG: 'debugGarbage',
  Enter: 'confirm',
  KeyQ: 'menu',
  KeyT: 'chat',
};

/** Keyboard handling with DAS/ARR for sideways movement. Actions are queued and applied in `update`. */
export class Input {
  private held = new Set<string>();
  private queue: string[] = [];
  private dir: -1 | 0 | 1 = 0;
  private das = 0;
  private arr = 0;
  /** The player's own delay and repeat interval, from settings. */
  dasMs = DAS_MS;
  arrMs = ARR_MS;
  onMeta: (a: MetaAction) => void = () => {};

  constructor(target: Window) {
    target.addEventListener('keydown', (e) => this.down(e));
    target.addEventListener('keyup', (e) => this.up(e));
    target.addEventListener('blur', () => this.reset());
  }

  reset(): void {
    this.held.clear();
    this.queue = [];
    this.dir = 0;
    this.das = this.arr = 0;
  }

  /** Drop presses that have not been applied yet, keeping held keys. */
  flush(): void {
    this.queue.length = 0;
  }

  private down(e: KeyboardEvent): void {
    // Let the player type in text fields (room code, chat).
    if (e.target instanceof HTMLInputElement && e.target.type === 'text') return;
    const action = CODE_TO_ACTION[e.code];
    if (!action) return;
    e.preventDefault();
    if (e.repeat) return;
    this.press(action);
  }

  /** A key or on-screen button going down. */
  press(action: string): void {
    switch (action) {
      case 'pause': case 'restart': case 'mute': case 'debugGarbage': case 'confirm': case 'menu': case 'chat':
        this.onMeta(action);
        return;
      case 'left':
      case 'right':
        this.held.add(action);
        this.dir = action === 'left' ? -1 : 1;
        this.das = this.arr = 0;
        this.queue.push(action);
        return;
      default:
        this.held.add(action);
        this.queue.push(action);
    }
  }

  private up(e: KeyboardEvent): void {
    const action = CODE_TO_ACTION[e.code];
    if (action) this.release(action);
  }

  /** The key or button for `action` coming up. */
  release(action: string): void {
    this.held.delete(action);
    if (action === 'left' || action === 'right') {
      // Fall back to the other direction if it is still held; its DAS stays charged.
      if (this.held.has('left')) { this.dir = -1; this.das = this.dasMs; }
      else if (this.held.has('right')) { this.dir = 1; this.das = this.dasMs; }
      else this.dir = 0;
      this.arr = 0;
    }
  }

  /** Apply queued presses and held-key repeats to the game. */
  update(dt: number, game: Controls): void {
    for (const a of this.queue) {
      switch (a) {
        case 'left': game.move(-1); break;
        case 'right': game.move(1); break;
        case 'cw': game.rotate(1); break;
        case 'ccw': game.rotate(-1); break;
        case 'hard': game.hardDrop(); break;
        case 'hold': game.hold(); break;
      }
    }
    this.queue.length = 0;

    game.softDrop = this.held.has('down');

    if (this.dir !== 0) {
      const waiting = this.das < this.dasMs;
      this.das += dt;
      if (this.das >= this.dasMs) {
        // The first repeat comes as soon as the delay is over, even at a slow speed.
        this.arr += waiting ? this.arrMs : dt;
        while (this.arr >= this.arrMs) {
          this.arr -= this.arrMs;
          if (!game.move(this.dir, true)) { this.arr = 0; break; }
        }
      }
    }
  }
}
