import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Input } from '../src/client/input';
import type { Game } from '../src/engine/game';

beforeEach(() => vi.stubGlobal('HTMLInputElement', class {}));
afterEach(() => vi.unstubAllGlobals());

/** An Input driven by hand, recording when (ms) each move happens while Right is held. */
function holdRight(dasMs: number, arrMs: number, forMs: number): number[] {
  const listeners: Record<string, (e: unknown) => void> = {};
  const input = new Input({
    addEventListener: (type: string, fn: (e: unknown) => void) => { listeners[type] = fn; },
  } as unknown as Window);
  input.dasMs = dasMs;
  input.arrMs = arrMs;
  const moves: number[] = [];
  let now = 0;
  const game = { move: () => { moves.push(now); return true; } } as unknown as Game;
  listeners.keydown({ code: 'ArrowRight', repeat: false, target: {}, preventDefault: () => {} });
  for (; now <= forMs; now += 10) input.update(now === 0 ? 0 : 10, game);
  return moves;
}

describe('held left/right key', () => {
  it('moves once, waits for the delay, then repeats at the chosen speed', () => {
    expect(holdRight(100, 50, 200)).toEqual([0, 100, 150, 200]);
  });

  it('repeats more often at a higher speed', () => {
    expect(holdRight(100, 20, 200)).toEqual([0, 100, 120, 140, 160, 180, 200]);
  });

  it('keeps the delay separate from the speed', () => {
    expect(holdRight(60, 200, 300)).toEqual([0, 60, 260]);
  });
});
