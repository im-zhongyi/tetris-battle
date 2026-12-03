import { mulberry32 } from '../engine/rng';
import { PIECE_TYPES, type PieceType } from '../engine/constants';

/** Logical canvas size. The canvas is scaled by devicePixelRatio for crisp rendering. */
export const VIEW_W = 760;
/** 1v1 canvas: your side at full size, the opponent's at OPPONENT_SCALE, chat under it. */
export const VIEW_W_VERSUS = 1078;
export const OPPONENT_SCALE = 0.8;
export const VIEW_H_VERSUS = 700;
export const VIEW_H = 680;
export const CELL = 30;

export interface Palette {
  base: string;
  light: string;
  dark: string;
  glow: string;
}

export const PALETTE: Record<PieceType, Palette> = {
  I: { base: '#22d3ee', light: '#cffafe', dark: '#0e7490', glow: '#22d3ee' },
  O: { base: '#fde047', light: '#fef9c3', dark: '#a16207', glow: '#facc15' },
  T: { base: '#c084fc', light: '#f3e8ff', dark: '#7e22ce', glow: '#a855f7' },
  S: { base: '#4ade80', light: '#dcfce7', dark: '#15803d', glow: '#22c55e' },
  Z: { base: '#f87171', light: '#fee2e2', dark: '#b91c1c', glow: '#ef4444' },
  J: { base: '#60a5fa', light: '#dbeafe', dark: '#1d4ed8', glow: '#3b82f6' },
  L: { base: '#fb923c', light: '#ffedd5', dark: '#c2410c', glow: '#f97316' },
};

export interface Sprites {
  /** Index by board cell value: 1..7 pieces, 8 garbage. */
  blocks: HTMLCanvasElement[];
  background: HTMLCanvasElement;
  dpr: number;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** A glossy, beveled jelly-style block. */
function makeBlock(px: number, pal: Palette): HTMLCanvasElement {
  const [c, ctx] = makeCanvas(px, px);
  const m = px * 0.04;
  const s = px - m * 2;
  const r = px * 0.16;

  const body = ctx.createLinearGradient(0, 0, px, px);
  body.addColorStop(0, pal.light);
  body.addColorStop(0.35, pal.base);
  body.addColorStop(1, pal.dark);
  roundRect(ctx, m, m, s, s, r);
  ctx.fillStyle = body;
  ctx.fill();

  // Inner bevel: lit top/left, shaded bottom/right.
  ctx.save();
  roundRect(ctx, m, m, s, s, r);
  ctx.clip();
  const bevel = px * 0.16;
  ctx.fillStyle = 'rgba(255,255,255,0.38)';
  ctx.fillRect(m, m, s, bevel);
  ctx.fillRect(m, m, bevel, s);
  ctx.fillStyle = 'rgba(0,0,0,0.30)';
  ctx.fillRect(m, px - m - bevel, s, bevel);
  ctx.fillRect(px - m - bevel, m, bevel, s);

  // Centre face.
  const face = ctx.createLinearGradient(0, m + bevel, 0, px - m - bevel);
  face.addColorStop(0, pal.base);
  face.addColorStop(1, pal.dark);
  ctx.fillStyle = face;
  ctx.globalAlpha = 0.85;
  ctx.fillRect(m + bevel, m + bevel, s - bevel * 2, s - bevel * 2);
  ctx.globalAlpha = 1;

  // Gloss highlight.
  const gloss = ctx.createLinearGradient(0, m, 0, px * 0.55);
  gloss.addColorStop(0, 'rgba(255,255,255,0.55)');
  gloss.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = gloss;
  ctx.beginPath();
  ctx.ellipse(px * 0.5, px * 0.2, px * 0.36, px * 0.17, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  roundRect(ctx, m, m, s, s, r);
  ctx.strokeStyle = 'rgba(0,0,0,0.55)';
  ctx.lineWidth = Math.max(1, px * 0.04);
  ctx.stroke();
  return c;
}

/** Steel garbage block with hazard-style diagonal stripes. */
function makeGarbage(px: number): HTMLCanvasElement {
  const [c, ctx] = makeCanvas(px, px);
  const m = px * 0.04;
  const s = px - m * 2;
  roundRect(ctx, m, m, s, s, px * 0.12);
  const g = ctx.createLinearGradient(0, 0, px, px);
  g.addColorStop(0, '#9ca3af');
  g.addColorStop(1, '#4b5563');
  ctx.fillStyle = g;
  ctx.fill();
  ctx.save();
  roundRect(ctx, m, m, s, s, px * 0.12);
  ctx.clip();
  ctx.strokeStyle = 'rgba(0,0,0,0.22)';
  ctx.lineWidth = px * 0.1;
  for (let i = -px; i < px * 2; i += px * 0.28) {
    ctx.beginPath();
    ctx.moveTo(i, px);
    ctx.lineTo(i + px, 0);
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(255,255,255,0.28)';
  ctx.fillRect(m, m, s, px * 0.12);
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.fillRect(m, px - m - px * 0.12, s, px * 0.12);
  ctx.restore();
  // Rivets.
  ctx.fillStyle = '#e5e7eb';
  for (const [rx, ry] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) {
    ctx.beginPath();
    ctx.arc(px * rx, px * ry, px * 0.045, 0, Math.PI * 2);
    ctx.fill();
  }
  roundRect(ctx, m, m, s, s, px * 0.12);
  ctx.strokeStyle = 'rgba(0,0,0,0.6)';
  ctx.lineWidth = Math.max(1, px * 0.04);
  ctx.stroke();
  return c;
}

/** Nebula + starfield backdrop. */
function makeBackground(w: number, h: number, dpr: number): HTMLCanvasElement {
  const [c, ctx] = makeCanvas(Math.round(w * dpr), Math.round(h * dpr));
  ctx.scale(dpr, dpr);
  const base = ctx.createLinearGradient(0, 0, w, h);
  base.addColorStop(0, '#070b1c');
  base.addColorStop(0.5, '#120a2e');
  base.addColorStop(1, '#06141f');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, w, h);

  const rnd = mulberry32(20240901);
  const blobs: [number, number, number, string][] = [
    [0.15, 0.2, 340, 'rgba(124,58,237,0.30)'],
    [0.85, 0.3, 300, 'rgba(14,165,233,0.22)'],
    [0.5, 0.95, 380, 'rgba(236,72,153,0.20)'],
    [0.9, 0.9, 260, 'rgba(34,197,94,0.14)'],
    [0.1, 0.85, 260, 'rgba(59,130,246,0.18)'],
  ];
  for (const [bx, by, br, col] of blobs) {
    const g = ctx.createRadialGradient(bx * w, by * h, 0, bx * w, by * h, br);
    g.addColorStop(0, col);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }
  for (let i = 0; i < 220; i++) {
    const x = rnd() * w;
    const y = rnd() * h;
    const a = 0.15 + rnd() * 0.7;
    const r = rnd() < 0.08 ? 1.6 : rnd() * 0.9 + 0.3;
    ctx.fillStyle = `rgba(255,255,255,${a.toFixed(2)})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  // Faint diagonal light streaks.
  ctx.save();
  ctx.globalAlpha = 0.05;
  ctx.fillStyle = '#fff';
  for (let i = 0; i < 5; i++) {
    ctx.save();
    ctx.translate(rnd() * w, 0);
    ctx.rotate(0.45);
    ctx.fillRect(0, -50, 22 + rnd() * 50, h * 1.6);
    ctx.restore();
  }
  ctx.restore();
  return c;
}

export function buildSprites(): Sprites {
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const px = Math.round(CELL * dpr);
  const blocks: HTMLCanvasElement[] = [document.createElement('canvas')];
  for (const t of PIECE_TYPES) blocks.push(makeBlock(px, PALETTE[t]));
  blocks.push(makeGarbage(px));
  return { blocks, background: makeBackground(VIEW_W_VERSUS, VIEW_H_VERSUS, dpr), dpr };
}
