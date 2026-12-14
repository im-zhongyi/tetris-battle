import { chatText, type ServerMessage } from '../engine/protocol';

const MAX_LINES = 50;

type ChatMessage = Extract<ServerMessage, { t: 'chat' }>;

/** 1v1 text chat: a message log and an input, under the opponent's board. */
export class ChatBox {
  private readonly root = document.getElementById('chat') as HTMLElement;
  private readonly log = document.getElementById('chat-log') as HTMLElement;
  private readonly input = document.getElementById('chat-input') as HTMLInputElement;
  private hasOpponent = false;
  /** Labels for chat lines: the players' names, or You and Opponent. */
  private names = { you: 'You', opponent: 'Opponent' };

  onSend: (text: string) => void = () => {};
  /** While true, sending a message hands the keyboard straight back to the game. */
  isRoundLive: () => boolean = () => false;
  /** The input took the keyboard; held game keys should be released. */
  onFocus: () => void = () => {};
  /** The player clicked the box while chat was open. */
  onClick: () => void = () => {};

  constructor() {
    this.root.addEventListener('pointerdown', () => {
      if (this.hasOpponent) this.onClick();
    });
    // On an upright phone the box is one line until tapped (the style sheet reads `open`).
    this.root.addEventListener('click', () => {
      if (!this.root.classList.contains('open')) this.focus();
    });
    // Tapping the log while typing must not take the keyboard away.
    this.root.addEventListener('mousedown', (e) => {
      if (e.target !== this.input) e.preventDefault();
    });
    // Some phones keep the field focused when the tap lands on nothing focusable.
    document.addEventListener('pointerdown', (e) => {
      if (!this.root.contains(e.target as Node)) this.input.blur();
    });
    this.input.addEventListener('keydown', (e) => this.key(e));
    this.input.addEventListener('focus', () => {
      this.onFocus();
      this.updateHint();
    });
    this.input.addEventListener('blur', () => {
      this.root.classList.remove('open');
      this.updateHint();
    });
    // The box resizes with the window; keep the newest message in view.
    new ResizeObserver(() => this.scrollToEnd()).observe(this.log);
    this.updateHint();
  }

  private scrollToEnd(): void {
    this.log.scrollTop = this.log.scrollHeight;
  }

  show(): void {
    this.root.hidden = false;
  }

  /** Hide and forget the conversation (on leaving or changing rooms). */
  reset(): void {
    this.input.blur();
    this.root.hidden = true;
    this.input.value = '';
    this.log.textContent = '';
    this.hasOpponent = false;
    this.updateHint();
  }

  setNames(you: string, opponent: string): void {
    this.names = { you: you || 'You', opponent: opponent || 'Opponent' };
  }

  setOpponent(present: boolean): void {
    if (present === this.hasOpponent) return;
    this.hasOpponent = present;
    const who = this.names.opponent;
    this.line('system', present ? `${who} is here. Say hello!` : `${who} left the room.`);
    if (!present) this.input.blur();
    this.updateHint();
  }

  add(m: ChatMessage): void {
    this.line(m.from, m.text);
  }

  focus(): void {
    if (this.root.hidden || this.input.disabled) return;
    this.root.classList.add('open'); // shows the field, so that it can take focus
    this.input.focus();
  }

  private key(e: KeyboardEvent): void {
    // Enter and Escape also confirm or cancel text composition (e.g. Chinese input).
    if (e.isComposing) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      this.input.blur();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (e.repeat) return;
      const text = chatText(this.input.value);
      if (text) this.onSend(text);
      this.input.value = '';
      if (!text || this.isRoundLive()) this.input.blur();
    }
  }

  private line(from: ChatMessage['from'], text: string): void {
    const row = document.createElement('div');
    row.className = `chat-line ${from}`;
    if (from !== 'system') {
      const who = document.createElement('b');
      who.textContent = `${this.names[from]}: `;
      row.append(who);
    }
    // Always plain text: messages come from the other player.
    row.append(text);
    this.log.append(row);
    while (this.log.childElementCount > MAX_LINES) this.log.firstElementChild!.remove();
    this.scrollToEnd();
  }

  private updateHint(): void {
    const touch = document.documentElement.classList.contains('touch');
    this.input.disabled = !this.hasOpponent;
    this.root.dataset.ready = String(this.hasOpponent);
    this.input.placeholder = !this.hasOpponent
      ? 'Chat opens when an opponent joins'
      : document.activeElement === this.input
        ? touch ? 'Type, then press send' : 'Enter to send · Esc to close'
        : touch ? 'Tap to chat' : 'Chat: click or press T (or Enter during a round)';
  }
}
