import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SOUND_NAMES, type SoundName } from '../src/client/sound';

// Checked by `npm run typecheck`: a name that is not in the list must not compile.
// @ts-expect-error
export const typo: SoundName = 'hurry-up';

describe('sound list', () => {
  it('has a file for every sound the game loads', () => {
    const missing = SOUND_NAMES.filter(
      (name) => !existsSync(new URL(`../public/sounds/${name}.wav`, import.meta.url)),
    );
    expect(missing).toEqual([]);
  });
});
