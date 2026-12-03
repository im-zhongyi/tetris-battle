/** Every file in public/sounds that the game uses. (b2b_* and piece* are near-silent in the pack.) */
export const SOUND_NAMES = [
  'move', 'movefail', 'rotate', 'rotfail', 'softdrop', 'harddrop', 'lock', 'step',
  'hold', 'holdfail', 'erase1', 'erase2', 'erase3', 'erase4',
  'tspin0', 'tspin1', 'tspin2', 'tspin3', 'linefall', 'bravo',
  'b2b_start', 'b2b_continue', 'b2b_end',
  // Typed as combo<number>: a plain string[] here would let any name through the type check.
  ...Array.from({ length: 20 }, (_, i) => `combo${i + 1}` as `combo${number}`),
  'garbage', 'ready', 'go', 'countdown', 'gameover', 'died', 'danger', 'pause',
  'levelup', 'decide', 'cursor', 'change', 'matchend', 'excellent', 'hurryup',
] as const;

export type SoundName = (typeof SOUND_NAMES)[number];

interface PlayOpts {
  volume?: number;
  rate?: number;
  /** Seconds to wait before starting. */
  delay?: number;
}

export class SoundManager {
  private ctx: AudioContext;
  private master: GainNode;
  private buffers = new Map<string, AudioBuffer>();
  private lastPlayed = new Map<string, number>();
  private _volume = 0.7;
  private _muted = false;

  constructor() {
    this.ctx = new AudioContext();
    this.master = this.ctx.createGain();
    this.master.connect(this.ctx.destination);
    this.apply();
  }

  async load(baseUrl: string, onProgress?: (done: number, total: number) => void): Promise<void> {
    let done = 0;
    await Promise.all(
      SOUND_NAMES.map(async (name) => {
        try {
          const res = await fetch(`${baseUrl}${name}.wav`);
          const data = await res.arrayBuffer();
          this.buffers.set(name, await this.ctx.decodeAudioData(data));
        } catch (err) {
          console.warn(`sound "${name}" failed to load`, err);
        } finally {
          onProgress?.(++done, SOUND_NAMES.length);
        }
      }),
    );
  }

  /** Browsers only start audio after a user gesture; call from a click/key handler. */
  unlock(): void {
    if (this.ctx.state !== 'running') void this.ctx.resume();
  }

  get volume(): number { return this._volume; }
  set volume(v: number) { this._volume = Math.min(1, Math.max(0, v)); this.apply(); }
  get muted(): boolean { return this._muted; }
  set muted(m: boolean) { this._muted = m; this.apply(); }

  private apply(): void {
    this.master.gain.value = this._muted ? 0 : this._volume;
  }

  /** Play a sound. `minGapMs` drops the call if the same sound played too recently. */
  play(name: SoundName, opts: PlayOpts & { minGapMs?: number } = {}): void {
    const buf = this.buffers.get(name);
    if (!buf) return;
    const now = performance.now();
    if (opts.minGapMs && now - (this.lastPlayed.get(name) ?? -1e9) < opts.minGapMs) return;
    this.lastPlayed.set(name, now);

    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = opts.rate ?? 1;
    const gain = this.ctx.createGain();
    gain.gain.value = opts.volume ?? 1;
    src.connect(gain).connect(this.master);
    src.start(this.ctx.currentTime + (opts.delay ?? 0));
  }
}
