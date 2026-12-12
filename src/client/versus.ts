import { type GameEvent } from '../engine/game';
import {
  SNAPSHOT_LENGTH, WARNING_AT_MS,
  type BoardState, type ClientMessage, type ServerMessage,
} from '../engine/protocol';
import { PlayerSim, TICK_MS } from '../engine/sim';
import { playEventSound } from './audioBridge';
import type { Effects } from './fx';
import type { Input } from './input';
import type { MusicPlayer } from './music';
import type { SoundManager } from './sound';

const SEND_INTERVAL_MS = 66;
/** Inputs per message, which keeps each one within the server's size limit. */
const SEND_LIMIT = 250;
const DANGER_REPEAT_MS = 1600;
const MUSIC_FADE_MS = 4000;

/** 'toppedOut': knocked out with no garbage; waiting for the server to confirm the loss. */
export type VersusStage = 'countdown' | 'playing' | 'toppedOut' | 'timeup' | 'ended';
type StartMessage = Extract<ServerMessage, { t: 'start' }>;
type EndMessage = Extract<ServerMessage, { t: 'end' }>;

interface Deps {
  sound: SoundManager;
  music: MusicPlayer;
  fx: Effects;
  input: Input;
  send: (m: ClientMessage) => void;
  softDropRate: number;
}

/**
 * One 2-minute 1v1 round as seen by this player. The game here is for immediate response;
 * the server replays our inputs and its copy decides garbage, K.O.s and the result.
 */
export class VersusMatch {
  readonly sim: PlayerSim;
  stage: VersusStage = 'countdown';
  /** Milliseconds since the server said "start" (includes the countdown). */
  clock = 0;
  /** The player's current soft-drop speed; applied to the game on the next tick. */
  softDropRate: number;
  score = { ko: 0, opponentKo: 0, sent: 0, opponentSent: 0 };
  opponent: BoardState = {
    board: '0'.repeat(SNAPSHOT_LENGTH), pending: 0, ko: false, hold: '', canHold: true, next: '',
  };
  result: EndMessage | null = null;
  readonly countdownMs: number;
  readonly durationMs: number;

  private readonly startedAt: number;
  private countdownStep = -1;
  private warned = false;
  private lastDanger = -1e9;
  private lastSentAt = 0;
  private sentTick = 0;
  /** Garbage received but not yet put into the game. */
  private incoming: { id: number; lines: number }[] = [];

  constructor(start: StartMessage, private deps: Deps, now: number) {
    this.countdownMs = start.countdownMs;
    this.durationMs = start.durationMs;
    this.startedAt = now;
    this.softDropRate = deps.softDropRate;
    this.sim = new PlayerSim(start.seed);
    this.sim.onEvent = (e) => this.onGameEvent(e);
  }

  get game() {
    return this.sim.game;
  }

  /** Milliseconds left of the pause after a K.O. */
  get koRemaining(): number {
    return this.sim.koTicks * TICK_MS;
  }

  /** Time spent playing, from GO. */
  get elapsedMs(): number {
    return Math.max(0, this.clock - this.countdownMs);
  }

  get remainingMs(): number {
    return Math.max(0, this.durationMs - this.elapsedMs);
  }

  tick(now: number): void {
    if (this.stage === 'ended') return;
    this.clock = now - this.startedAt;
    const { sound, music, input } = this.deps;

    if (this.stage === 'countdown') {
      if (this.clock < this.countdownMs) {
        const step = Math.floor(this.clock / 1000);
        if (step > this.countdownStep) {
          this.countdownStep = step;
          sound.play('countdown');
        }
        input.flush();
        return;
      }
      this.stage = 'playing';
      sound.play('go');
      music.start('versus');
      input.flush();
      return;
    }

    if (this.stage !== 'playing') return;

    if (!this.warned && this.elapsedMs >= WARNING_AT_MS) {
      this.warned = true;
      sound.play('hurryup');
    }
    if (this.remainingMs < MUSIC_FADE_MS) music.fade = this.remainingMs / MUSIC_FADE_MS;

    this.runTo(Math.floor(Math.min(this.elapsedMs, this.durationMs) / TICK_MS));

    // `runTo` may have ended our round with a final knockout.
    if ((this.stage as VersusStage) === 'toppedOut') {
      this.sendInputs(now, true);
      return;
    }
    if (this.remainingMs <= 0) {
      this.stage = 'timeup';
      music.stop();
      this.sendInputs(now, true);
      return;
    }
    if (!this.sim.paused && this.game.isDanger() && now - this.lastDanger > DANGER_REPEAT_MS) {
      this.lastDanger = now;
      sound.play('danger');
    }
    this.sendInputs(now);
  }

  onMessage(m: ServerMessage): void {
    switch (m.t) {
      case 'opponent': {
        const { t: _type, ...state } = m;
        this.opponent = state;
        break;
      }
      case 'garbage':
        if (this.stage === 'playing') this.incoming.push({ id: m.id, lines: m.lines });
        break;
      case 'score':
        if (m.ko > this.score.ko) {
          this.deps.fx.popups.unshift({ text: 'YOU K.O.’d THEM!', color: '#fde047', age: 0, big: true });
        }
        this.score = { ko: m.ko, opponentKo: m.opponentKo, sent: m.sent, opponentSent: m.opponentSent };
        break;
      case 'end':
        if (this.stage === 'ended') return;
        this.stage = 'ended';
        this.result = m;
        this.score = { ko: m.ko, opponentKo: m.opponentKo, sent: m.sent, opponentSent: m.opponentSent };
        this.deps.music.stop();
        this.deps.sound.play(
          m.result === 'win' ? 'excellent' : m.result === 'lose' ? 'gameover' : 'matchend',
          // A final K.O. has just played "died"; let it finish first.
          { delay: m.reason === 'topOut' && m.result === 'lose' ? 0.8 : 0 },
        );
        break;
      default:
        break;
    }
  }

  /** Play every tick up to `target`, catching up in full after a slow frame or a hidden tab. */
  private runTo(target: number): void {
    const { sim } = this;
    const { input, fx } = this.deps;
    while (this.stage === 'playing' && sim.tick < target) {
      sim.setSoftDropRate(this.softDropRate);
      for (const g of this.incoming.splice(0)) {
        if (!sim.paused) fx.sendLines(true);
        sim.takeGarbage(g.id, g.lines);
      }
      if (sim.paused) input.flush();
      else input.update(TICK_MS, sim);
      sim.step();
    }
  }

  private onGameEvent(e: GameEvent): void {
    const { sound, fx } = this.deps;
    fx.onEvent(e);
    if (e.type === 'gameOver') {
      sound.play('died');
      if (this.sim.toppedOut) {
        this.stage = 'toppedOut';
        this.deps.music.stop();
      }
      return;
    }
    playEventSound(sound, e);
    // Only the lines left after cancelling incoming garbage are sent.
    if (e.type === 'attack') fx.sendLines(false);
  }

  /** Report our inputs and how far we have played. */
  private sendInputs(now: number, force = false): void {
    const { sim } = this;
    if (sim.tick === this.sentTick && !sim.log.length) return;
    if (!force && now - this.lastSentAt < SEND_INTERVAL_MS) return;
    this.lastSentAt = now;
    this.sentTick = sim.tick;
    const entries = sim.log.splice(0);
    for (let i = 0; ; i += SEND_LIMIT) {
      const rest = entries[i + SEND_LIMIT];
      this.deps.send({
        t: 'input', upTo: rest ? rest[0] : sim.tick, actions: entries.slice(i, i + SEND_LIMIT),
      });
      if (!rest) break;
    }
  }
}
