/** Messages shared by the browser client and the match server (JSON over WebSocket). */
import type { LogEntry } from './sim.ts';

export const MATCH_COUNTDOWN_MS = 3000;
export const MATCH_DURATION_MS = 120_000;
/** The hurry-up warning plays once, 1:30 into the match (30 seconds left). */
export const WARNING_AT_MS = 90_000;
/** How long a knocked-out player waits before continuing. */
export const KO_PAUSE_MS = 1500;

export const CHAT_MAX_LENGTH = 120;
export const NAME_MAX_LENGTH = 16;

export const SNAPSHOT_LENGTH = 200; // 10 x 20 visible cells, one digit each
export const WS_PATH = '/ws';

export type Result = 'win' | 'lose' | 'draw';

/**
 * 'topOut': a player was knocked out with no garbage on their board.
 * 'outOfSync': a player's game stalled or ran ahead of the match clock.
 */
export type EndReason = 'time' | 'opponentLeft' | 'topOut' | 'outOfSync';

/** What a player's opponent needs to draw their side. */
export interface BoardState {
  board: string;
  pending: number;
  ko: boolean;
  /** Held piece letter, or '' if empty. */
  hold: string;
  canHold: boolean;
  /** Upcoming piece letters, soonest first. */
  next: string;
}

export const NEXT_COUNT = 5;

export type ClientMessage =
  /** Empty room = quick match with whoever is waiting. The name is shown to the opponent. */
  | { t: 'join'; room: string; name: string }
  /** The player pressed Start. */
  | { t: 'ready' }
  /** The sender has played up to (not including) tick `upTo`, with these inputs. */
  | { t: 'input'; upTo: number; actions: LogEntry[] }
  | { t: 'chat'; text: string }
  | { t: 'leave' };

export type ServerMessage =
  | { t: 'joined'; room: string }
  /** `opponentName` is '' when there is no opponent. */
  | { t: 'lobby'; players: number; youReady: boolean; opponentReady: boolean; opponentName: string }
  /** Each player gets their own seed, so their piece sequences differ. */
  | { t: 'start'; seed: number; countdownMs: number; durationMs: number }
  | ({ t: 'opponent' } & BoardState)
  /** The receiver reports `id` back in its inputs on the tick it takes the garbage. */
  | { t: 'garbage'; id: number; lines: number }
  /** ko = knockouts scored; sent = garbage lines sent. */
  | { t: 'score'; ko: number; opponentKo: number; sent: number; opponentSent: number }
  | {
      t: 'end';
      result: Result;
      reason: EndReason;
      ko: number;
      opponentKo: number;
      sent: number;
      opponentSent: number;
    }
  /** 'system': a notice from the server to this player only. */
  | { t: 'chat'; from: 'you' | 'opponent' | 'system'; text: string }
  | { t: 'error'; message: string };

/** One line of plain text: no control or direction-override characters, limited length. */
export function chatText(raw: string): string {
  return oneLine(raw, CHAT_MAX_LENGTH);
}

/**
 * A player's chosen name, cleaned the same way as chat. '' means it is not usable: it needs at
 * least one visible character, not only spaces or invisible ones.
 */
export function playerName(raw: string): string {
  const name = oneLine(raw, NAME_MAX_LENGTH);
  return /[\p{L}\p{N}\p{P}\p{S}]/u.test(name) ? name : '';
}

function oneLine(raw: string, maxLength: number): string {
  const flat = raw
    .replace(/[\p{Cc}\p{Zl}\p{Zp}\u202A-\u202E\u2066-\u2069]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return Array.from(flat).slice(0, maxLength).join('').trim();
}

export function roomCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
}
