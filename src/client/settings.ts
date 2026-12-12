import { SOFT_DROP_MAX, SOFT_DROP_MIN } from '../engine/constants';

export interface Settings {
  hardDropEffects: boolean;
  /** Soft-drop speed in rows per second. */
  softDropRate: number;
  /** Left/right speed of a held key, in squares per second. */
  moveSpeed: number;
  /** How long a left/right key is held before it starts repeating. */
  moveDelayMs: number;
  /** Background music volume, 0..1. */
  musicVolume: number;
}

export const MOVE_SPEED_MIN = 5;
export const MOVE_SPEED_MAX = 60;
export const MOVE_DELAY_MIN = 50;
export const MOVE_DELAY_MAX = 300;

const KEY = 'tetris-battle.settings';
const DEFAULTS: Settings = {
  hardDropEffects: false,
  softDropRate: 10,
  moveSpeed: 36,
  moveDelayMs: 150,
  musicVolume: 0.4,
};
/**
 * Version 2 turned hard drop effects off by default. Older saves hold the old default even if
 * the player never chose it, so their value is not carried over.
 */
const VERSION = 2;

/** A saved number held within range, or the default if it is missing or not a number. */
function within(value: unknown, min: number, max: number, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

export function loadSettings(): Settings {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Settings> & { version?: number };
    return {
      musicVolume: within(raw.musicVolume, 0, 1, DEFAULTS.musicVolume),
      hardDropEffects: raw.version === VERSION && typeof raw.hardDropEffects === 'boolean'
        ? raw.hardDropEffects
        : DEFAULTS.hardDropEffects,
      softDropRate: within(raw.softDropRate, SOFT_DROP_MIN, SOFT_DROP_MAX, DEFAULTS.softDropRate),
      moveSpeed: within(raw.moveSpeed, MOVE_SPEED_MIN, MOVE_SPEED_MAX, DEFAULTS.moveSpeed),
      moveDelayMs: within(raw.moveDelayMs, MOVE_DELAY_MIN, MOVE_DELAY_MAX, DEFAULTS.moveDelayMs),
    };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...s, version: VERSION }));
  } catch {
    /* storage unavailable: settings just won't persist */
  }
}
