import { describe, expect, it } from 'vitest';
import { BUFFER, COLS, ROWS, type PieceType } from '../src/engine/constants';
import { Game, attackFor, type ClearInfo, type GameEvent } from '../src/engine/game';

const R = ROWS - 1;

function make(pieces: PieceType[]) {
  const g = new Game({ seed: 1, pieces });
  const events: GameEvent[] = [];
  g.onEvent = (e) => events.push(e);
  return { g, events };
}

function fillRow(g: Game, y: number, holes: number[]) {
  for (let x = 0; x < COLS; x++) g.board[y * COLS + x] = holes.includes(x) ? 0 : 1;
}

function lastClear(events: GameEvent[]): ClearInfo {
  const e = [...events].reverse().find((x) => x.type === 'clear');
  if (!e || e.type !== 'clear') throw new Error('no clear event');
  return e.info;
}

describe('randomizer', () => {
  it('deals every piece once per 7-piece bag', () => {
    const g = new Game({ seed: 42 });
    const seen: string[] = [g.cur!.type, ...g.next(6)];
    expect(new Set(seen).size).toBe(7);
  });

  it('is deterministic for a given seed', () => {
    const a = new Game({ seed: 7 });
    const b = new Game({ seed: 7 });
    expect(a.next(7)).toEqual(b.next(7));
  });
});

describe('movement', () => {
  it('hard drop lands on the floor and scores 2 per cell', () => {
    const { g, events } = make(['O', 'T']);
    g.hardDrop();
    const hd = events.find((e) => e.type === 'hardDrop');
    expect(hd && hd.type === 'hardDrop' && hd.distance).toBeGreaterThan(0);
    expect(g.board[R * COLS + 4]).not.toBe(0);
    expect(g.board[R * COLS + 5]).not.toBe(0);
    expect(g.score).toBeGreaterThanOrEqual(2 * 18);
    expect(g.cur!.type).toBe('T');
  });

  it('refuses to move through walls and reports it', () => {
    const { g, events } = make(['I', 'I']);
    for (let i = 0; i < 6; i++) g.move(-1);
    expect(g.cur!.x).toBe(0);
    expect(events.some((e) => e.type === 'moveFail')).toBe(true);
  });

  it('wall-kicks a vertical I piece off the right wall (SRS)', () => {
    const { g } = make(['I', 'I']);
    g.cur = { type: 'I', rot: 1, x: 7, y: 30 };
    expect(g.rotate(-1)).toBe(true);
    expect(g.cur!.rot).toBe(0);
    expect(g.cur!.x).toBe(6);
  });

  it('holds once per piece and swaps on the second hold', () => {
    const { g, events } = make(['I', 'O', 'T']);
    expect(g.hold()).toBe(true);
    expect(g.holdPiece).toBe('I');
    expect(g.cur!.type).toBe('O');
    expect(g.hold()).toBe(false);
    expect(events.some((e) => e.type === 'holdFail')).toBe(true);
    g.hardDrop();
    expect(g.hold()).toBe(true);
    expect(g.cur!.type).toBe('I');
    expect(g.holdPiece).toBe('T');
  });

  it('locks after the lock delay when resting on the floor', () => {
    const { g } = make(['O', 'T']);
    for (let i = 0; i < 400 && g.cur!.type === 'O'; i++) g.update(50);
    expect(g.cur!.type).toBe('T');
    expect(g.pieces).toBe(1);
  });
});

describe('soft drop', () => {
  const fall = (rate: number) => {
    const { g } = make(['T', 'O']);
    g.softDropRate = rate;
    g.softDrop = true;
    const y0 = g.cur!.y;
    for (let i = 0; i < 10; i++) g.update(50); // 0.5 s
    return g.cur!.y - y0;
  };

  it('falls at the configured rows-per-second, not instantly', () => {
    expect(fall(4)).toBe(2);
    expect(fall(10)).toBe(5);
    expect(fall(20)).toBe(10);
  });

  it('is never slower than gravity', () => {
    const { g } = make(['T']);
    g.level = 15; // gravity far faster than 2 rows/s
    g.softDropRate = 2;
    g.softDrop = true;
    const y0 = g.cur!.y;
    g.update(50);
    expect(g.cur!.y - y0).toBeGreaterThan(1);
  });
});

describe('line clears', () => {
  it('clears a single line', () => {
    const { g, events } = make(['I', 'O']);
    fillRow(g, R, [0, 1, 2, 3]);
    g.move(-1); g.move(-1); g.move(-1);
    g.hardDrop();
    const c = lastClear(events);
    expect(c.lines).toBe(1);
    expect(c.tspin).toBe('none');
    expect(g.lines).toBe(1);
    expect(g.combo).toBe(0);
  });

  it('clears a tetris, then back-to-back tetris with bonus attack', () => {
    const { g, events } = make(['I', 'I', 'O']);
    g.board[(R - 4) * COLS] = 1; // leftover block so this is not a perfect clear
    for (let y = R - 3; y <= R; y++) fillRow(g, y, [9]);
    g.rotate(1);
    for (let i = 0; i < 4; i++) g.move(1);
    g.hardDrop();
    let c = lastClear(events);
    expect(c.lines).toBe(4);
    expect(c.b2b).toBe('start');
    expect(c.attack).toBe(4);

    g.board[(R - 4) * COLS] = 1;
    for (let y = R - 3; y <= R; y++) fillRow(g, y, [9]);
    g.rotate(1);
    for (let i = 0; i < 4; i++) g.move(1);
    g.hardDrop();
    c = lastClear(events);
    expect(c.b2b).toBe('continue');
    expect(c.combo).toBe(1);
    expect(c.attack).toBe(6); // 4 + 1 b2b + 1 for a 1 combo
  });

  it('builds a combo across consecutive clears and breaks it', () => {
    const { g, events } = make(['I', 'I', 'O']);
    fillRow(g, R, [0, 1, 2, 3]);
    fillRow(g, R - 1, [0, 1, 2, 3]);
    for (let i = 0; i < 3; i++) g.move(-1);
    g.hardDrop();
    expect(g.combo).toBe(0);
    for (let i = 0; i < 3; i++) g.move(-1);
    g.hardDrop();
    expect(g.combo).toBe(1);
    expect(lastClear(events).combo).toBe(1);
    g.hardDrop(); // O piece, no clear
    expect(g.combo).toBe(-1);
    expect(events.some((e) => e.type === 'comboBreak')).toBe(true);
  });

  it('detects a perfect clear', () => {
    const { g, events } = make(['I', 'O']);
    fillRow(g, R, [0, 1, 2, 3]);
    for (let i = 0; i < 3; i++) g.move(-1);
    g.hardDrop();
    expect(lastClear(events).perfectClear).toBe(true);
    expect(lastClear(events).attack).toBe(10);
  });
});

describe('t-spin', () => {
  it('scores a T-spin single with the 3-corner rule', () => {
    const { g, events } = make(['T', 'O']);
    fillRow(g, R, [4]);
    g.board[(R - 2) * COLS + 3] = 1; // overhang corner
    g.cur = { type: 'T', rot: 3, x: 3, y: R - 2 };
    expect(g.rotate(-1)).toBe(true);
    expect(g.cur!.rot).toBe(2);
    g.hardDrop();
    const c = lastClear(events);
    expect(c.tspin).toBe('full');
    expect(c.lines).toBe(1);
    expect(c.attack).toBe(2);
    expect(c.score).toBe(800);
  });

  it('does not count a T that merely slid into place', () => {
    const { g, events } = make(['T', 'O']);
    fillRow(g, R, [4]);
    g.cur = { type: 'T', rot: 2, x: 3, y: R - 2 };
    g.hardDrop();
    expect(lastClear(events).tspin).toBe('none');
  });
});

describe('garbage', () => {
  it('rises after a lock with no clear, with one shared hole', () => {
    const { g, events } = make(['O', 'O']);
    g.receiveGarbage(3);
    g.hardDrop();
    expect(g.pendingGarbage).toBe(0);
    const gi = events.find((e) => e.type === 'garbageIn');
    expect(gi && gi.type === 'garbageIn' && gi.lines).toBe(3);
    for (let y = R - 2; y <= R; y++) {
      let filled = 0;
      for (let x = 0; x < COLS; x++) if (g.board[y * COLS + x] !== 0) filled++;
      expect(filled).toBeGreaterThanOrEqual(9);
    }
  });

  it('is cancelled by outgoing attack before anything is sent', () => {
    const { g, events } = make(['I', 'I', 'O']);
    g.receiveGarbage(4);
    g.board[(R - 4) * COLS] = 1;
    for (let y = R - 3; y <= R; y++) fillRow(g, y, [9]);
    g.rotate(1);
    for (let i = 0; i < 4; i++) g.move(1);
    g.hardDrop();
    expect(g.pendingGarbage).toBe(0);
    expect(g.attackSent).toBe(0);
    expect(events.some((e) => e.type === 'attack')).toBe(false);
  });
});

describe('game over', () => {
  it('ends when a new piece cannot spawn', () => {
    const { g } = make(['O', 'O']);
    for (let y = BUFFER - 4; y < ROWS; y++) fillRow(g, y, [0]);
    g.hardDrop();
    expect(g.gameOver).toBe(true);
  });
});

describe('attack table', () => {
  it('matches the Tetris Battle style values', () => {
    expect(attackFor(1, 'none', false, 0, false)).toBe(0);
    expect(attackFor(2, 'none', false, 0, false)).toBe(1);
    expect(attackFor(3, 'none', false, 0, false)).toBe(2);
    expect(attackFor(4, 'none', false, 0, false)).toBe(4);
    expect(attackFor(2, 'full', false, 0, false)).toBe(4);
    expect(attackFor(3, 'full', true, 0, false)).toBe(7);
  });

  it('adds combo lines from the first combo', () => {
    // A double sends 1 on its own; the rest is the combo bonus, which tops out at 5.
    const doubles = [0, 1, 2, 3, 10, 20].map((combo) => attackFor(2, 'none', false, combo, false));
    expect(doubles).toEqual([1, 2, 2, 3, 6, 6]);
  });
});

describe('KO revive (1v1)', () => {
  it('removes garbage rows, keeps a low stack and continues', () => {
    const { g } = make(['O', 'O', 'T']);
    fillRow(g, R, [0]);
    for (let x = 0; x < COLS - 1; x++) g.board[(R - 1) * COLS + x] = 8;
    g.gameOver = true;
    g.pendingGarbage = 5;
    g.revive();
    expect(g.gameOver).toBe(false);
    expect(g.pendingGarbage).toBe(0);
    expect(g.board.includes(8)).toBe(false);
    expect(g.board[R * COLS + 1]).toBe(1);
    expect(g.cur).not.toBeNull();
  });

  it('keeps the shape of a tall stack, only lowered by the removed garbage', () => {
    const { g } = make(['O', 'O', 'T']);
    // Own blocks from deep in the buffer down to two garbage rows at the bottom.
    for (let y = BUFFER + 4; y <= R - 2; y++) fillRow(g, y, [y % COLS]);
    for (let y = R - 1; y <= R; y++) for (let x = 1; x < COLS; x++) g.board[y * COLS + x] = 8;
    const own = Array.from(g.board.slice(0, (R - 1) * COLS));
    g.gameOver = true;
    expect(g.revive()).toBe(true);
    expect(Array.from(g.board.slice(2 * COLS))).toEqual(own);
    expect(g.gameOver).toBe(false);
  });

  it('cannot revive a board without garbage and leaves it untouched', () => {
    const { g } = make(['O', 'O']);
    for (let y = BUFFER - 4; y < ROWS; y++) fillRow(g, y, [0]);
    g.hardDrop();
    expect(g.gameOver).toBe(true);
    const before = Array.from(g.board);
    expect(g.revive()).toBe(false);
    expect(g.gameOver).toBe(true);
    expect(Array.from(g.board)).toEqual(before);
  });

  it('keeps gravity fixed when requested', () => {
    const g = new Game({ seed: 3, fixedLevel: true, pieces: ['I', 'O'] });
    g.lines = 9;
    fillRow(g, R, [0, 1, 2, 3]);
    for (let i = 0; i < 3; i++) g.move(-1);
    g.hardDrop();
    expect(g.lines).toBe(10);
    expect(g.level).toBe(1);
  });
});
