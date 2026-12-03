import { BUFFER, COLS, PIECE_TYPES, ROWS, VISIBLE, type PieceType } from '../engine/constants';
import type { Game } from '../engine/game';
import { SHAPES } from '../engine/pieces';
import { MATCH_DURATION_MS, WARNING_AT_MS, type BoardState } from '../engine/protocol';
import {
  CELL, OPPONENT_SCALE, PALETTE, VIEW_H, VIEW_H_VERSUS, VIEW_W, VIEW_W_VERSUS, buildSprites,
  type Sprites,
} from './assets';
import { POPUP_LIFE, type Effects } from './fx';
import type { VersusMatch } from './versus';

/** 'lobby': the 1v1 join form. 'room': on the 1v1 page, before the first round. */
export type Phase = 'menu' | 'ready' | 'go' | 'playing' | 'paused' | 'over' | 'lobby' | 'room' | 'versus';

export interface View {
  game: Game | null;
  fx: Effects;
  phase: Phase;
  /** Wall-clock ms, for animations. */
  now: number;
  /** Extra line under the game-over title (e.g. a new record). */
  note?: string;
  /** Set while phase is 'versus'. */
  versus?: VersusMatch | null;
}

const BOARD_W = COLS * CELL;
const BOARD_H = VISIBLE * CELL;
const SINGLE = { boardX: 230, boardY: 40 };

// 1v1: two sides of HOLD | garbage meter | board | NEXT, with the timer between.
const VS_Y = 80;
const VS_HOLD_W = 130;
const VS_NEXT_W = 100;
const vsSide = (x: number) => ({ holdX: x, boardX: x + 156, nextX: x + 470 });
const MINE = vsSide(14);
// The opponent's side is laid out like ours, then drawn scaled down from (THEIRS_X, THEIRS_Y).
// THEIRS_Y keeps both sides' panel tops level. The chat box in index.html sits underneath.
const THEIRS = vsSide(0);
const THEIRS_X = 608;
const THEIRS_Y = (VS_Y - 8) * (1 - OPPONENT_SCALE);
/** A side with nothing on it yet. */
const EMPTY_SIDE: BoardState = { board: '', pending: 0, ko: false, hold: '', canHold: true, next: '' };

const FONT = '"Segoe UI", system-ui, -apple-system, sans-serif';

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private sprites: Sprites;
  /** Top-left of the local player's playfield in the current layout. */
  private bx = SINGLE.boardX;
  private by = SINGLE.boardY;
  private viewH = VIEW_H;

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.sprites = buildSprites();
    this.ctx = canvas.getContext('2d')!;
    this.setLayout(false);
  }

  /** Resize the canvas for single player or 1v1; returns the logical size. */
  setLayout(versus: boolean): { width: number; height: number } {
    const width = versus ? VIEW_W_VERSUS : VIEW_W;
    const height = versus ? VIEW_H_VERSUS : VIEW_H;
    this.bx = versus ? MINE.boardX : SINGLE.boardX;
    this.by = versus ? VS_Y : SINGLE.boardY;
    this.viewH = height;
    this.canvas.width = Math.round(width * this.sprites.dpr);
    this.canvas.height = Math.round(height * this.sprites.dpr);
    return { width, height };
  }

  draw(v: View): void {
    const { ctx } = this;
    const dpr = this.sprites.dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.sprites.background, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const g = v.game;
    if (v.phase === 'room') {
      this.drawRoom(v.now);
    } else if (!g || v.phase === 'menu' || v.phase === 'lobby') {
      this.drawEmptyBoard(v.now);
    } else if (v.versus) {
      this.drawVersus(v, v.versus);
    } else {
      const top = this.by;
      this.drawBoard(v);
      this.holdPanel(30, top, 170, 110, g.holdPiece, g.canHold);
      this.nextPanel(this.bx + BOARD_W + 30, top, 170, g.next(5), 24, 17);
      this.drawStats(g);
      this.drawPopups(v.fx, 34, top + 396, 168);
      this.drawOverlay(v);
    }
  }

  // ----------------------------------------------------------------- pieces

  private block(cell: number, x: number, y: number, size = CELL, alpha = 1): void {
    const spr = this.sprites.blocks[cell];
    if (!spr) return;
    const { ctx } = this;
    if (alpha !== 1) ctx.globalAlpha = alpha;
    ctx.drawImage(spr, x, y, size, size);
    if (alpha !== 1) ctx.globalAlpha = 1;
  }

  private mini(type: PieceType, cx: number, cy: number, size: number, alpha = 1): void {
    const cells = SHAPES[type][0];
    const xs = cells.map((c) => c[0]);
    const ys = cells.map((c) => c[1]);
    const w = (Math.max(...xs) - Math.min(...xs) + 1) * size;
    const h = (Math.max(...ys) - Math.min(...ys) + 1) * size;
    const ox = cx - w / 2 - Math.min(...xs) * size;
    const oy = cy - h / 2 - Math.min(...ys) * size;
    const id = PIECE_TYPES.indexOf(type) + 1;
    for (const [x, y] of cells) this.block(id, ox + x * size, oy + y * size, size, alpha);
  }

  // ------------------------------------------------------------------ panels

  private panel(x: number, y: number, w: number, h: number): void {
    const { ctx } = this;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 12);
    ctx.fillStyle = 'rgba(8,12,32,0.72)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(148,163,255,0.28)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  private label(text: string, x: number, y: number, align: CanvasTextAlign = 'left', color = '#a5b4fc'): void {
    const { ctx } = this;
    ctx.font = `700 12px ${FONT}`;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(text, x, y);
  }

  private fitText(text: string, x: number, y: number, maxW: number, px: number, weight = 800): void {
    const { ctx } = this;
    let size = px;
    ctx.font = `${weight} ${size}px ${FONT}`;
    while (ctx.measureText(text).width > maxW && size > 9) {
      size -= 1;
      ctx.font = `${weight} ${size}px ${FONT}`;
    }
    ctx.fillText(text, x, y);
  }

  private holdPanel(
    x: number, y: number, w: number, h: number, type: PieceType | null, canHold: boolean,
  ): void {
    this.panel(x, y, w, h);
    this.label('HOLD', x + 16, y + 22);
    if (type) this.mini(type, x + w / 2, y + h / 2 + 13, 20, canHold ? 1 : 0.35);
  }

  private nextPanel(
    x: number, y: number, w: number, next: PieceType[], firstSize: number, restSize: number,
  ): void {
    this.panel(x, y, w, 410);
    this.label('NEXT', x + 16, y + 22);
    next.forEach((t, i) => {
      if (i === 0) this.mini(t, x + w / 2, y + 82, firstSize);
      else this.mini(t, x + w / 2, y + 150 + (i - 1) * 62, restSize, 0.9);
    });
  }

  private drawStats(g: Game): void {
    const { ctx } = this;
    const y0 = this.by + 130;
    this.panel(30, y0, 170, 214);
    const total = Math.floor(g.timeMs / 1000);
    const time = `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
    const rows: [string, string][] = [
      ['SCORE', g.score.toLocaleString()],
      ['LINES', String(g.lines)],
      ['LEVEL', String(g.level)],
      ['TIME', time],
      ['PIECES', String(g.pieces)],
      ['ATTACK', String(g.attackSent)],
    ];
    rows.forEach(([k, val], i) => {
      const y = y0 + 24 + i * 32;
      this.label(k, 46, y);
      ctx.fillStyle = '#f8fafc';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'alphabetic';
      this.fitText(val, 184, y + 16, 124, 18);
    });
    // Chain badges.
    const by = y0 + 226;
    if (g.combo >= 1) this.badge(30, by, 80, `${g.combo} COMBO`, '#fb923c');
    if (g.b2b) this.badge(120, by, 80, 'B2B', '#f43f5e');
  }

  private badge(x: number, y: number, w: number, text: string, color: string): void {
    const { ctx } = this;
    ctx.beginPath();
    ctx.roundRect(x, y, w, 24, 12);
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.9;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#0b1020';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    this.fitText(text, x + w / 2, y + 13, w - 10, 13, 800);
    ctx.textBaseline = 'alphabetic';
  }

  /** Floating action text ("TETRIS", "3 COMBO", ...) stacked downward from (x, top). */
  private drawPopups(fx: Effects, x: number, top: number, maxW: number): void {
    const { ctx } = this;
    let y = top;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    for (const p of fx.popups) {
      if (y > this.viewH - 50) break; // keep the stack inside the canvas
      const t = p.age / POPUP_LIFE;
      const alpha = t < 0.6 ? 1 : Math.max(0, 1 - (t - 0.6) / 0.4);
      const pop = p.age < 160 ? 1 + (1 - p.age / 160) * 0.35 : 1;
      const size = (p.big ? 24 : 18) * pop;
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      ctx.shadowColor = p.color;
      ctx.shadowBlur = p.big ? 14 : 6;
      this.fitText(p.text, x, y + size, maxW, size);
      ctx.shadowBlur = 0;
      y += size + 6;
      if (p.sub) {
        ctx.fillStyle = '#cbd5e1';
        ctx.font = `700 12px ${FONT}`;
        ctx.fillText(p.sub, x, y + 10);
        y += 18;
      }
      y += 4;
    }
    ctx.globalAlpha = 1;
  }

  // ------------------------------------------------------------------ versus

  private drawVersus(v: View, m: VersusMatch): void {
    const g = m.game;

    // Local player.
    this.drawBoard(v);
    this.sidePanels(MINE, g.holdPiece, g.canHold, g.next(5), m.score.ko, m.score.sent);
    this.heading('YOU', MINE.boardX + BOARD_W / 2);

    this.drawOpponentSide(m.opponent, m.score.opponentKo, m.score.opponentSent, v.now);

    const hurry = m.stage === 'playing' && m.remainingMs <= m.durationMs - WARNING_AT_MS;
    this.drawTimer(m.remainingMs, hurry, v.now);
    this.drawPopups(v.fx, MINE.holdX + 2, VS_Y + 280, VS_HOLD_W - 2);
    this.drawVersusOverlay(m);
  }

  /** The 1v1 page while waiting to start: both sides empty. */
  private drawRoom(now: number): void {
    this.drawSnapshotBoard(MINE.boardX, EMPTY_SIDE, now);
    this.sidePanels(MINE, null, true, [], 0, 0);
    this.heading('YOU', MINE.boardX + BOARD_W / 2);
    this.drawOpponentSide(EMPTY_SIDE, 0, 0, now);
    this.drawTimer(MATCH_DURATION_MS, false, now);
  }

  /** HOLD, NEXT and battle stats around one board. */
  private sidePanels(
    side: ReturnType<typeof vsSide>, hold: PieceType | null, canHold: boolean, next: PieceType[],
    ko: number, sent: number,
  ): void {
    const top = VS_Y - 8;
    this.holdPanel(side.holdX, top, VS_HOLD_W, 104, hold, canHold);
    this.nextPanel(side.nextX, top, VS_NEXT_W, next, 19, 15);
    this.drawBattleStats(side.holdX, ko, sent);
  }

  /** The opponent's side: the same pieces of UI as ours, scaled down. */
  private drawOpponentSide(o: BoardState, ko: number, sent: number, now: number): void {
    const { ctx } = this;
    ctx.save();
    ctx.translate(THEIRS_X, THEIRS_Y);
    ctx.scale(OPPONENT_SCALE, OPPONENT_SCALE);
    this.drawSnapshotBoard(THEIRS.boardX, o, now);
    this.sidePanels(
      THEIRS, (o.hold || null) as PieceType | null, o.canHold, [...o.next] as PieceType[], ko, sent,
    );
    this.heading('OPPONENT', THEIRS.boardX + BOARD_W / 2);
    ctx.restore();
  }

  private heading(text: string, x: number): void {
    const { ctx } = this;
    ctx.font = `900 20px ${FONT}`;
    ctx.fillStyle = '#e0e7ff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(text, x, VS_Y - 22);
  }

  /** One side's battle stats: K.O.s it has scored and lines it has sent. */
  private drawBattleStats(x: number, ko: number, sent: number): void {
    const { ctx } = this;
    const y = VS_Y + 108;
    this.panel(x, y, VS_HOLD_W, 160);
    const stat = (name: string, value: number, dy: number, color: string) => {
      this.label(name, x + VS_HOLD_W / 2, y + dy, 'center');
      ctx.font = `900 40px ${FONT}`;
      ctx.fillStyle = color;
      ctx.fillText(String(value), x + VS_HOLD_W / 2, y + dy + 44);
    };
    stat('K.O.', ko, 24, '#fde047');
    stat('LINES SENT', sent, 98, '#86efac');
  }

  private drawTimer(remainingMs: number, hurry: boolean, now: number): void {
    const { ctx } = this;
    // Centred in the gap between the two sides, not on the canvas.
    const cx = THEIRS_X - 12;
    this.panel(cx - 76, 10, 152, 54);
    const secs = Math.ceil(remainingMs / 1000);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `900 38px ${FONT}`;
    ctx.fillStyle = hurry ? (Math.sin(now / 120) > 0 ? '#f87171' : '#fecaca') : '#f8fafc';
    ctx.fillText(`${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`, cx, 39);
    ctx.textBaseline = 'alphabetic';
  }

  /** A 1v1 board drawn from a snapshot string (the opponent's, or an empty one). */
  private drawSnapshotBoard(x: number, { board, pending, ko }: BoardState, now: number): void {
    const { ctx } = this;
    this.garbageMeter(x, VS_Y, pending, now);
    this.panel(x - 8, VS_Y - 8, BOARD_W + 16, BOARD_H + 16);
    ctx.fillStyle = 'rgba(4,6,18,0.86)';
    ctx.fillRect(x, VS_Y, BOARD_W, BOARD_H);
    this.gridLines(x, VS_Y);
    for (let i = 0; i < board.length; i++) {
      const cell = Number(board[i]);
      if (cell) this.block(cell, x + (i % COLS) * CELL, VS_Y + Math.floor(i / COLS) * CELL);
    }
    if (ko) {
      ctx.fillStyle = 'rgba(3,5,16,0.65)';
      ctx.fillRect(x, VS_Y, BOARD_W, BOARD_H);
      this.banner('K.O.', x + BOARD_W / 2, VS_Y + BOARD_H / 2, 88, '#fca5a5');
    }
  }

  /** Large glowing text centred on a point. */
  private banner(text: string, x: number, y: number, size: number, color: string): void {
    const { ctx } = this;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.shadowColor = color;
    ctx.shadowBlur = 22;
    ctx.font = `900 ${size}px ${FONT}`;
    ctx.fillText(text, x, y);
    ctx.shadowBlur = 0;
    ctx.textBaseline = 'alphabetic';
  }

  private drawVersusOverlay(m: VersusMatch): void {
    const { ctx } = this;
    const cx = this.bx + BOARD_W / 2;
    const cy = this.by + BOARD_H / 2;
    const scrim = () => {
      ctx.fillStyle = 'rgba(3,5,16,0.68)';
      ctx.fillRect(this.bx, this.by, BOARD_W, BOARD_H);
    };

    if (m.stage === 'countdown') {
      scrim();
      const left = Math.max(0, m.countdownMs - m.clock);
      const pulse = 1 + ((left % 1000) / 1000) * 0.35;
      this.banner(String(Math.max(1, Math.ceil(left / 1000))), cx, cy, Math.round(90 * pulse), '#fde68a');
    } else if (m.stage === 'playing') {
      if (m.koRemaining > 0) {
        scrim();
        this.banner('K.O.', cx, cy, 88, '#f87171');
      } else if (m.elapsedMs < 700) {
        this.banner('GO!', cx, cy, 64, '#86efac');
      }
    } else if (m.stage === 'toppedOut') {
      scrim();
      this.banner('K.O.', cx, cy, 88, '#f87171');
    } else if (m.stage === 'timeup') {
      scrim();
      this.banner('TIME UP', cx, cy, 52, '#fde68a');
    } else if (m.result) {
      const r = m.result;
      scrim();
      const title = r.result === 'win' ? 'YOU WIN!' : r.result === 'lose' ? 'YOU LOSE' : 'DRAW';
      const color = r.result === 'win' ? '#86efac' : r.result === 'lose' ? '#f87171' : '#fde68a';
      this.banner(title, cx, cy - 90, 48, color);
      ctx.textAlign = 'center';
      ctx.fillStyle = '#f8fafc';
      ctx.font = `700 18px ${FONT}`;
      // ctx.fillText(`K.O.   ${r.ko} : ${r.opponentKo}`, cx, cy - 34);
      // ctx.fillText(`Lines sent   ${r.sent} : ${r.opponentSent}`, cx, cy - 6);
      const why =
        r.reason === 'opponentLeft' ? 'Your opponent left the match': '';
      if (why) {
        ctx.fillStyle = '#cbd5e1';
        ctx.font = `600 14px ${FONT}`;
        this.fitText(why, cx, cy + 26, BOARD_W - 20, 14, 600);
      }
    }
  }

  // ------------------------------------------------------------------- board

  private drawEmptyBoard(now: number): void {
    const { ctx } = this;
    const { bx, by } = this;
    this.panel(bx - 8, by - 8, BOARD_W + 16, BOARD_H + 16);
    ctx.fillStyle = 'rgba(4,6,18,0.82)';
    ctx.fillRect(bx, by, BOARD_W, BOARD_H);
    this.gridLines(bx, by);
    // A slowly drifting decorative piece column.
    const types = PIECE_TYPES;
    for (let i = 0; i < 6; i++) {
      const t = types[(i * 3) % types.length];
      const y = ((now / 40 + i * 120) % (BOARD_H + 120)) - 60;
      this.mini(t, bx + 40 + ((i * 53) % 220), by + y, 20, 0.35);
    }
  }

  private gridLines(x0: number, y0: number): void {
    const { ctx } = this;
    ctx.strokeStyle = 'rgba(148,163,255,0.07)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 1; x < COLS; x++) {
      ctx.moveTo(x0 + x * CELL + 0.5, y0);
      ctx.lineTo(x0 + x * CELL + 0.5, y0 + BOARD_H);
    }
    for (let y = 1; y < VISIBLE; y++) {
      ctx.moveTo(x0, y0 + y * CELL + 0.5);
      ctx.lineTo(x0 + BOARD_W, y0 + y * CELL + 0.5);
    }
    ctx.stroke();
  }

  /** Red bar to the left of a board showing incoming garbage. */
  private garbageMeter(boardX: number, boardY: number, pending: number, now: number): void {
    const { ctx } = this;
    const x = boardX - 18;
    ctx.fillStyle = 'rgba(4,6,18,0.7)';
    ctx.beginPath();
    ctx.roundRect(x, boardY, 8, BOARD_H, 4);
    ctx.fill();
    if (pending > 0) {
      const h = Math.min(pending, VISIBLE) * CELL;
      const pulse = 0.7 + 0.3 * Math.sin(now / 90);
      ctx.fillStyle = `rgba(239,68,68,${pulse.toFixed(2)})`;
      ctx.beginPath();
      ctx.roundRect(x, boardY + BOARD_H - h, 8, h, 4);
      ctx.fill();
    }
  }

  private drawBoard(v: View): void {
    const { ctx } = this;
    const { bx, by } = this;
    const g = v.game!;
    const fx = v.fx;

    this.garbageMeter(bx, by, g.pendingGarbage, v.now);

    // Frame, with a danger pulse when the stack is high.
    const live = v.phase === 'playing' || v.versus?.stage === 'playing';
    const danger = live && g.isDanger();
    const dPulse = danger ? 0.5 + 0.5 * Math.sin(v.now / 140) : 0;
    this.panel(bx - 8, by - 8, BOARD_W + 16, BOARD_H + 16);
    if (danger || fx.garbageFlash > 0) {
      ctx.strokeStyle = `rgba(239,68,68,${Math.max(dPulse * 0.9, fx.garbageFlash).toFixed(2)})`;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect(bx - 8, by - 8, BOARD_W + 16, BOARD_H + 16, 12);
      ctx.stroke();
    }

    ctx.save();
    const sx = fx.shake > 0 ? (Math.random() - 0.5) * fx.shake : 0;
    const sy = fx.shake > 0 ? (Math.random() - 0.5) * fx.shake : 0;
    ctx.translate(sx, sy);
    ctx.beginPath();
    ctx.rect(bx, by, BOARD_W, BOARD_H);
    ctx.clip();

    ctx.fillStyle = 'rgba(4,6,18,0.86)';
    ctx.fillRect(bx, by, BOARD_W, BOARD_H);
    this.gridLines(bx, by);

    // Hard-drop trails.
    for (const t of fx.trails) {
      const a = 1 - t.age / 260;
      const grad = ctx.createLinearGradient(0, by + t.y0, 0, by + t.y1);
      grad.addColorStop(0, 'rgba(255,255,255,0)');
      grad.addColorStop(1, t.color);
      ctx.globalAlpha = a * 0.5;
      ctx.fillStyle = grad;
      ctx.fillRect(bx + t.x + 3, by + t.y0, CELL - 6, t.y1 - t.y0);
      ctx.globalAlpha = 1;
    }

    // Locked cells.
    for (let y = BUFFER; y < ROWS; y++) {
      for (let x = 0; x < COLS; x++) {
        const c = g.board[y * COLS + x];
        if (c !== 0) this.block(c, bx + x * CELL, by + (y - BUFFER) * CELL);
      }
    }

    // Ghost + active piece.
    const cur = g.cur;
    if (cur && !g.gameOver) {
      const pal = PALETTE[cur.type];
      const gy = g.ghostY();
      if (gy !== cur.y) {
        for (const [x, y] of g.cellsOf({ ...cur, y: gy })) {
          const px = bx + x * CELL;
          const py = by + (y - BUFFER) * CELL;
          ctx.fillStyle = pal.base;
          ctx.globalAlpha = 0.14;
          ctx.beginPath();
          ctx.roundRect(px + 2, py + 2, CELL - 4, CELL - 4, 5);
          ctx.fill();
          ctx.globalAlpha = 0.75;
          ctx.strokeStyle = pal.base;
          ctx.lineWidth = 2;
          ctx.stroke();
          ctx.globalAlpha = 1;
        }
      }
      const id = PIECE_TYPES.indexOf(cur.type) + 1;
      const lock = g.lockProgress;
      for (const [x, y] of g.cellsOf(cur)) {
        const px = bx + x * CELL;
        const py = by + (y - BUFFER) * CELL;
        this.block(id, px, py);
        if (lock > 0) {
          ctx.fillStyle = `rgba(255,255,255,${(lock * 0.5).toFixed(2)})`;
          ctx.beginPath();
          ctx.roundRect(px + 2, py + 2, CELL - 4, CELL - 4, 5);
          ctx.fill();
        }
      }
    }

    // Line-clear flashes.
    for (const f of fx.flashes) {
      const a = 1 - f.age / 380;
      ctx.globalAlpha = a * 0.9;
      const grad = ctx.createLinearGradient(bx, 0, bx + BOARD_W, 0);
      grad.addColorStop(0, 'rgba(255,255,255,0)');
      grad.addColorStop(0.5, '#ffffff');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = grad;
      const grow = (f.age / 380) * 8;
      ctx.fillRect(bx, by + f.y - grow / 2, BOARD_W, CELL + grow);
      ctx.globalAlpha = 1;
    }

    // Particles.
    for (const p of fx.particles) {
      ctx.globalAlpha = Math.max(0, p.life / p.max);
      ctx.fillStyle = p.color;
      ctx.fillRect(bx + p.x - p.size / 2, by + p.y - p.size / 2, p.size, p.size);
    }
    ctx.globalAlpha = 1;
    ctx.restore();
  }

  // ---------------------------------------------------------------- overlays

  private drawOverlay(v: View): void {
    const { ctx } = this;
    const { bx, by } = this;
    const cx = bx + BOARD_W / 2;
    const cy = by + BOARD_H / 2;
    const scrim = () => {
      ctx.fillStyle = 'rgba(3,5,16,0.68)';
      ctx.fillRect(bx, by, BOARD_W, BOARD_H);
    };
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    if (v.phase === 'ready' || v.phase === 'go') {
      const go = v.phase === 'go';
      ctx.fillStyle = go ? '#86efac' : '#fde68a';
      ctx.shadowColor = ctx.fillStyle;
      ctx.shadowBlur = 24;
      ctx.font = `900 ${go ? 64 : 52}px ${FONT}`;
      ctx.fillText(go ? 'GO!' : 'READY', cx, cy);
      ctx.shadowBlur = 0;
    } else if (v.phase === 'paused') {
      scrim();
      ctx.fillStyle = '#f8fafc';
      ctx.font = `800 40px ${FONT}`;
      ctx.fillText('PAUSED', cx, cy - 30);
      ctx.fillStyle = '#cbd5e1';
      ctx.font = `600 15px ${FONT}`;
      ctx.fillText('P / Esc  resume', cx, cy + 14);
      ctx.fillText('R  restart', cx, cy + 38);
      ctx.fillText('Q  main menu', cx, cy + 62);
    } else if (v.phase === 'over') {
      const g = v.game!;
      scrim();
      ctx.fillStyle = '#fca5a5';
      ctx.shadowColor = '#ef4444';
      ctx.shadowBlur = 18;
      ctx.font = `900 38px ${FONT}`;
      ctx.fillText('GAME OVER', cx, cy - 70);
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#f8fafc';
      ctx.font = `700 20px ${FONT}`;
      ctx.fillText(`${g.score.toLocaleString()} pts`, cx, cy - 26);
      ctx.fillStyle = '#cbd5e1';
      ctx.font = `600 14px ${FONT}`;
      ctx.fillText(`${g.lines} lines  ·  level ${g.level}  ·  ${g.pieces} pieces`, cx, cy + 4);
      ctx.fillText(`best combo ${Math.max(g.maxCombo, 0)}  ·  T-spins ${g.tspins}  ·  attack ${g.attackSent}`, cx, cy + 26);
      if (v.note) {
        ctx.fillStyle = '#fde68a';
        ctx.font = `800 15px ${FONT}`;
        ctx.fillText(v.note, cx, cy + 54);
      }
      ctx.fillStyle = '#e2e8f0';
      ctx.font = `700 15px ${FONT}`;
      ctx.fillText('R / Enter  play again', cx, cy + 86);
      ctx.fillText('Q  main menu', cx, cy + 108);
    }
    ctx.textBaseline = 'alphabetic';
  }
}
