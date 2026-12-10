import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadSettings, saveSettings } from '../src/client/settings';

const KEY = 'tetris-battle.settings';
let saved: Map<string, string>;

beforeEach(() => {
  saved = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => saved.get(k) ?? null,
    setItem: (k: string, v: string) => void saved.set(k, v),
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('settings', () => {
  it('has hard drop effects off for a new player', () => {
    expect(loadSettings().hardDropEffects).toBe(false);
  });

  it('turns them off for a save from before the default changed, keeping other values', () => {
    saved.set(KEY, JSON.stringify({ hardDropEffects: true, softDropRate: 22, musicVolume: 0.8 }));
    expect(loadSettings()).toEqual({ hardDropEffects: false, softDropRate: 22, musicVolume: 0.8 });
  });

  it('remembers a player who turns them on', () => {
    saveSettings({ ...loadSettings(), hardDropEffects: true });
    expect(loadSettings().hardDropEffects).toBe(true);
  });
});
