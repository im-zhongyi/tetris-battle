import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Lobby } from '../server/lobby';
import { COLS, ROWS, type PieceType } from '../src/engine/constants';
import type { ServerMessage } from '../src/engine/protocol';
import { PlayerSim, TICK_MS, type InputCode, type LogEntry } from '../src/engine/sim';

function client(lobby: Lobby) {
  const inbox: ServerMessage[] = [];
  const conn = lobby.connect((m) => inbox.push(m));
  const last = <T extends ServerMessage['t']>(t: T) =>
    [...inbox].reverse().find((m) => m.t === t) as Extract<ServerMessage, { t: T }> | undefined;
  return { conn, inbox, last };
}
type Client = ReturnType<typeof client>;

/** Two players in a running match, with access to the server's copies of their games. */
function match(pieces?: PieceType[]) {
  const sims: PlayerSim[] = [];
  const lobby = new Lobby({
    createSim: (seed) => {
      const sim = new PlayerSim(seed, pieces);
      sims.push(sim);
      return sim;
    },
  });
  const a = client(lobby);
  const b = client(lobby);
  a.conn.receive({ t: 'join', room: '', name: 'P' });
  b.conn.receive({ t: 'join', room: '', name: 'P' });
  a.conn.receive({ t: 'ready' });
  b.conn.receive({ t: 'ready' });
  const started = Date.now();
  /** The tick the match clock is on. */
  const clock = () => Math.max(0, Math.floor((Date.now() - started - 3000) / TICK_MS));
  const report = (c: Client, actions: LogEntry[] = []) =>
    c.conn.receive({ t: 'input', upTo: clock(), actions });
  /** Let time pass with the given players reporting as a browser would. */
  const play = (ms: number, ...players: Client[]) => {
    for (let left = ms; left > 0; left -= 500) {
      vi.advanceTimersByTime(Math.min(500, left));
      players.forEach((p) => report(p));
    }
  };
  /** Press keys on the next tick the server has not replayed for this player. */
  const press = (c: Client, sim: PlayerSim, ...codes: InputCode[]) => {
    const tick = sim.tick;
    c.conn.receive({ t: 'input', upTo: tick + 1, actions: codes.map((code) => [tick, code]) });
  };
  return { a, b, sims, play, press, report };
}

/** Line up a tetris on the server's copy, for an I piece to finish. */
function setUpTetris(sim: PlayerSim) {
  const { board } = sim.game;
  for (let y = ROWS - 4; y < ROWS; y++) for (let x = 0; x < 9; x++) board[y * COLS + x] = 1;
  board[(ROWS - 5) * COLS] = 1; // leftover block, so this is not a perfect clear
}
const TETRIS: InputCode[] = ['CW', 'R', 'R', 'R', 'R', 'HD'];

/** Stack to the top, so the next hard drop knocks the player out. */
function stackToTop(sim: PlayerSim, cell: number) {
  for (let y = 16; y < ROWS; y++) for (let x = 1; x < COLS; x++) sim.game.board[y * COLS + x] = cell;
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('lobby', () => {
  it('starts only after both players press Start, each with their own seed', () => {
    const lobby = new Lobby();
    const a = client(lobby);
    const b = client(lobby);
    a.conn.receive({ t: 'join', room: 'abc', name: 'P' });
    a.conn.receive({ t: 'ready' });
    b.conn.receive({ t: 'join', room: 'ABC', name: 'P' });
    expect(b.last('lobby')).toMatchObject({ players: 2, opponentReady: true, youReady: false });
    expect(a.last('start')).toBeUndefined();
    b.conn.receive({ t: 'ready' });
    expect(a.last('start')).toMatchObject({ countdownMs: 3000, durationMs: 120_000 });
    expect(a.last('start')!.seed).not.toBe(b.last('start')!.seed);
    // Each sees the other's upcoming pieces before GO.
    expect(a.last('opponent')!.next).toHaveLength(5);
  });

  it('tells each player the other name, cleaned and shortened', () => {
    const lobby = new Lobby();
    const a = client(lobby);
    const b = client(lobby);
    a.conn.receive({ t: 'join', room: 'N', name: '  Alex\nTan  ' });
    expect(a.last('lobby')!.opponentName).toBe('');
    b.conn.receive({ t: 'join', room: 'N', name: 'x'.repeat(40) });
    expect(a.last('lobby')!.opponentName).toBe('x'.repeat(16));
    expect(b.last('lobby')!.opponentName).toBe('Alex Tan');
  });

  it('does not let anyone into a room without a name', () => {
    const lobby = new Lobby();
    const a = client(lobby);
    for (const name of [undefined, 42, '', '   ', '\u200B\u200B', '\u202E']) {
      a.conn.receive({ t: 'join', room: 'N', name });
      expect(a.last('error')!.message).toContain('name');
      a.inbox.length = 0;
    }
    a.conn.receive({ t: 'join', room: 'N', name: '\u5C0F\u660E' });
    expect(a.last('joined')).toBeDefined();
    expect(a.last('error')).toBeUndefined();
  });

  it('rejects a third player in a room', () => {
    const lobby = new Lobby();
    const [a, b, c] = [client(lobby), client(lobby), client(lobby)];
    for (const p of [a, b, c]) p.conn.receive({ t: 'join', room: 'FULL', name: 'P' });
    expect(c.last('error')!.message).toContain('full');
  });

  it('awards the win if the opponent disconnects, and allows a new match', () => {
    const lobby = new Lobby();
    const a = client(lobby);
    const b = client(lobby);
    a.conn.receive({ t: 'join', room: '', name: 'P' });
    b.conn.receive({ t: 'join', room: '', name: 'P' });
    a.conn.receive({ t: 'ready' });
    b.conn.receive({ t: 'ready' });
    b.conn.close();
    expect(a.last('end')).toMatchObject({ result: 'win', reason: 'opponentLeft' });
    expect(a.last('lobby')).toMatchObject({ players: 1, youReady: false });
    const c = client(lobby);
    c.conn.receive({ t: 'join', room: '', name: 'P' });
    expect(a.last('lobby')!.players).toBe(2);
  });

  it('forgets a Start press when that opponent leaves', () => {
    const lobby = new Lobby();
    const [a, b, c] = [client(lobby), client(lobby), client(lobby)];
    a.conn.receive({ t: 'join', room: 'R', name: 'P' });
    b.conn.receive({ t: 'join', room: 'R', name: 'P' });
    a.conn.receive({ t: 'ready' });
    b.conn.close();
    expect(a.last('lobby')).toMatchObject({ players: 1, youReady: false });
    c.conn.receive({ t: 'join', room: 'R', name: 'P' });
    c.conn.receive({ t: 'ready' });
    expect(a.last('start')).toBeUndefined();
  });
});

describe('the server referees from inputs', () => {
  it('works out garbage and the opponent board itself', () => {
    const { a, b, sims, play, press } = match(['I', 'O']);
    play(3500, a, b);
    setUpTetris(sims[0]);
    press(a, sims[0], ...TETRIS);
    expect(b.last('garbage')).toEqual({ t: 'garbage', id: 1, lines: 4 });
    expect(a.last('garbage')).toBeUndefined();
    expect(b.last('score')).toMatchObject({ opponentSent: 4, sent: 0 });
    expect(b.last('opponent')!.board).toBe(sims[0].boardState().board);
  });

  it('counts lines spent cancelling incoming garbage as sent', () => {
    const { a, b, sims, play, press } = match(['I', 'I', 'I']);
    play(3500, a, b);
    const bottomRow = (sim: PlayerSim) => {
      for (let x = 4; x < COLS; x++) sim.game.board[(ROWS - 1) * COLS + x] = 1;
    };
    // A perfect clear sends a 10 lines.
    bottomRow(sims[0]);
    press(a, sims[0], 'L', 'L', 'L', 'HD');
    const tick = sims[1].tick;
    b.conn.receive({ t: 'input', upTo: tick + 1, actions: [[tick, 'GARBAGE', 1]] });
    expect(sims[1].game.pendingGarbage).toBe(10);

    // b then attacks with 15: a single (0), then a perfect-clear tetris on a 1 combo.
    bottomRow(sims[1]);
    sims[1].game.board[(ROWS - 2) * COLS + 9] = 1; // leftover block: not a perfect clear yet
    press(b, sims[1], 'L', 'L', 'L', 'HD');
    sims[1].game.board.fill(0);
    for (let y = ROWS - 4; y < ROWS; y++) for (let x = 0; x < 9; x++) sims[1].game.board[y * COLS + x] = 1;
    press(b, sims[1], ...TETRIS);

    expect(sims[1].game.pendingGarbage).toBe(0);
    expect(a.last('garbage')!.lines).toBe(5); // only what was left over arrives
    expect(b.last('score')).toMatchObject({ sent: 15, opponentSent: 10 });
    expect(a.last('score')).toMatchObject({ sent: 10, opponentSent: 15 });
  });

  it('ignores anything a browser merely claims', () => {
    const { a, b, play } = match();
    play(3500, a, b);
    a.conn.receive({ t: 'attack', lines: 40 });
    a.conn.receive({ t: 'ko', final: true });
    a.conn.receive({ t: 'state', board: '8'.repeat(200), pending: 0, ko: false });
    a.conn.receive({ t: 'input', upTo: 5, actions: [[0, 'GARBAGE', 99], [0, 'WIN'], 'x', null] });
    a.conn.receive({ t: 'input', upTo: 'all', actions: 'none' });
    for (const p of [a, b]) {
      expect(p.last('garbage')).toBeUndefined();
      expect(p.last('score')).toBeUndefined();
      expect(p.last('end')).toBeUndefined();
    }
    expect(b.last('opponent')!.board).not.toContain('8');
  });

  it('gives garbage to a player who takes it once, however often they say so', () => {
    const { a, b, sims, play, press } = match(['I', 'O']);
    play(3500, a, b);
    setUpTetris(sims[0]);
    press(a, sims[0], ...TETRIS);
    const tick = sims[1].tick;
    b.conn.receive({ t: 'input', upTo: tick + 1, actions: [[tick, 'GARBAGE', 1], [tick, 'GARBAGE', 1]] });
    expect(sims[1].game.pendingGarbage).toBe(4);
  });

  it('gives garbage to a player who never takes it', () => {
    const { a, b, sims, play, press } = match(['I', 'O']);
    play(3500, a, b);
    setUpTetris(sims[0]);
    press(a, sims[0], ...TETRIS);
    play(2000, a, b);
    expect(sims[1].game.pendingGarbage).toBe(0);
    play(2000, a, b);
    const onBoard = sims[1].game.board.includes(8);
    expect(sims[1].game.pendingGarbage === 4 || onBoard).toBe(true);
  });

  it('fails a player who claims to be ahead of the match clock', () => {
    const { a, b, play } = match();
    play(3500, a, b);
    a.conn.receive({ t: 'input', upTo: 5000, actions: [] });
    expect(a.last('end')).toMatchObject({ result: 'lose', reason: 'outOfSync' });
    expect(b.last('end')).toMatchObject({ result: 'win', reason: 'outOfSync' });
  });

  it('fails a player whose game stops or is slowed down', () => {
    const { a, b, play } = match();
    play(7000, b);
    expect(a.last('end')).toBeUndefined();
    play(2000, b);
    expect(a.last('end')).toMatchObject({ result: 'lose', reason: 'outOfSync' });
    expect(b.last('end')).toMatchObject({ result: 'win' });
  });

  it('scores a K.O. and lets the knocked-out player continue', () => {
    const { a, b, sims, play, press } = match();
    play(3500, a, b);
    stackToTop(sims[1], 8);
    press(b, sims[1], 'HD');
    expect(a.last('score')).toMatchObject({ ko: 1, opponentKo: 0 });
    play(3000, a, b);
    expect(sims[1].game.gameOver).toBe(false);
    expect(a.last('end')).toBeUndefined();
  });

  it('ends the round at once when a player tops out with no garbage', () => {
    const { a, b, sims, play, press } = match();
    play(3500, a, b);
    // b is ahead on K.O.s, but still loses by topping out.
    stackToTop(sims[0], 8);
    press(a, sims[0], 'HD');
    stackToTop(sims[1], 2);
    press(b, sims[1], 'HD');
    expect(b.last('end')).toMatchObject({ result: 'lose', reason: 'topOut', ko: 1, opponentKo: 1 });
    expect(a.last('end')).toMatchObject({ result: 'win', reason: 'topOut' });
    expect(a.last('lobby')).toMatchObject({ players: 2, youReady: false });
  });

  it('ends after 2 minutes; more KOs beats more lines sent', () => {
    const { a, b, sims, play, press } = match(['I', 'O']);
    play(3500, a, b);
    setUpTetris(sims[0]);
    press(a, sims[0], ...TETRIS);
    sims[0].game.board.fill(0);
    stackToTop(sims[0], 8);
    press(a, sims[0], 'HD'); // a is knocked out, so b scores
    sims[0].game.board.fill(0);
    play(3000, a, b);
    for (const sim of sims) sim.step = function () { this.tick++; }; // freeze both boards
    play(118_000, a, b);
    expect(a.last('end')).toMatchObject({ result: 'lose', reason: 'time', sent: 4, opponentKo: 1 });
    expect(b.last('end')).toMatchObject({ result: 'win', ko: 1 });
  });

  it('breaks a KO tie on lines sent, otherwise draws', () => {
    const first = match(['I', 'O']);
    first.play(3500, first.a, first.b);
    setUpTetris(first.sims[1]);
    first.press(first.b, first.sims[1], ...TETRIS);
    for (const sim of first.sims) sim.step = function () { this.tick++; };
    first.play(122_000, first.a, first.b);
    expect(first.b.last('end')).toMatchObject({ result: 'win', reason: 'time' });
    expect(first.a.last('end')!.result).toBe('lose');

    const second = match();
    for (const sim of second.sims) sim.step = function () { this.tick++; };
    second.play(125_000, second.a, second.b);
    expect(second.a.last('end')).toMatchObject({ result: 'draw', reason: 'time' });
  });
});

describe('chat', () => {
  it('delivers chat to both players in the room, as one clean line', () => {
    const lobby = new Lobby();
    const a = client(lobby);
    const b = client(lobby);
    a.conn.receive({ t: 'join', room: 'CHAT', name: 'P' });
    a.conn.receive({ t: 'chat', text: 'anyone?' });
    expect(a.last('chat')).toBeUndefined(); // nobody to hear it
    b.conn.receive({ t: 'join', room: 'CHAT', name: 'P' });
    a.conn.receive({ t: 'chat', text: '  hi\n‮there\u0007 ' });
    expect(a.last('chat')).toEqual({ t: 'chat', from: 'you', text: 'hi there' });
    expect(b.last('chat')).toEqual({ t: 'chat', from: 'opponent', text: 'hi there' });
  });

  it('drops empty or non-text chat and limits message length', () => {
    const { a, b } = match();
    a.conn.receive({ t: 'chat', text: ' \n ' });
    a.conn.receive({ t: 'chat', text: 42 });
    a.conn.receive({ t: 'chat' });
    expect(b.last('chat')).toBeUndefined();
    a.conn.receive({ t: 'chat', text: '😀'.repeat(500) });
    expect(Array.from(b.last('chat')!.text)).toHaveLength(120);
  });

  it('rate limits chat, then allows it again', () => {
    const { a, b } = match();
    for (let i = 1; i <= 7; i++) a.conn.receive({ t: 'chat', text: `msg ${i}` });
    expect(b.inbox.filter((m) => m.t === 'chat')).toHaveLength(5);
    expect(a.last('chat')!.from).toBe('system');
    vi.advanceTimersByTime(5000);
    a.conn.receive({ t: 'chat', text: 'later' });
    expect(b.last('chat')!.text).toBe('later');
  });
});
