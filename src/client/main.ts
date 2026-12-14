import { Game, type GameEvent } from '../engine/game';
import { playEventSound } from './audioBridge';
import { ChatBox } from './chat';
import { Effects } from './fx';
import { Input, type MetaAction } from './input';
import { MusicPlayer } from './music';
import { MatchSocket } from './net';
import { playerName, roomCode, type ServerMessage } from '../engine/protocol';
import { Renderer, type Layout, type Phase } from './render';
import { loadSettings, saveSettings } from './settings';
import { TouchPad, type PadMode } from './touch';
import { SOUND_NAMES, SoundManager } from './sound';
import { VersusMatch } from './versus';

const READY_MS = 800;
const GO_MS = 600;
const DANGER_REPEAT_MS = 1600;
const BEST_KEY = 'tetris-battle.best';
const VOLUME_KEY = 'tetris-battle.volume';
const NAME_KEY = 'tetris-battle.username';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('game');
const menu = $<HTMLDivElement>('menu');
const startBtn = $<HTMLButtonElement>('start');
const volume = $<HTMLInputElement>('volume');
const muteBox = $<HTMLInputElement>('mute');
const bestEl = $<HTMLSpanElement>('best');
const stage = $<HTMLDivElement>('stage');
const versusBtn = $<HTMLButtonElement>('versus');
const lobby = $<HTMLDivElement>('lobby');
const joinForm = $<HTMLFormElement>('join-form');
const roomInput = $<HTMLInputElement>('room');
const nameInput = $<HTMLInputElement>('username');
const statusEl = $<HTMLDivElement>('status');
// Start / Leave controls on the 1v1 page, before a round and between rounds.
const matchControls = $<HTMLDivElement>('match-controls');
const matchStatus = $<HTMLDivElement>('match-status');
const matchStartBtn = $<HTMLButtonElement>('match-start');

function store(key: string, value?: string): string | null {
  try {
    if (value !== undefined) localStorage.setItem(key, value);
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

const sound = new SoundManager();
const music = new MusicPlayer();
const renderer = new Renderer(canvas);
const fx = new Effects();
const input = new Input(window);
const pad = new TouchPad(input);

let game: Game | null = null;
let phase: Phase = 'menu';
let phaseMs = 0;
let loaded = false;
let best = Number(store(BEST_KEY) ?? 0) || 0;
let note: string | undefined;
let lastDanger = -1e9;

// ------------------------------------------------------------------ settings

const savedVolume = Number(store(VOLUME_KEY) ?? 0.7);
sound.volume = Number.isFinite(savedVolume) ? savedVolume : 0.7;
volume.value = String(Math.round(sound.volume * 100));
volume.addEventListener('input', () => {
  sound.volume = Number(volume.value) / 100;
  store(VOLUME_KEY, String(sound.volume));
  sound.play('cursor', { minGapMs: 120 });
});
function setMuted(m: boolean): void {
  sound.muted = m;
  music.muted = m;
  muteBox.checked = m;
}
muteBox.addEventListener('change', () => setMuted(muteBox.checked));
const settings = loadSettings();
const hdfxBox = $<HTMLInputElement>('hdfx');
const softRate = $<HTMLInputElement>('softrate');
const softRateVal = $<HTMLElement>('softrate-val');
hdfxBox.checked = settings.hardDropEffects;
softRate.value = String(settings.softDropRate);
softRateVal.textContent = String(settings.softDropRate);
fx.hardDropEffects = settings.hardDropEffects;
hdfxBox.addEventListener('change', () => {
  settings.hardDropEffects = hdfxBox.checked;
  fx.hardDropEffects = hdfxBox.checked;
  saveSettings(settings);
});
softRate.addEventListener('input', () => {
  settings.softDropRate = Number(softRate.value);
  softRateVal.textContent = softRate.value;
  // In a match the change has to be recorded for the server, so it goes through the match.
  if (match) match.softDropRate = settings.softDropRate;
  else if (game) game.softDropRate = settings.softDropRate;
  saveSettings(settings);
});
/** A left/right movement slider: show the saved value and apply changes at once. */
function moveSlider(id: string, key: 'moveSpeed' | 'moveDelayMs'): void {
  const slider = $<HTMLInputElement>(id);
  const label = $<HTMLElement>(`${id}-val`);
  const show = () => {
    slider.value = String(settings[key]);
    label.textContent = String(settings[key]);
    input.dasMs = settings.moveDelayMs;
    input.arrMs = 1000 / settings.moveSpeed;
  };
  slider.addEventListener('input', () => {
    settings[key] = Number(slider.value);
    show();
    saveSettings(settings);
  });
  show();
}
moveSlider('movespeed', 'moveSpeed');
moveSlider('movedelay', 'moveDelayMs');
const musicSlider = $<HTMLInputElement>('music');
music.volume = settings.musicVolume;
musicSlider.value = String(Math.round(settings.musicVolume * 100));
musicSlider.addEventListener('input', () => {
  settings.musicVolume = Number(musicSlider.value) / 100;
  music.volume = settings.musicVolume;
  saveSettings(settings);
});
function refreshBest(): void {
  bestEl.textContent = best > 0 ? best.toLocaleString() : '—';
}
refreshBest();

// -------------------------------------------------------------------- loading

startBtn.disabled = true;
sound
  .load('/sounds/', (done, total) => {
    startBtn.textContent = `Loading sounds ${done}/${total}`;
  })
  .finally(() => {
    loaded = true;
    startBtn.disabled = false;
    startBtn.textContent = 'Single Player';
    versusBtn.disabled = false;
  });
console.info(`Sound pack: ${SOUND_NAMES.length} files`);

for (const btn of document.querySelectorAll<HTMLButtonElement>('button')) {
  btn.addEventListener('mouseenter', () => {
    if (!btn.disabled) sound.play('cursor', { minGapMs: 80 });
  });
}

// ------------------------------------------------------------------ game flow

function onGameEvent(e: GameEvent): void {
  fx.onEvent(e);
  playEventSound(sound, e);
  if (e.type === 'gameOver') {
    phase = 'over';
    music.stop();
    note = undefined;
    if (game && game.score > best) {
      best = game.score;
      store(BEST_KEY, String(best));
      note = 'NEW BEST!';
      refreshBest();
    }
  }
}

// ----------------------------------------------------------- in-game settings

const settingsBtn = $<HTMLButtonElement>('settings-btn');
const settingsPanel = $<HTMLDivElement>('settings-panel');
const settingsNote = $<HTMLParagraphElement>('settings-note');

/** Show the settings panel over the menu or game. A single player game pauses. */
function openSettings(): void {
  settingsPanel.hidden = false;
  settingsBtn.setAttribute('aria-expanded', 'true');
  settingsNote.textContent = match
    ? match.stage === 'ended' ? '' : 'The match keeps running while this is open.'
    : game && phase !== 'over' ? 'Game paused while this is open.' : '';
  if (!match) music.pause();
}

function closeSettings(): void {
  if (settingsPanel.hidden) return;
  settingsPanel.hidden = true;
  settingsBtn.setAttribute('aria-expanded', 'false');
  // Hand the keyboard back to the game, so Space does not press a focused control.
  (document.activeElement as HTMLElement | null)?.blur();
  input.reset();
  if (!match && phase === 'playing') music.resume();
}

settingsBtn.addEventListener('click', () => {
  sound.unlock();
  sound.play('cursor');
  settingsBtn.blur();
  if (settingsPanel.hidden) openSettings();
  else closeSettings();
});
$('settings-close').addEventListener('click', () => {
  sound.play('cursor');
  closeSettings();
});

// ------------------------------------------------------ starting and leaving

function startGame(): void {
  closeSettings();
  sound.unlock();
  music.stop();
  music.prime('single');
  game = new Game();
  game.softDropRate = settings.softDropRate;
  game.onEvent = onGameEvent;
  if (import.meta.env.DEV) {
    Object.assign(window, { __game: game, __sound: sound, __music: music });
  }
  fx.reset();
  input.reset();
  menu.hidden = true;
  phase = 'ready';
  phaseMs = 0;
  lastDanger = -1e9;
  sound.play('ready');
}

function showMenu(): void {
  closeSettings();
  music.stop();
  phase = 'menu';
  game = null;
  fx.reset();
  menu.hidden = false;
  sound.play('cursor');
}

function togglePause(): void {
  if (phase === 'playing') {
    phase = 'paused';
    music.pause();
    sound.play('pause');
  } else if (phase === 'paused') {
    phase = 'playing';
    music.resume();
    input.reset();
    sound.play('pause');
  }
}

// ---------------------------------------------------------------------- 1v1

const socket = new MatchSocket();
let match: VersusMatch | null = null;
let joinedRoom = '';
/** Names shown above the boards and in chat; '' falls back to You and Opponent. */
const names = { you: '', opponent: '' };

/** Tidy the name box and remember the name for next time. */
function saveName(): string {
  const name = playerName(nameInput.value);
  nameInput.value = name;
  store(NAME_KEY, name);
  return name;
}
nameInput.value = playerName(store(NAME_KEY) ?? '');
nameInput.addEventListener('change', saveName);

const chat = new ChatBox();
chat.onSend = (text) => {
  sound.play('cursor');
  socket.send({ t: 'chat', text });
};
chat.onClick = () => {
  sound.unlock();
  sound.play('cursor');
};
chat.isRoundLive = () => match?.stage === 'countdown' || match?.stage === 'playing';
chat.onFocus = () => input.reset();

const upright = matchMedia('(orientation: portrait)');
let layout: Layout = 'wide-single';

/** Match the canvas and page to the screen: what is being shown, and on an upright phone or not. */
function syncLayout(): void {
  const versus = phase === 'room' || phase === 'versus';
  const inGame = versus || (phase !== 'menu' && phase !== 'lobby');
  const shape = pad.active && upright.matches && inGame ? 'tall' : 'wide';
  const next: Layout = `${shape}-${versus ? 'versus' : 'single'}`;
  if (next === layout) return;
  layout = next;
  const { width, height } = renderer.setLayout(layout);
  stage.style.setProperty('--vw', String(width));
  stage.style.setProperty('--vh', String(height));
  stage.dataset.layout = layout;
}

/** Show the join form: before finding a match, or after a join or connection error. */
function showLobby(message: string): void {
  closeSettings();
  phase = 'lobby';
  match = null;
  game = null;
  music.stop();
  fx.reset();
  chat.reset();
  menu.hidden = true;
  matchControls.hidden = true;
  lobby.hidden = false;
  statusEl.textContent = message;
}

/** Joined a room: go to the 1v1 page. Start stays disabled until an opponent is there. */
function showRoom(room: string): void {
  closeSettings();
  joinedRoom = room;
  phase = 'room';
  match = null;
  game = null;
  fx.reset();
  chat.reset();
  names.opponent = '';
  chat.setNames(names.you, '');
  chat.show();
  lobby.hidden = true;
  matchControls.hidden = false;
  matchControls.dataset.waiting = '';
  matchStartBtn.textContent = 'Start';
  matchStartBtn.disabled = true;
  matchStatus.textContent = 'Joining…';
}

function leaveVersus(): void {
  socket.send({ t: 'leave' });
  socket.close();
  match = null;
  chat.reset();
  lobby.hidden = true;
  matchControls.hidden = true;
  showMenu();
}

/** The Start / Start rematch button: tell the server this player is ready. */
function pressStart(): void {
  if (matchControls.hidden || matchStartBtn.disabled) return;
  matchStartBtn.disabled = true;
  sound.play('decide');
  music.prime('versus');
  socket.send({ t: 'ready' });
}

function onLobby(msg: Extract<ServerMessage, { t: 'lobby' }>): void {
  const alone = msg.players < 2;
  // After a round, keep the departed opponent's name beside their final board.
  if (!alone || !match) names.opponent = msg.opponentName;
  if (!alone) chat.setNames(names.you, names.opponent);
  chat.setOpponent(!alone);
  // The controls only matter before a round and between rounds.
  if (match && match.stage !== 'ended') return;
  matchStartBtn.disabled = alone || msg.youReady;
  const text = alone
    ? match ? 'Waiting for a new opponent…' : 'Waiting for an opponent…'
    : msg.youReady
      ? 'Waiting for your opponent to press Start…'
      : msg.opponentReady
        ? 'Your opponent is ready. Press Start!'
        : match ? ' ' : 'Opponent found. Press Start!';
  matchStatus.textContent = (!match && joinedRoom ? `Room ${joinedRoom} · ` : '') + text;
}

function startMatch(msg: Extract<ServerMessage, { t: 'start' }>): void {
  closeSettings();
  sound.unlock();
  music.stop();
  fx.reset();
  input.reset();
  lobby.hidden = true;
  matchControls.hidden = true;
  (document.activeElement as HTMLElement | null)?.blur();
  chat.show();
  match = new VersusMatch(
    msg,
    { sound, music, fx, input, send: (out) => socket.send(out), softDropRate: settings.softDropRate },
    performance.now(),
  );
  game = match.game;
  phase = 'versus';
  if (import.meta.env.DEV) {
    Object.assign(window, { __game: game, __match: match, __sound: sound, __music: music });
  }
}

socket.onMessage = (msg) => {
  switch (msg.t) {
    case 'joined':
      showRoom(msg.room);
      break;
    case 'lobby':
      onLobby(msg);
      break;
    case 'start':
      startMatch(msg);
      break;
    case 'error':
      showLobby(msg.message);
      break;
    case 'chat':
      // Only for the other player's messages, not our own echo or server notices.
      if (msg.from === 'opponent') sound.play('countdown');
      chat.add(msg);
      break;
    default:
      match?.onMessage(msg);
      if (match && msg.t === 'end') {
        matchControls.hidden = false;
        delete matchControls.dataset.waiting;
        matchStartBtn.textContent = 'Start rematch';
        matchStartBtn.disabled = msg.reason === 'opponentLeft';
        matchStatus.textContent = '';
      }
  }
};
const inVersus = () => phase === 'lobby' || phase === 'room' || phase === 'versus';
socket.onLost = () => {
  if (inVersus()) showLobby('Connection to the match server was lost.');
};

versusBtn.addEventListener('click', () => {
  sound.unlock();
  sound.play('decide');
  showLobby('Leave the room code empty for a quick match, or share a code with a friend.');
});
joinForm.addEventListener('submit', (e) => {
  e.preventDefault();
  sound.unlock();
  names.you = saveName();
  if (!names.you) {
    statusEl.textContent = 'Enter your name to find a match.';
    nameInput.focus();
    return;
  }
  sound.play('decide');
  const room = roomCode(roomInput.value);
  roomInput.blur();
  nameInput.blur();
  statusEl.textContent = 'Connecting…';
  socket.connect().then(
    () => socket.send({ t: 'join', room, name: names.you }),
    (err: Error) => showLobby(err.message),
  );
});
matchStartBtn.addEventListener('click', pressStart);
$('lobby-back').addEventListener('click', leaveVersus);
$('match-leave').addEventListener('click', leaveVersus);

input.onMeta = (a: MetaAction) => {
  sound.unlock();
  // Esc / P close the settings panel first; in single player nothing else acts behind it.
  if (!settingsPanel.hidden) {
    if (a === 'pause') {
      closeSettings();
      return;
    }
    if (!inVersus() && a !== 'mute') return;
  }
  if (inVersus()) {
    // No pause, restart or test garbage in a battle.
    const between = phase !== 'versus' || match?.stage === 'ended';
    if (a === 'mute') setMuted(!sound.muted);
    else if (a === 'chat' || (a === 'confirm' && !between)) chat.focus();
    else if (a === 'confirm' && between) pressStart();
    else if (a === 'menu' && between) leaveVersus();
    return;
  }
  switch (a) {
    case 'pause':
      togglePause();
      break;
    case 'restart':
      if (phase === 'playing' || phase === 'paused' || phase === 'over') startGame();
      break;
    case 'confirm':
      if (phase === 'menu' && loaded) { sound.play('decide'); startGame(); }
      else if (phase === 'over') startGame();
      else if (phase === 'paused') togglePause();
      break;
    case 'menu':
      if (phase === 'paused' || phase === 'over') showMenu();
      break;
    case 'mute':
      setMuted(!sound.muted);
      break;
    case 'debugGarbage':
      if (phase === 'playing' && game) game.receiveGarbage(2);
      break;
  }
};

startBtn.addEventListener('click', () => {
  sound.unlock();
  sound.play('decide');
  startGame();
});
window.addEventListener('pointerdown', () => sound.unlock());
// Phones count a touch as permission for sound only once the finger lifts.
window.addEventListener('pointerup', () => sound.unlock());
document.addEventListener('visibilitychange', () => {
  if (document.hidden && phase === 'playing') togglePause();
});
window.addEventListener('blur', () => {
  if (phase === 'playing') togglePause();
});

// ----------------------------------------------------------------------- loop

let last = performance.now();

/** Advance the simulation. Normally driven by animation frames. */
function step(now: number): void {
  const dt = Math.min(Math.max(0, now - last), 50);
  last = now;
  // Single player is frozen while the settings panel is open; a 1v1 match cannot be.
  if (!match && !settingsPanel.hidden) return;

  if (match) {
    match.tick(now);
  } else if (game) {
    if (phase === 'ready') {
      phaseMs += dt;
      if (phaseMs >= READY_MS) {
        phase = 'go';
        phaseMs = 0;
        sound.play('go');
        music.start('single');
      }
    } else if (phase === 'go') {
      phaseMs += dt;
      if (phaseMs >= GO_MS) {
        phase = 'playing';
        input.reset();
      }
    } else if (phase === 'playing') {
      input.update(dt, game);
      game.update(dt);
      if (phase === 'playing' && game.isDanger() && now - lastDanger > DANGER_REPEAT_MS) {
        lastDanger = now;
        sound.play('danger');
      }
    }
  }
  if (phase !== 'paused') fx.update(dt);
}

function frame(): void {
  const now = performance.now();
  step(now);
  syncLayout();
  renderer.draw({ game, fx, phase, now, note, versus: match, names, touch: pad.active });
  const mode: PadMode = phase === 'versus'
    ? match && match.stage !== 'ended' ? 'versus' : 'off'
    : phase === 'ready' || phase === 'go' || phase === 'playing' || phase === 'paused' || phase === 'over'
      ? 'single' : 'off';
  pad.update(mode, phase === 'paused', phase === 'over', layout === 'tall-single');
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// When animation frames stall (hidden tab), a worker keeps a 1v1 match running.
const ticker = new Worker(new URL('./ticker.worker.ts', import.meta.url), { type: 'module' });
ticker.onmessage = () => {
  const now = performance.now();
  if (match && now - last > 100) step(now);
};
