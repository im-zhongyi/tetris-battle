export type Track = 'single' | 'versus';

const TRACKS: Record<Track, { src: string; loop: boolean }> = {
  single: { src: '/music/bgm.mp3', loop: true },
  /** First two minutes of the same song: one pass for a 1v1 match (phase 2). */
  versus: { src: '/music/bgm-versus.mp3', loop: false },
};

/** Streams background music through <audio> elements (no need to decode the whole song up front). */
export class MusicPlayer {
  private els = new Map<Track, HTMLAudioElement>();
  private current: HTMLAudioElement | null = null;
  private _volume = 0.4;
  private _muted = false;
  private _fade = 1;

  get volume(): number { return this._volume; }
  set volume(v: number) {
    this._volume = Math.min(1, Math.max(0, v));
    this.applyVolume();
  }

  /** Temporary 0..1 multiplier, used to fade a match track out. Reset by `start`. */
  set fade(f: number) {
    this._fade = Math.min(1, Math.max(0, f));
    this.applyVolume();
  }

  private applyVolume(): void {
    if (this.current) this.current.volume = this._volume * this._fade;
  }

  get muted(): boolean { return this._muted; }
  set muted(m: boolean) {
    this._muted = m;
    if (this.current) this.current.muted = m;
  }

  private primed = new Set<Track>();

  /** Phones only let a track play later if a tap started it first. Call this from one. */
  prime(track: Track): void {
    if (this.primed.has(track)) return;
    this.primed.add(track);
    const el = this.element(track);
    el.muted = true;
    el.play().then(() => {
      if (this.current !== el) {
        el.pause();
        el.currentTime = 0;
      }
      el.muted = this._muted;
    }).catch(() => this.primed.delete(track));
  }

  /** Play a track from the beginning. */
  start(track: Track): void {
    this.stop();
    const el = this.element(track);
    el.currentTime = 0;
    el.muted = this._muted;
    this.current = el;
    this._fade = 1;
    this.applyVolume();
    this.resume();
  }

  pause(): void {
    this.current?.pause();
  }

  resume(): void {
    this.current?.play().catch((err) => console.warn('music could not play', err));
  }

  stop(): void {
    this.current?.pause();
    this.current = null;
  }

  private element(track: Track): HTMLAudioElement {
    let el = this.els.get(track);
    if (!el) {
      el = new Audio(TRACKS[track].src);
      el.loop = TRACKS[track].loop;
      el.preload = 'auto';
      this.els.set(track, el);
    }
    return el;
  }
}
