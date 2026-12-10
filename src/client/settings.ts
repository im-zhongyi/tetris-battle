export interface Settings {
  hardDropEffects: boolean;
  /** Soft-drop speed in rows per second. */
  softDropRate: number;
  /** Background music volume, 0..1. */
  musicVolume: number;
}

export const SOFT_DROP_MIN = 2;
export const SOFT_DROP_MAX = 40;

const KEY = 'tetris-battle.settings';
const DEFAULTS: Settings = { hardDropEffects: false, softDropRate: 10, musicVolume: 0.4 };
/**
 * Version 2 turned hard drop effects off by default. Older saves hold the old default even if
 * the player never chose it, so their value is not carried over.
 */
const VERSION = 2;

export function loadSettings(): Settings {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Settings> & { version?: number };
    const rate = Number(raw.softDropRate);
    const music = Number(raw.musicVolume);
    return {
      musicVolume: Number.isFinite(music) ? Math.min(1, Math.max(0, music)) : DEFAULTS.musicVolume,
      hardDropEffects: raw.version === VERSION && typeof raw.hardDropEffects === 'boolean'
        ? raw.hardDropEffects
        : DEFAULTS.hardDropEffects,
      softDropRate: Number.isFinite(rate)
        ? Math.min(SOFT_DROP_MAX, Math.max(SOFT_DROP_MIN, rate))
        : DEFAULTS.softDropRate,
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
