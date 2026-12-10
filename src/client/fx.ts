import { BUFFER, COLS, PIECE_TYPES } from '../engine/constants';
import type { ClearInfo, GameEvent } from '../engine/game';
import { CELL, PALETTE } from './assets';

interface Particle {
  x: number; y: number; vx: number; vy: number;
  life: number; max: number; size: number; color: string;
}
interface RowFlash { y: number; age: number; color: string }
interface Trail { x: number; y0: number; y1: number; age: number; color: string }
interface Popup { text: string; sub?: string; color: string; age: number; big: boolean }

/** A chain of squares flying between the 1v1 boards when lines are sent. */
export interface LineSend {
  /** True when the opponent is sending to us. */
  incoming: boolean;
  /** Height on our board (board-local pixels) that an outgoing chain starts from. */
  fromY: number;
  age: number;
}
/** Time for the head of a chain to reach the other board. */
export const SEND_FLIGHT_MS = 480;
/** Whole effect: the tail catching up and the spark where it lands. */
export const SEND_LIFE_MS = 720;

/** The spinning outline shown where a T-spin locked. */
export interface SpinFx {
  /** The locked piece, in visible board cells. */
  cells: [number, number][];
  age: number;
}
export const SPIN_LIFE_MS = 550;
export const PERFECT_LIFE_MS = 1300;

const POPUP_LIFE = 2200;

/** Visual effects: particles, line-clear flashes, hard-drop trails, shake, and action text. */
export class Effects {
  particles: Particle[] = [];
  flashes: RowFlash[] = [];
  trails: Trail[] = [];
  popups: Popup[] = [];
  sends: LineSend[] = [];
  spins: SpinFx[] = [];
  /** Age of the running perfect-clear effect, or null when there is none. */
  perfectAge: number | null = null;
  /** Cells of the piece locked last, in visible board cells. */
  private lastLock: [number, number][] = [];
  /** Middle of the rows cleared last, where an outgoing chain starts. */
  private lastClearY = 0;
  shake = 0;
  /** Board-space pulse (0..1) used for danger/garbage warnings. */
  garbageFlash = 0;
  /** When false, hard drops skip the trail, sparks and screen shake. */
  hardDropEffects = false;

  reset(): void {
    this.particles = [];
    this.flashes = [];
    this.trails = [];
    this.popups = [];
    this.sends = [];
    this.spins = [];
    this.perfectAge = null;
    this.lastLock = [];
    this.shake = 0;
    this.garbageFlash = 0;
  }

  /** Start the send-line effect, from our board or (incoming) from the opponent's. */
  sendLines(incoming: boolean): void {
    this.sends.push({ incoming, fromY: this.lastClearY, age: 0 });
  }

  update(dtMs: number): void {
    const dt = dtMs / 1000;
    for (const p of this.particles) {
      p.life -= dtMs;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 900 * dt;
    }
    this.particles = this.particles.filter((p) => p.life > 0);
    for (const f of this.flashes) f.age += dtMs;
    this.flashes = this.flashes.filter((f) => f.age < 380);
    for (const t of this.trails) t.age += dtMs;
    this.trails = this.trails.filter((t) => t.age < 260);
    for (const p of this.popups) p.age += dtMs;
    this.popups = this.popups.filter((p) => p.age < POPUP_LIFE);
    for (const s of this.sends) s.age += dtMs;
    this.sends = this.sends.filter((s) => s.age < SEND_LIFE_MS);
    for (const s of this.spins) s.age += dtMs;
    this.spins = this.spins.filter((s) => s.age < SPIN_LIFE_MS);
    if (this.perfectAge !== null) {
      this.perfectAge += dtMs;
      if (this.perfectAge >= PERFECT_LIFE_MS) this.perfectAge = null;
    }
    this.shake = Math.max(0, this.shake - dt * 30);
    this.garbageFlash = Math.max(0, this.garbageFlash - dt * 2.5);
  }

  /** React to a game event (positions are in board-local pixels, origin at the visible top-left). */
  onEvent(e: GameEvent): void {
    switch (e.type) {
      case 'hardDrop': {
        if (!this.hardDropEffects) break;
        const color = PALETTE[e.piece].glow;
        const seen = new Map<number, [number, number]>();
        for (const [x, y] of e.cells) {
          const cur = seen.get(x);
          if (!cur) seen.set(x, [y, y]);
          else { cur[0] = Math.min(cur[0], y); cur[1] = Math.max(cur[1], y); }
        }
        for (const [x, [top]] of seen) {
          const y1 = (top - BUFFER) * CELL;
          this.trails.push({ x: x * CELL, y0: Math.max(0, y1 - e.distance * CELL), y1, age: 0, color });
        }
        this.shake = Math.min(6, 1.5 + e.distance * 0.35);
        for (const [x, y] of e.cells) {
          this.burst((x + 0.5) * CELL, (y - BUFFER + 1) * CELL, 2, '#e2e8f0', 70);
        }
        break;
      }
      case 'lock':
        // Arrives just before 'clear' or 'tspinZero' for the same piece.
        this.lastLock = e.cells.map(([x, y]) => [x, y - BUFFER]);
        break;
      case 'clear':
        this.onClear(e.info);
        if (e.info.tspin !== 'none') this.startSpin();
        if (e.info.perfectClear) this.perfectAge = 0;
        break;
      case 'garbageIn':
        this.shake = Math.max(this.shake, 4 + e.lines);
        this.garbageFlash = 1;
        break;
      case 'garbageQueued':
        this.garbageFlash = 0.6;
        break;
      case 'tspinZero':
        this.startSpin();
        this.popups.unshift({ text: e.kind === 'mini' ? 'T-SPIN MINI' : 'T-SPIN', color: '#e9d5ff', age: 0, big: false });
        break;
      case 'levelUp':
        this.popups.unshift({ text: 'LEVEL UP', sub: `LEVEL ${e.level}`, color: '#fde68a', age: 0, big: false });
        break;
      default:
        break;
    }
  }

  private startSpin(): void {
    if (this.lastLock.length) this.spins.push({ cells: this.lastLock, age: 0 });
  }

  private onClear(info: ClearInfo): void {
    const color = PALETTE[info.pieceType].glow;
    for (const row of info.rows) {
      this.flashes.push({ y: row.y * CELL, age: 0, color });
      for (let x = 0; x < COLS; x++) {
        const v = row.cells[x];
        const col = v >= 1 && v <= 7 ? PALETTE[PIECE_TYPES[v - 1]].base : '#9ca3af';
        this.burst((x + 0.5) * CELL, (row.y + 0.5) * CELL, 2 + info.lines, col, 220);
      }
    }
    this.shake = Math.max(this.shake, 2 + info.lines * 1.5);
    if (info.rows.length) {
      const mean = info.rows.reduce((sum, row) => sum + row.y, 0) / info.rows.length;
      this.lastClearY = (mean + 0.5) * CELL;
    }

    const names = ['', 'SINGLE', 'DOUBLE', 'TRIPLE', 'TETRIS'];
    const name = names[Math.min(info.lines, 4)];
    let title = name;
    let titleColor = '#f8fafc';
    if (info.tspin !== 'none') {
      title = `${info.tspin === 'mini' ? 'T-SPIN MINI' : 'T-SPIN'} ${name}`;
      titleColor = '#e9d5ff';
    } else if (info.lines === 4) titleColor = '#67e8f9';
    const big = info.lines >= 4 || info.tspin !== 'none';

    // Newest on top, so unshift in reverse order of importance.
    if (info.perfectClear) this.popups.unshift({ text: 'PERFECT CLEAR', color: '#fde047', age: 0, big: true });
    if (info.combo >= 1) this.popups.unshift({ text: `${info.combo} COMBO`, color: '#fdba74', age: 0, big: false });
    if (info.b2b === 'continue') this.popups.unshift({ text: 'BACK-TO-BACK', color: '#fda4af', age: 0, big: false });
    this.popups.unshift({
      text: title,
      sub: info.attack > 0 ? `ATTACK +${info.attack}` : undefined,
      color: titleColor,
      age: 0,
      big,
    });
    if (this.popups.length > 6) this.popups.length = 6;
  }

  private burst(x: number, y: number, n: number, color: string, speed: number): void {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = speed * (0.3 + Math.random());
      this.particles.push({
        x, y,
        vx: Math.cos(a) * s,
        vy: Math.sin(a) * s - speed * 0.4,
        life: 350 + Math.random() * 350,
        max: 700,
        size: 2 + Math.random() * 3,
        color,
      });
    }
    if (this.particles.length > 600) this.particles.splice(0, this.particles.length - 600);
  }
}

export { POPUP_LIFE };
