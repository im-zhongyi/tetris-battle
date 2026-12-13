/**
 * Whole matches between two browser-side clients and the server, with network delay.
 * An honest player's game and the server's copy of it must never disagree.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Lobby } from '../server/lobby';
import { VersusMatch } from '../src/client/versus';
import { COLS, ROWS } from '../src/engine/constants';
import type { Game } from '../src/engine/game';
import type { ClientMessage, ServerMessage } from '../src/engine/protocol';
import { mulberry32 } from '../src/engine/rng';
import { PlayerSim } from '../src/engine/sim';

/** How good a resting place is: clear rows, avoid holes, stay low. */
function rate(board: Uint8Array): number {
  const rows: Uint8Array[] = [];
  let cleared = 0;
  for (let y = 0; y < ROWS; y++) {
    const row = board.subarray(y * COLS, (y + 1) * COLS);
    if (row.every((v) => v !== 0)) cleared++;
    else rows.push(row);
  }
  let holes = 0;
  let height = 0;
  let bumps = 0;
  let previous = -1;
  for (let x = 0; x < COLS; x++) {
    const top = rows.findIndex((row) => row[x] !== 0);
    const tall = top < 0 ? 0 : rows.length - top;
    if (top >= 0) holes += rows.slice(top).filter((row) => row[x] === 0).length;
    if (previous >= 0) bumps += Math.abs(tall - previous);
    previous = tall;
    height += tall;
  }
  return cleared * 7.6 - holes * 3.6 - height * 5.1 * 0.1 - bumps * 1.8 * 0.1;
}

function bestPlacement(g: Game) {
  let best = { turns: 0, x: g.cur!.x, value: -Infinity };
  for (let turns = 0; turns < 4; turns++) {
    for (let x = -2; x < COLS; x++) {
      const piece = { ...g.cur!, rot: turns, x };
      if (!g.canPlace(piece)) continue;
      while (g.canPlace({ ...piece, y: piece.y + 1 })) piece.y++;
      const board = g.board.slice();
      for (const [cx, cy] of g.cellsOf(piece)) board[cy * COLS + cx] = 1;
      const value = rate(board);
      if (value > best.value) best = { turns, x, value };
    }
  }
  return best;
}

/** A player pressing keys: mostly sensible, sometimes careless, using every kind of input. */
function bot(seed: number, carelessness: number) {
  const random = mulberry32(seed);
  let wait = 0;
  let piece = -1;
  let turns = 0;
  let target = 0;
  return {
    flush: () => {},
    update: (_dt: number, sim: PlayerSim) => {
      const g = sim.game;
      sim.softDrop = false;
      if (wait-- > 0 || !g.cur) return;
      wait = 2 + Math.floor(random() * 5);
      if (piece !== g.pieces) {
        piece = g.pieces;
        if (random() < 0.08) sim.hold();
        const best = bestPlacement(g);
        const careless = random() < carelessness;
        turns = careless ? Math.floor(random() * 4) : best.turns;
        target = careless ? Math.floor(random() * 8) : best.x;
      }
      if (turns > 0) {
        turns--;
        sim.rotate(1);
      } else if (g.cur.x !== target && sim.move(g.cur.x < target ? 1 : -1, true)) {
        // one column per press
      } else if (random() < 0.8) {
        sim.hardDrop();
      } else {
        sim.softDrop = true; // let it sink and lock on its own
        wait = 20;
      }
    },
  };
}

const rng = () => mulberry32(99);
beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Math, 'random').mockImplementation(rng());
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe.each([
  { name: 'on a fast network', delayMs: 20, carelessness: [0.02, 0.08] },
  { name: 'on a slow network', delayMs: 400, carelessness: [0.02, 0.02] },
])('a match $name', ({ delayMs, carelessness }) => {
  it('keeps each player and the server in step to the end', () => {
    const copies: PlayerSim[] = [];
    const lobby = new Lobby({
      createSim: (seed) => {
        const sim = new PlayerSim(seed);
        copies.push(sim);
        return sim;
      },
    });

    let now = 0;
    const queue: { at: number; run: () => void }[] = [];
    const later = (run: () => void) => queue.push({ at: now + delayMs, run });
    let checks = 0;
    const mismatches: string[] = [];

    const players = [0, 1].map((i) => {
      const seen = new Map<number, string>();
      let match: VersusMatch | null = null;
      const conn = lobby.connect((raw) => {
        const m = JSON.parse(JSON.stringify(raw)) as ServerMessage;
        later(() => {
          if (m.t !== 'start') return match?.onMessage(m);
          const noop = () => {};
          match = new VersusMatch(m, {
            sound: { play: noop },
            music: { start: noop, stop: noop, fade: 1 },
            fx: { onEvent: noop, sendLines: noop, popups: [] },
            input: bot(i + 1, carelessness[i]),
            send: (out: ClientMessage) => {
              const copy = JSON.parse(JSON.stringify(out)) as ClientMessage;
              later(() => {
                conn.receive(copy);
                const server = copies[i];
                const expected = seen.get(server.tick);
                if (expected === undefined) return;
                checks++;
                const actual = JSON.stringify(server.boardState());
                if (actual !== expected) mismatches.push(`player ${i} at tick ${server.tick}`);
              });
            },
            softDropRate: 10 + i * 20,
          } as unknown as ConstructorParameters<typeof VersusMatch>[1], Date.now());
          const { sim } = match;
          const step = sim.step.bind(sim);
          sim.step = () => {
            step();
            seen.set(sim.tick, JSON.stringify(sim.boardState()));
          };
        });
      });
      return { conn, match: () => match! };
    });

    for (const p of players) p.conn.receive({ t: 'join', room: 'SYNC', name: 'P' });
    for (const p of players) p.conn.receive({ t: 'ready' });

    for (; now < 130_000; now += 10) {
      vi.advanceTimersByTime(10);
      while (queue.length && queue[0].at <= now) queue.shift()!.run();
      players.forEach((p, i) => {
        // One browser stops for two seconds, as a busy or hidden tab might, then catches up.
        if (i === 0 && now > 40_000 && now < 42_000) return;
        p.match()?.tick(Date.now());
      });
    }

    expect(mismatches.slice(0, 5)).toEqual([]);
    expect(checks).toBeGreaterThan(300);
    const [a, b] = players.map((p) => p.match());
    expect(a.result).not.toBeNull();
    expect(a.result!.reason).not.toBe('outOfSync');
    expect(a.result!.reason).toBe(b.result!.reason);
    // The match really exercised the rules, and both ends agree on what was sent.
    expect(copies[0].game.lines).toBeGreaterThan(30);
    expect(a.result!.ko + a.result!.opponentKo).toBeGreaterThan(0);
    expect(a.result!.sent).toBeGreaterThan(0);
    expect(a.result!.sent).toBe(b.result!.opponentSent);
  });
});
