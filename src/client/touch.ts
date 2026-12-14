/** On-screen buttons for phones and tablets, shown only on touch devices. */
import type { Input, MetaAction } from './input';

/** Which parts of the pad to show. 'single' adds pause, restart and quit to the game buttons. */
export type PadMode = 'off' | 'single' | 'versus';

export class TouchPad {
  private readonly root = document.getElementById('pad') as HTMLElement;
  private readonly meta = document.getElementById('pad-meta') as HTMLElement;
  private readonly pause = document.getElementById('pad-pause') as HTMLButtonElement;
  private readonly quit = document.getElementById('pad-quit') as HTMLButtonElement;
  /** The pause button at the top of the upright single-player screen. */
  private readonly topPause = document.getElementById('top-pause') as HTMLButtonElement;
  private shown = '';
  /** True once we know this is a touch device. */
  active = false;

  constructor(input: Input) {
    if (matchMedia('(pointer: coarse)').matches) this.enable();
    // Devices with both a mouse and a touch screen switch on at the first touch.
    window.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch') this.enable();
    });

    for (const button of this.root.querySelectorAll<HTMLButtonElement>('[data-action]')) {
      const action = button.dataset.action!;
      // Each finger is tracked by its own button, so moving and rotating can overlap.
      button.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        button.setPointerCapture(e.pointerId);
        button.classList.add('down');
        input.press(action);
      });
      const lift = () => {
        if (!button.classList.contains('down')) return;
        button.classList.remove('down');
        input.release(action);
      };
      button.addEventListener('pointerup', lift);
      button.addEventListener('pointercancel', lift);
      button.addEventListener('lostpointercapture', lift);
    }
    for (const button of document.querySelectorAll<HTMLButtonElement>('[data-meta]')) {
      button.addEventListener('click', () => input.onMeta(button.dataset.meta as MetaAction));
    }
    // A long press would otherwise open the browser's menu.
    this.root.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  /** Called every frame; only touches the page when something changes. */
  update(mode: PadMode, paused: boolean, over: boolean, tall: boolean): void {
    if (!this.active) return;
    const key = `${mode}|${paused}|${over}|${tall}`;
    if (key === this.shown) return;
    this.shown = key;
    this.root.hidden = mode === 'off';
    // Upright, pause sits at the top and the other choices appear only when they are useful.
    this.meta.hidden = mode !== 'single' || (tall && !paused && !over);
    this.topPause.hidden = !tall || mode !== 'single' || over;
    this.topPause.textContent = paused ? '▶' : '❚❚';
    this.topPause.setAttribute('aria-label', paused ? 'Resume' : 'Pause');
    this.pause.textContent = paused ? 'Resume' : 'Pause';
    this.pause.hidden = over;
    this.quit.hidden = !paused && !over;
  }

  private enable(): void {
    this.active = true;
    document.documentElement.classList.add('touch');
  }
}
