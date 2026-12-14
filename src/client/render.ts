import { BUFFER, COLS, PIECE_TYPES, ROWS, VISIBLE, type PieceType } from '../engine/constants';
import type { Game } from '../engine/game';
import { SHAPES } from '../engine/pieces';
import { MATCH_DURATION_MS, WARNING_AT_MS, type BoardState } from '../engine/protocol';
import {
  CELL, OPPONENT_SCALE, PALETTE, VIEW_H, VIEW_H_VERSUS, VIEW_W, VIEW_W_VERSUS, buildSprites,
  type Sprites,
} from './assets';
import {
  PERFECT_LIFE_MS, POPUP_LIFE, SEND_FLIGHT_MS, SPIN_LIFE_MS, type Effects, type LineSend,
  type SpinFx,
} from './fx';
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
  /** 1v1 player names; '' shows YOU or OPPONENT. */
  names?: { you: string; opponent: string };
  /** On a touch device, so on-screen text should not name keys. */
  touch?: boolean;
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
/**
 * 'wide' is the desktop (and sideways phone) arrangement. 'tall' is for upright phones: one
 * large board, with the opponent's board small beside it in 1v1.
 */
export type Layout = 'wide-single' | 'wide-versus' | 'tall-single' | 'tall-versus';

// Upright phone layouts, in canvas units that match CSS pixels on a 375-wide screen.
// `scale` shrinks the 300 x 600 board drawing to fit.
const TALL_W = 375;
const TALL_VERSUS = { height: 524, boardX: 75, boardY: 62, scale: 0.75, rivalX: 311, rivalY: 246, rivalScale: 0.2 };
const TALL_SINGLE = { height: 586, boardX: 56, boardY: 50, scale: 0.88 };

/** A side with nothing on it yet. */
const EMPTY_SIDE: BoardState = { board: '', pending: 0, ko: false, hold: '', canHold: true, next: '' };

/** A point in the opponent's (unscaled) layout, in canvas coordinates. */
const theirPoint = (x: number, y: number) => ({
  x: THEIRS_X + x * OPPONENT_SCALE,
  y: THEIRS_Y + y * OPPONENT_SCALE,
});
// Send-line effect: squares in the chain, how far each trails the one ahead, and the landing spark.
const SEND_SQUARES = 6;
const SEND_SPACING = 0.07;
const SEND_BURST_MS = 220;
const SEND_SPARK_MS = 220;

const FONT = '"Segoe UI", system-ui, -apple-system, sans-serif';

/** Where the send-line effect starts and lands, and how large to draw it. */
interface SendEnds {
  mine: (fromY: number) => { x: number; y: number };
  myMeter: { x: number; y: number };
  theirs: { x: number; y: number };
  theirMeter: { x: number; y: number };
  size: number;
}

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private sprites: Sprites;
  /** Top-left of the local player's playfield in the current layout. */
  private bx = SINGLE.boardX;
  private by = SINGLE.boardY;
  private viewH = VIEW_H;
  private layout: Layout = 'wide-single';

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.sprites = buildSprites();
    this.ctx = canvas.getContext('2d')!;
    this.setLayout('wide-single');
  }

  /** Resize the canvas for a layout; returns the logical size. */
  setLayout(layout: Layout): { width: number; height: number } {
    this.layout = layout;
    const [width, height] = {
      'wide-single': [VIEW_W, VIEW_H],
      'wide-versus': [VIEW_W_VERSUS, VIEW_H_VERSUS],
      'tall-single': [TALL_W, TALL_SINGLE.height],
      'tall-versus': [TALL_W, TALL_VERSUS.height],
    }[layout];
    this.bx = layout === 'wide-versus' ? MINE.boardX : SINGLE.boardX;
    this.by = layout === 'wide-versus' ? VS_Y : SINGLE.boardY;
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
    if (this.layout === 'tall-versus') {
      this.drawTallVersus(v);
    } else if (this.layout === 'tall-single') {
      if (g) this.drawTallSingle(v, g);
    } else if (v.phase === 'room') {
      this.drawRoom(v);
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
    this.heading(v.names?.you || 'YOU', MINE.boardX + BOARD_W / 2);

    this.drawOpponentSide(
      m.opponent, m.score.opponentKo, m.score.opponentSent, v.now, v.names?.opponent,
    );

    const hurry = m.stage === 'playing' && m.remainingMs <= m.durationMs - WARNING_AT_MS;
    this.drawTimer(m.remainingMs, hurry, v.now);
    this.drawPopups(v.fx, MINE.holdX + 2, VS_Y + 280, VS_HOLD_W - 2);
    this.drawSends(v.fx.sends, {
      mine: (fromY) => ({ x: MINE.boardX + BOARD_W / 2, y: VS_Y + fromY }),
      myMeter: { x: MINE.boardX - 14, y: VS_Y + BOARD_H - 40 },
      theirs: theirPoint(THEIRS.boardX + BOARD_W / 2, VS_Y + BOARD_H / 2),
      theirMeter: theirPoint(THEIRS.boardX - 14, VS_Y + BOARD_H - 40),
      size: 1,
    });
    this.drawVersusOverlay(m);
  }

  /**
   * Lines being sent: hollow squares burst from the sender's board, arc across in a chain
   * and spark at the bottom of the receiver's garbage meter.
   */
  private drawSends(sends: LineSend[], ends: SendEnds): void {
    if (!sends.length) return;
    const { ctx } = this;
    const z = ends.size;
    ctx.save();
    ctx.strokeStyle = '#4fe3ff';
    ctx.shadowColor = '#06b6d4';
    ctx.shadowBlur = 12;
    ctx.lineJoin = 'round';

    for (const s of sends) {
      const from = s.incoming ? ends.theirs : ends.mine(s.fromY);
      const to = s.incoming ? ends.myMeter : ends.theirMeter;
      // Quadratic curve with its control point above both ends.
      const ctrl = { x: (from.x + to.x) / 2, y: Math.min(from.y, to.y) - 240 * z };

      if (s.age < SEND_BURST_MS) {
        const k = s.age / SEND_BURST_MS;
        ctx.globalAlpha = 1 - k;
        for (let i = 0; i < 5; i++) {
          const a = (i / 5) * Math.PI * 2 + k * 2;
          this.hollowSquare(from.x + Math.cos(a) * 44 * k * z, from.y + Math.sin(a) * 44 * k * z, (16 + 14 * k) * z, a);
        }
      }

      ctx.globalAlpha = 1;
      for (let i = 0; i < SEND_SQUARES; i++) {
        const t = s.age / SEND_FLIGHT_MS - i * SEND_SPACING;
        if (t < 0 || t > 1) continue;
        const u = 1 - t;
        this.hollowSquare(
          u * u * from.x + 2 * u * t * ctrl.x + t * t * to.x,
          u * u * from.y + 2 * u * t * ctrl.y + t * t * to.y,
          (17 - i * 1.3) * z,
          s.age / 110 + i * 0.6,
        );
      }

      const hit = s.age - SEND_FLIGHT_MS;
      if (hit >= 0 && hit < SEND_SPARK_MS) {
        const k = hit / SEND_SPARK_MS;
        ctx.globalAlpha = 1 - k;
        ctx.lineWidth = 3;
        ctx.beginPath();
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * Math.PI * 2;
          ctx.moveTo(to.x + Math.cos(a) * (5 + 20 * k) * z, to.y + Math.sin(a) * (5 + 20 * k) * z);
          ctx.lineTo(to.x + Math.cos(a) * (13 + 30 * k) * z, to.y + Math.sin(a) * (13 + 30 * k) * z);
        }
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  private hollowSquare(x: number, y: number, size: number, angle: number): void {
    const { ctx } = this;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.lineWidth = 3;
    ctx.strokeRect(-size / 2, -size / 2, size, size);
    ctx.restore();
  }

  // ------------------------------------------------------------ upright phones

  /**
   * Draw the local board at (x, y), scaled. The drawing inside works in board coordinates,
   * so the board's effects and overlays need no changes.
   */
  private onBoardAt(x: number, y: number, scale: number, draw: () => void): void {
    const { ctx, bx, by } = this;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    this.bx = 0;
    this.by = 0;
    draw();
    this.bx = bx;
    this.by = by;
    ctx.restore();
  }

  /** A snapshot board (the opponent's, or an empty one) at (x, y), scaled. */
  private snapshotAt(x: number, y: number, scale: number, state: BoardState, now: number): void {
    const { ctx } = this;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    ctx.translate(0, -VS_Y);
    this.drawSnapshotBoard(0, state, now);
    ctx.restore();
  }

  private holdBox(x: number, y: number, w: number, h: number, type: PieceType | null, canHold: boolean): void {
    this.panel(x, y, w, h);
    this.label('HOLD', x + w / 2, y + 16, 'center');
    if (type) this.mini(type, x + w / 2, y + h / 2 + 9, Math.floor((w - 6) / 4), canHold ? 1 : 0.35);
  }

  private nextBox(x: number, y: number, w: number, next: PieceType[], size: number, gap: number): void {
    this.panel(x, y, w, 26 + next.length * gap);
    this.label('NEXT', x + w / 2, y + 16, 'center');
    next.forEach((t, i) => this.mini(t, x + w / 2, y + 26 + gap / 2 + i * gap, size));
  }

  private statBox(x: number, y: number, w: number, name: string, value: number, color: string): void {
    const { ctx } = this;
    this.panel(x, y, w, 50);
    this.label(name, x + w / 2, y + 17, 'center');
    ctx.font = `900 22px ${FONT}`;
    ctx.fillStyle = color;
    ctx.fillText(String(value), x + w / 2, y + 41);
  }

  /** 1v1 on an upright phone, before, during and after a round. */
  private drawTallVersus(v: View): void {
    const { ctx } = this;
    const t = TALL_VERSUS;
    const m = v.versus ?? null;
    const me = m ? m.game : null;
    const rival = m ? m.opponent : EMPTY_SIDE;

    if (m) this.onBoardAt(t.boardX, t.boardY, t.scale, () => this.drawBoard(v));
    else this.snapshotAt(t.boardX, t.boardY, t.scale, EMPTY_SIDE, v.now);

    // Left of the board: hold and our own stats.
    this.holdBox(6, t.boardY - 6, 52, 62, me?.holdPiece ?? null, me?.canHold ?? true);
    this.statBox(6, t.boardY + 62, 52, 'K.O.', m?.score.ko ?? 0, '#fde047');
    this.statBox(6, t.boardY + 118, 52, 'SENT', m?.score.sent ?? 0, '#86efac');

    // Right of the board: next pieces, then the opponent in miniature.
    this.nextBox(312, t.boardY - 6, 58, me ? me.next(3) : [], 9, 40);
    ctx.fillStyle = '#e0e7ff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    this.fitText(v.names?.opponent || 'RIVAL', 341, t.rivalY - 10, 64, 12, 800);
    this.snapshotAt(t.rivalX, t.rivalY, t.rivalScale, rival, v.now);
    this.statBox(312, t.rivalY + 130, 58, 'K.O.', m?.score.opponentKo ?? 0, '#fde047');

    const remaining = m ? m.remainingMs : MATCH_DURATION_MS;
    const hurry = !!m && m.stage === 'playing' && m.remainingMs <= m.durationMs - WARNING_AT_MS;
    this.drawTimer(remaining, hurry, v.now);
    if (!m) return;

    this.drawPopups(v.fx, t.boardX + 8, t.boardY + 40, BOARD_W * t.scale - 16);
    const onMine = (x: number, y: number) => ({ x: t.boardX + x * t.scale, y: t.boardY + y * t.scale });
    const onTheirs = (x: number, y: number) => ({ x: t.rivalX + x * t.rivalScale, y: t.rivalY + y * t.rivalScale });
    this.drawSends(v.fx.sends, {
      mine: (fromY) => onMine(BOARD_W / 2, fromY),
      myMeter: onMine(-14, BOARD_H - 40),
      theirs: onTheirs(BOARD_W / 2, BOARD_H / 2),
      theirMeter: onTheirs(-14, BOARD_H - 40),
      size: 0.65,
    });
    this.onBoardAt(t.boardX, t.boardY, t.scale, () => this.drawVersusOverlay(m));
  }

  /** Single player on an upright phone. */
  private drawTallSingle(v: View, g: Game): void {
    const { ctx } = this;
    const t = TALL_SINGLE;
    this.onBoardAt(t.boardX, t.boardY, t.scale, () => this.drawBoard(v));
    this.holdBox(2, t.boardY - 6, 36, 62, g.holdPiece, g.canHold);
    this.nextBox(330, t.boardY - 6, 43, g.next(5), 8, 34);

    // Score line between the settings and pause buttons.
    this.panel(50, 8, 275, 34);
    ctx.fillStyle = '#f8fafc';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    this.fitText(`Score ${g.score.toLocaleString()}  ·  Lines ${g.lines}  ·  Lv ${g.level}`, 187, 30, 259, 14, 800);

    this.drawPopups(v.fx, t.boardX + 8, t.boardY + 40, BOARD_W * t.scale - 16);
    this.onBoardAt(t.boardX, t.boardY, t.scale, () => this.drawOverlay(v));
  }

  /** The 1v1 page while waiting to start: both sides empty. */
  private drawRoom(v: View): void {
    const { now } = v;
    this.drawSnapshotBoard(MINE.boardX, EMPTY_SIDE, now);
    this.sidePanels(MINE, null, true, [], 0, 0);
    this.heading(v.names?.you || 'YOU', MINE.boardX + BOARD_W / 2);
    this.drawOpponentSide(EMPTY_SIDE, 0, 0, now, v.names?.opponent);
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
  private drawOpponentSide(
    o: BoardState, ko: number, sent: number, now: number, name?: string,
  ): void {
    const { ctx } = this;
    ctx.save();
    ctx.translate(THEIRS_X, THEIRS_Y);
    ctx.scale(OPPONENT_SCALE, OPPONENT_SCALE);
    this.drawSnapshotBoard(THEIRS.boardX, o, now);
    this.sidePanels(
      THEIRS, (o.hold || null) as PieceType | null, o.canHold, [...o.next] as PieceType[], ko, sent,
    );
    this.heading(name || 'OPPONENT', THEIRS.boardX + BOARD_W / 2);
    ctx.restore();
  }

  private heading(text: string, x: number): void {
    const { ctx } = this;
    ctx.font = `900 20px ${FONT}`;
    ctx.fillStyle = '#e0e7ff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    this.fitText(text, x, VS_Y - 22, BOARD_W, 20, 900); // shrinks a long name to fit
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
    const tall = this.layout === 'tall-versus';
    // Wide: centred in the gap between the two sides. Tall: above our board.
    const cx = tall ? TALL_VERSUS.boardX + (BOARD_W * TALL_VERSUS.scale) / 2 : THEIRS_X - 12;
    if (tall) this.panel(cx - 46, 8, 92, 38);
    else this.panel(cx - 76, 10, 152, 54);
    const secs = Math.ceil(remainingMs / 1000);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `900 ${tall ? 26 : 38}px ${FONT}`;
    ctx.fillStyle = hurry ? (Math.sin(now / 120) > 0 ? '#f87171' : '#fecaca') : '#f8fafc';
    ctx.fillText(`${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`, cx, tall ? 28 : 39);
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
        r.reason === 'opponentLeft' ? 'Your opponent left the match'
        : r.reason !== 'outOfSync' ? ''
        : r.result === 'lose' ? 'Your game lost sync with the server'
        : 'Your opponent lost sync';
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

    // Outside the board clip: the enlarged outline may reach past the edges.
    for (const spin of fx.spins) this.drawSpin(spin);
    if (fx.perfectAge !== null) this.drawPerfectClear(fx.perfectAge);
  }

  /** T-spin: the piece's outline, enlarged and turning once, white then pink. */
  private drawSpin({ cells, age }: SpinFx): void {
    const { ctx, bx, by } = this;
    const t = age / SPIN_LIFE_MS;
    const filled = new Set(cells.map(([x, y]) => `${x},${y}`));
    const midX = cells.reduce((sum, c) => sum + c[0] + 0.5, 0) / cells.length;
    const midY = cells.reduce((sum, c) => sum + c[1] + 0.5, 0) / cells.length;
    const scale = 1.7 - 0.35 * t;
    const color = age < 90 ? '#ffffff' : '#f472d0';

    ctx.save();
    ctx.translate(bx + midX * CELL, by + midY * CELL);
    ctx.rotate(t * Math.PI * 2);
    ctx.scale(scale, scale);
    ctx.globalAlpha = t < 0.75 ? 1 : Math.max(0, (1 - t) / 0.25);
    ctx.strokeStyle = color;
    ctx.shadowColor = color;
    ctx.shadowBlur = 16;
    ctx.lineWidth = 6 / scale;
    ctx.lineCap = 'round';
    ctx.beginPath();
    const edge = (x1: number, y1: number, x2: number, y2: number) => {
      ctx.moveTo((x1 - midX) * CELL, (y1 - midY) * CELL);
      ctx.lineTo((x2 - midX) * CELL, (y2 - midY) * CELL);
    };
    // Only the sides with no neighbouring cell, which together trace the shape.
    for (const [x, y] of cells) {
      if (!filled.has(`${x},${y - 1}`)) edge(x, y, x + 1, y);
      if (!filled.has(`${x},${y + 1}`)) edge(x, y + 1, x + 1, y + 1);
      if (!filled.has(`${x - 1},${y}`)) edge(x, y, x, y + 1);
      if (!filled.has(`${x + 1},${y}`)) edge(x + 1, y, x + 1, y + 1);
    }
    ctx.stroke();
    ctx.restore();
  }

  /** Light rays fanning across the board, sparkles, and large text. */
  private drawPerfectClear(age: number): void {
    const { ctx, bx, by } = this;
    const t = age / PERFECT_LIFE_MS;
    const fade = Math.max(0, Math.min(1, t / 0.1, (1 - t) / 0.2));
    const cx = bx + BOARD_W / 2;
    const cy = by + BOARD_H * 0.42;

    ctx.save();
    ctx.beginPath();
    ctx.rect(bx, by, BOARD_W, BOARD_H);
    ctx.clip();
    const glow = ctx.createRadialGradient(cx, cy, 10, cx, cy, BOARD_H * 0.7);
    glow.addColorStop(0, 'rgba(217,249,157,0.75)');
    glow.addColorStop(0.35, 'rgba(101,163,13,0.35)');
    glow.addColorStop(1, 'rgba(20,83,45,0)');
    ctx.globalAlpha = fade;
    ctx.fillStyle = glow;
    ctx.fillRect(bx, by, BOARD_W, BOARD_H);
    ctx.fillStyle = 'rgba(190,242,100,0.28)';
    const rays = 14;
    for (let i = 0; i < rays; i++) {
      const a = (i / rays) * Math.PI * 2 + age / 900;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, BOARD_H, a, a + Math.PI / rays);
      ctx.closePath();
      ctx.fill();
    }
    ctx.fillStyle = '#ffffff';
    for (let i = 0; i < 12; i++) {
      // Fixed scatter; each sparkle twinkles on its own phase.
      const x = bx + 20 + ((i * 97) % (BOARD_W - 40));
      const y = by + 40 + ((i * 173) % (BOARD_H - 80));
      const r = 9 * Math.max(0, Math.sin(age / 110 + i * 1.7));
      ctx.beginPath();
      ctx.moveTo(x, y - r);
      ctx.quadraticCurveTo(x, y, x + r, y);
      ctx.quadraticCurveTo(x, y, x, y + r);
      ctx.quadraticCurveTo(x, y, x - r, y);
      ctx.quadraticCurveTo(x, y, x, y - r);
      ctx.fill();
    }
    ctx.restore();

    // The words drop in from oversized.
    const pop = age < 200 ? 1.35 - 0.35 * (age / 200) : 1;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(pop, pop);
    ctx.globalAlpha = fade;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `italic 900 54px ${FONT}`;
    ctx.lineJoin = 'round';
    ctx.lineWidth = 10;
    ctx.strokeStyle = '#14532d';
    const fill = ctx.createLinearGradient(0, -55, 0, 55);
    fill.addColorStop(0, '#ffffff');
    fill.addColorStop(1, '#a3e635');
    ctx.fillStyle = fill;
    for (const [word, dy] of [['PERFECT', -29], ['CLEAR!', 29]] as const) {
      ctx.strokeText(word, 0, dy);
      ctx.fillText(word, 0, dy);
    }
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
      if (v.touch) {
        ctx.fillText('Use the buttons below', cx, cy + 14);
      } else {
        ctx.fillText('P / Esc  resume', cx, cy + 14);
        ctx.fillText('R  restart', cx, cy + 38);
        ctx.fillText('Q  main menu', cx, cy + 62);
      }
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
      if (v.touch) {
        ctx.fillText('Tap Restart to play again', cx, cy + 86);
      } else {
        ctx.fillText('R / Enter  play again', cx, cy + 86);
        ctx.fillText('Q  main menu', cx, cy + 108);
      }
    }
    ctx.textBaseline = 'alphabetic';
  }
}
