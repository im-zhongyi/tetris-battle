import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Lobby } from '../server/lobby';
import type { ServerMessage } from '../src/engine/protocol';

function client(lobby: Lobby) {
  const inbox: ServerMessage[] = [];
  const conn = lobby.connect((m) => inbox.push(m));
  const last = <T extends ServerMessage['t']>(t: T) =>
    [...inbox].reverse().find((m) => m.t === t) as Extract<ServerMessage, { t: T }> | undefined;
  return { conn, inbox, last };
}

function match() {
  const lobby = new Lobby();
  const a = client(lobby);
  const b = client(lobby);
  a.conn.receive({ t: 'join', room: '' });
  b.conn.receive({ t: 'join', room: '' });
  a.conn.receive({ t: 'ready' });
  b.conn.receive({ t: 'ready' });
  return { lobby, a, b };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('lobby', () => {
  it('starts only after both players press Start, each with their own seed', () => {
    const lobby = new Lobby();
    const a = client(lobby);
    const b = client(lobby);
    a.conn.receive({ t: 'join', room: 'abc' });
    a.conn.receive({ t: 'ready' });
    b.conn.receive({ t: 'join', room: 'ABC' });
    expect(b.last('lobby')).toMatchObject({ players: 2, opponentReady: true, youReady: false });
    expect(a.last('start')).toBeUndefined();
    b.conn.receive({ t: 'ready' });
    expect(a.last('start')).toMatchObject({ countdownMs: 3000, durationMs: 120_000 });
    expect(a.last('start')!.seed).not.toBe(b.last('start')!.seed);
  });

  it('rejects a third player in a room', () => {
    const lobby = new Lobby();
    const [a, b, c] = [client(lobby), client(lobby), client(lobby)];
    for (const p of [a, b, c]) p.conn.receive({ t: 'join', room: 'FULL' });
    expect(c.last('error')!.message).toContain('full');
  });

  it('relays garbage to the opponent only, after the countdown', () => {
    const { a, b } = match();
    a.conn.receive({ t: 'attack', lines: 4 });
    expect(b.last('garbage')).toBeUndefined();
    vi.advanceTimersByTime(3000);
    a.conn.receive({ t: 'attack', lines: 4 });
    expect(b.last('garbage')).toEqual({ t: 'garbage', lines: 4 });
    expect(a.last('garbage')).toBeUndefined();
    expect(b.last('score')).toMatchObject({ opponentSent: 4, sent: 0 });
  });

  it('ends after 2 minutes; more KOs beats more lines sent', () => {
    const { a, b } = match();
    vi.advanceTimersByTime(3000);
    a.conn.receive({ t: 'attack', lines: 10 });
    a.conn.receive({ t: 'ko', final: false }); // a was knocked out, so b scores
    vi.advanceTimersByTime(119_000);
    expect(a.last('end')).toBeUndefined();
    vi.advanceTimersByTime(2000);
    expect(a.last('end')).toMatchObject({ result: 'lose', reason: 'time', sent: 10, opponentKo: 1 });
    expect(b.last('end')).toMatchObject({ result: 'win', ko: 1 });
  });

  it('breaks a KO tie on lines sent, otherwise draws', () => {
    const first = match();
    vi.advanceTimersByTime(3000);
    first.b.conn.receive({ t: 'attack', lines: 2 });
    vi.advanceTimersByTime(121_000);
    expect(first.b.last('end')!.result).toBe('win');
    expect(first.a.last('end')!.result).toBe('lose');

    const second = match();
    vi.advanceTimersByTime(125_000);
    expect(second.a.last('end')!.result).toBe('draw');
  });

  it('awards the win if the opponent disconnects, and allows a new match', () => {
    const { lobby, a, b } = match();
    b.conn.close();
    expect(a.last('end')).toMatchObject({ result: 'win', reason: 'opponentLeft' });
    expect(a.last('lobby')).toMatchObject({ players: 1, youReady: false });
    const c = client(lobby);
    c.conn.receive({ t: 'join', room: '' });
    expect(a.last('lobby')!.players).toBe(2);
  });

  it('ignores malformed board snapshots', () => {
    const { a, b } = match();
    const state = { t: 'state', pending: 1, ko: false, hold: 'T', canHold: false, next: 'IOSZJ' } as const;
    a.conn.receive({ ...state, board: 'x'.repeat(200) });
    a.conn.receive({ ...state, board: '0'.repeat(200), next: 'IOSZJLL' });
    a.conn.receive({ ...state, board: '0'.repeat(200), hold: 'Q' });
    expect(b.last('opponent')).toBeUndefined();
    a.conn.receive({ ...state, board: '0'.repeat(200) });
    expect(b.last('opponent')).toMatchObject({ pending: 1, hold: 'T', canHold: false, next: 'IOSZJ' });
  });

  it('forgets a Start press when that opponent leaves', () => {
    const lobby = new Lobby();
    const [a, b, c] = [client(lobby), client(lobby), client(lobby)];
    a.conn.receive({ t: 'join', room: 'R' });
    b.conn.receive({ t: 'join', room: 'R' });
    a.conn.receive({ t: 'ready' });
    b.conn.close();
    expect(a.last('lobby')).toMatchObject({ players: 1, youReady: false });
    c.conn.receive({ t: 'join', room: 'R' });
    c.conn.receive({ t: 'ready' });
    expect(a.last('start')).toBeUndefined();
  });

  it('delivers chat to both players in the room, as one clean line', () => {
    const lobby = new Lobby();
    const a = client(lobby);
    const b = client(lobby);
    a.conn.receive({ t: 'join', room: 'CHAT' });
    a.conn.receive({ t: 'chat', text: 'anyone?' });
    expect(a.last('chat')).toBeUndefined(); // nobody to hear it
    b.conn.receive({ t: 'join', room: 'CHAT' });
    a.conn.receive({ t: 'chat', text: '  hi\n\u202Ethere\u0007 ' });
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

  it('ends the round at once when a player tops out with no garbage', () => {
    const { a, b } = match();
    vi.advanceTimersByTime(3000);
    // b is ahead on K.O.s, but still loses by topping out.
    a.conn.receive({ t: 'ko', final: false });
    b.conn.receive({ t: 'ko', final: true });
    expect(b.last('end')).toMatchObject({ result: 'lose', reason: 'topOut', ko: 1, opponentKo: 1 });
    expect(a.last('end')).toMatchObject({ result: 'win', reason: 'topOut' });
    expect(a.last('lobby')).toMatchObject({ players: 2, youReady: false });
  });
});
