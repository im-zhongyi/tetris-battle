/** Messages shared by the browser client and the match server (JSON over WebSocket). */

export const MATCH_COUNTDOWN_MS = 3000;
export const MATCH_DURATION_MS = 120_000;
/** The countdown warning starts at 1:30 into the match (30 seconds left)... */
export const WARNING_AT_MS = 90_000;
/** ...and plays this many times, one second apart. */
export const WARNING_BEEPS = 4;
/** How long a knocked-out player waits before continuing. */
export const KO_PAUSE_MS = 1500;

export const SNAPSHOT_LENGTH = 200; // 10 x 20 visible cells, one digit each
export const WS_PATH = '/ws';

export type Result = 'win' | 'lose' | 'draw';

/** 'topOut': a player was knocked out with no garbage on their board. */
export type EndReason = 'time' | 'opponentLeft' | 'topOut';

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
  /** Empty room = quick match with whoever is waiting. */
  | { t: 'join'; room: string }
  /** The player pressed Start. */
  | { t: 'ready' }
  | ({ t: 'state' } & BoardState)
  | { t: 'attack'; lines: number }
  /** The sender was knocked out. `final`: no garbage to clear, so the sender has lost. */
  | { t: 'ko'; final: boolean }
  | { t: 'leave' };

export type ServerMessage =
  | { t: 'joined'; room: string }
  | { t: 'lobby'; players: number; youReady: boolean; opponentReady: boolean }
  /** Each player gets their own seed, so their piece sequences differ. */
  | { t: 'start'; seed: number; countdownMs: number; durationMs: number }
  | ({ t: 'opponent' } & BoardState)
  | { t: 'garbage'; lines: number }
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
  | { t: 'error'; message: string };

export function roomCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
}
