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
const DEFAULTS: Settings = { hardDropEffects: true, softDropRate: 10, musicVolume: 0.4 };

export function loadSettings(): Settings {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Settings>;
    const rate = Number(raw.softDropRate);
    const music = Number(raw.musicVolume);
    return {
      musicVolume: Number.isFinite(music) ? Math.min(1, Math.max(0, music)) : DEFAULTS.musicVolume,
      hardDropEffects: typeof raw.hardDropEffects === 'boolean' ? raw.hardDropEffects : DEFAULTS.hardDropEffects,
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
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* storage unavailable: settings just won't persist */
  }
}
