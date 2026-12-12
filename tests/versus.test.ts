import { describe, expect, it } from 'vitest';
import type { Controls } from '../src/client/input';
import { VersusMatch } from '../src/client/versus';
import type { ClientMessage, ServerMessage } from '../src/engine/protocol';

/** A match with recording fakes and a hand-driven clock. */
function setup() {
  const sounds: { name: string; at: number }[] = [];
  const sent: ClientMessage[] = [];
  /** `incoming` flag of every send-line effect started. */
  const sends: boolean[] = [];
  let now = 0;
  const noop = () => {};
  /** Key presses to apply on the next tick. */
  const presses: ((c: Controls) => void)[] = [];
  const update = (_dt: number, c: Controls) => presses.splice(0).forEach((press) => press(c));
  const deps = {
    sound: { play: (name: string) => sounds.push({ name, at: now }) },
    music: { start: noop, stop: noop, fade: 1 },
    fx: { onEvent: noop, popups: [], sendLines: (incoming: boolean) => sends.push(incoming) },
    input: { flush: noop, update },
    send: (m: ClientMessage) => sent.push(m),
    softDropRate: 10,
  } as unknown as ConstructorParameters<typeof VersusMatch>[1];
  const match = new VersusMatch({ t: 'start', seed: 5, countdownMs: 3000, durationMs: 120_000 }, deps, 0);
  const runTo = (ms: number) => {
    for (; now <= ms; now += 20) {
      // Keep the unattended board from topping out during long runs.
      if (match.koRemaining === 0 && !match.game.gameOver) match.game.board.fill(0);
      match.tick(now);
    }
  };
  const named = (n: string) => sounds.filter((s) => s.name === n).map((s) => s.at);
  /** Every input reported to the server so far. */
  const reported = () => sent.flatMap((m) => (m.t === 'input' ? m.actions.map((a) => a[1]) : []));
  return { match, sounds, sends, presses, reported, runTo, named };
}

const end = (result: 'win' | 'lose' | 'draw'): ServerMessage => ({
  t: 'end', result, reason: 'time', ko: 0, opponentKo: 0, sent: 0, opponentSent: 0,
});

describe('1v1 round (client)', () => {
  it('counts down 3 seconds before GO', () => {
    const { match, runTo, named } = setup();
    runTo(2990);
    expect(match.stage).toBe('countdown');
    expect(named('countdown')).toEqual([0, 1000, 2000]);
    runTo(3100);
    expect(match.stage).toBe('playing');
    expect(named('go')).toEqual([3000]);
  });

  it('plays the hurry-up warning once at 1:30 and stops at 2:00', () => {
    const { match, runTo, named } = setup();
    runTo(124_000);
    // Times are from "start", so subtract the 3 s countdown.
    expect(named('hurryup').map((t) => t - 3000)).toEqual([90_000]);
    // The countdown sound is only for the 3-2-1 before GO.
    expect(named('countdown')).toHaveLength(3);
    expect(match.stage).toBe('timeup');
  });

  it('plays died on a K.O. and continues, reporting only its inputs', () => {
    const { match, presses, reported, runTo, named } = setup();
    runTo(4000);
    for (let y = 16; y < 40; y++) for (let x = 1; x < 10; x++) match.game.board[y * 10 + x] = 8;
    presses.push((c) => c.hardDrop());
    match.tick(4100); // not runTo, which would wipe the board
    expect(named('died')).toHaveLength(1);
    expect(named('gameover')).toHaveLength(0);
    expect(match.koRemaining).toBeGreaterThan(0);
    runTo(6500);
    expect(reported()).toEqual(['HD']);
    expect(match.game.gameOver).toBe(false);
    expect(match.stage).toBe('playing');
  });

  it('stops when knocked out with no garbage, keeping the board', () => {
    const { match, presses, reported, runTo, named } = setup();
    runTo(4000);
    for (let y = 16; y < 40; y++) for (let x = 1; x < 10; x++) match.game.board[y * 10 + x] = 2;
    presses.push((c) => c.hardDrop());
    match.tick(4100); // not runTo, which would wipe the board
    expect(match.stage).toBe('toppedOut');
    expect(reported()).toEqual(['HD']);
    expect(match.game.board.includes(2)).toBe(true);
    match.onMessage({ ...end('lose'), reason: 'topOut' } as ServerMessage);
    expect(named('died')).toHaveLength(1);
    expect(named('gameover')).toHaveLength(1);
  });

  it('takes incoming garbage on the next tick and tells the server', () => {
    const { match, sends, reported, runTo } = setup();
    runTo(4000);
    match.onMessage({ t: 'garbage', id: 7, lines: 4 });
    runTo(4100);
    expect(match.game.pendingGarbage).toBe(4);
    expect(sends).toEqual([true]);
    expect(reported()).toEqual(['GARBAGE']);
  });

  it('shows the send effect when lines go out', () => {
    const { match, sends, runTo } = setup();
    runTo(4000);
    match.game.onEvent({ type: 'attack', lines: 2 });
    expect(sends).toEqual([false]);
  });

  it.each([
    ['win', 'excellent'],
    ['lose', 'gameover'],
    ['draw', 'matchend'],
  ] as const)('on %s plays %s', (result, expected) => {
    const { match, runTo, sounds } = setup();
    runTo(4000);
    match.onMessage(end(result));
    expect(sounds.at(-1)!.name).toBe(expected);
    expect(match.stage).toBe('ended');
  });
});
