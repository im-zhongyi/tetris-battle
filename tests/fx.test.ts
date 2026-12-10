import { describe, expect, it } from 'vitest';
import { Effects, PERFECT_LIFE_MS, SPIN_LIFE_MS } from '../src/client/fx';
import { BUFFER, COLS, ROWS } from '../src/engine/constants';
import { Game } from '../src/engine/game';

/** A game wired to its effects, with the given first pieces. */
function make(pieces: ('I' | 'T' | 'O')[]) {
  const fx = new Effects();
  const g = new Game({ seed: 1, pieces });
  g.onEvent = (e) => fx.onEvent(e);
  return { g, fx };
}
const fillRow = (g: Game, y: number, holes: number[]) => {
  for (let x = 0; x < COLS; x++) if (!holes.includes(x)) g.board[y * COLS + x] = 1;
};
const bottom = ROWS - 1;

describe('clear effects', () => {
  it('outlines the T where a T-spin locked', () => {
    const { g, fx } = make(['T', 'O']);
    fillRow(g, bottom, [4]);
    g.board[(bottom - 2) * COLS + 3] = 1; // overhang corner
    g.cur = { type: 'T', rot: 3, x: 3, y: bottom - 2 };
    g.rotate(-1);
    g.hardDrop();
    expect(fx.spins).toHaveLength(1);
    expect(fx.spins[0].cells).toHaveLength(4);
    // The lowest cell of the T sits in the bottom row of the visible board.
    expect(Math.max(...fx.spins[0].cells.map((c) => c[1]))).toBe(bottom - BUFFER);
    expect(fx.perfectAge).toBeNull();
    fx.update(SPIN_LIFE_MS);
    expect(fx.spins).toHaveLength(0);
  });

  it('plays the perfect clear effect once, then removes it', () => {
    const { g, fx } = make(['I', 'O']);
    fillRow(g, bottom, [0, 1, 2, 3]);
    for (let i = 0; i < 3; i++) g.move(-1);
    g.hardDrop();
    expect(fx.perfectAge).toBe(0);
    expect(fx.spins).toHaveLength(0);
    fx.update(PERFECT_LIFE_MS);
    expect(fx.perfectAge).toBeNull();
  });
});
