import type { GameEvent } from '../engine/game';
import type { SoundManager, SoundName } from './sound';

/**
 * Maps engine events to the NullpoMino / Tetris Battle sound pack.
 * Only the local player's events should go through this (opponent boards stay silent).
 */
export function playEventSound(sound: SoundManager, e: GameEvent): void {
  switch (e.type) {
    case 'move':
      sound.play('move', { minGapMs: 25 });
      break;
    case 'moveFail':
      sound.play('movefail', { minGapMs: 80 });
      break;
    case 'rotate':
      sound.play('rotate', { minGapMs: 25 });
      break;
    case 'rotateFail':
      sound.play('rotfail', { minGapMs: 80 });
      break;
    case 'softDrop':
      sound.play('softdrop', { minGapMs: 60 });
      break;
    case 'land':
      sound.play('step');
      break;
    case 'hardDrop':
      sound.play('harddrop');
      break;
    case 'lock':
      // A hard drop already has its own thud; only soft/gravity locks use the lock click.
      if (!e.hard) sound.play('lock');
      break;
    case 'hold':
      sound.play('hold');
      break;
    case 'holdFail':
      sound.play('holdfail');
      break;
    case 'clear': {
      const { lines, tspin, combo, b2b, perfectClear } = e.info;
      if (tspin !== 'none') sound.play(`tspin${Math.min(lines, 3)}` as SoundName);
      else sound.play(`erase${Math.min(lines, 4)}` as SoundName);
      sound.play('linefall', { delay: 0.18, volume: 0.8 });
      if (combo >= 1) sound.play(`combo${Math.min(combo, 20)}` as SoundName, { delay: 0.06 });
      if (b2b === 'start') sound.play('b2b_start');
      else if (b2b === 'continue') sound.play('b2b_continue');
      else if (b2b === 'end') sound.play('b2b_end');
      if (perfectClear) sound.play('bravo', { delay: 0.25 });
      break;
    }
    case 'tspinZero':
      sound.play('tspin0');
      break;
    case 'garbageIn':
      sound.play('garbage');
      break;
    case 'levelUp':
      sound.play('levelup', { delay: 0.3 });
      break;
    case 'gameOver':
      sound.play('gameover');
      break;
    default:
      break;
  }
}
