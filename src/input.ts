export interface InputFrame {
  /** strafe (-1..1, right positive) and advance (-1..1, forward positive) */
  mx: number;
  my: number;
  /** radians to turn this frame, right positive */
  turn: number;
  /** camera pitch change this frame, -1..1-ish */
  pitch: number;
  fire: boolean;
  dash: boolean;
  /** weapon cycle: -1, 0 or +1 */
  cycle: number;
  /** direct weapon slot (0-based) or -1 */
  slot: number;
  pause: boolean;
  confirm: boolean;
  mute: boolean;
}

const DEAD = 0.18;
const dz = (v: number) => (Math.abs(v) < DEAD ? 0 : (v - Math.sign(v) * DEAD) / (1 - DEAD));

/** Merges keyboard + mouse, gamepad and touch into one frame of intent. */
export class Input {
  readonly isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
  locked = false;
  /**
   * True once the browser has refused mouse capture (e.g. inside a sandboxed
   * frame). The mouse then steers by its distance from the screen centre.
   */
  lockDenied = false;
  private mouseX = 0;
  /** set when the most recent input came from a touch screen */
  usingTouch = false;
  sensitivity = 0.0024;

  private keys = new Set<string>();
  private pressed = new Set<string>();
  private mouseDown = false;
  private mdx = 0;
  private mdy = 0;
  private wheel = 0;
  private padPrev: boolean[] = [];

  private moveId = -1;
  private moveOrigin = { x: 0, y: 0 };
  private moveVec = { x: 0, y: 0 };
  private lookId = -1;
  private lookLast = { x: 0, y: 0 };
  private lookDx = 0;
  private lookDy = 0;
  private tapDash = false;
  private tapCycle = false;
  private tapPause = false;

  constructor(private canvas: HTMLElement, private touchLayer: HTMLElement) {
    addEventListener('keydown', (e) => {
      if (e.repeat) return;
      this.keys.add(e.code);
      this.pressed.add(e.code);
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.code)) e.preventDefault();
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => {
      this.keys.clear();
      this.mouseDown = false;
    });
    addEventListener('mousedown', (e) => {
      if (e.button === 0) this.mouseDown = true;
      if (e.button === 2) this.pressed.add('MouseRight');
    });
    addEventListener('mouseup', (e) => {
      if (e.button === 0) this.mouseDown = false;
    });
    addEventListener('contextmenu', (e) => e.preventDefault());
    addEventListener('mousemove', (e) => {
      this.mouseX = (e.clientX / Math.max(1, innerWidth)) * 2 - 1;
      if (!this.locked) return;
      this.mdx += e.movementX;
      this.mdy += e.movementY;
    });
    addEventListener('wheel', (e) => (this.wheel += Math.sign(e.deltaY)), { passive: true });
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.canvas;
      if (this.locked) this.lockDenied = false;
    });
    document.addEventListener('pointerlockerror', () => (this.lockDenied = true));
    this.bindTouch();
  }

  requestLock(): void {
    if (this.isTouch && this.usingTouch) return;
    try {
      const p = this.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
      p?.catch?.(() => (this.lockDenied = true));
    } catch {
      this.lockDenied = true;
    }
  }

  releaseLock(): void {
    if (document.pointerLockElement) document.exitPointerLock();
  }

  private bindTouch(): void {
    const layer = this.touchLayer;
    const stick = layer.querySelector<HTMLElement>('#stick')!;
    const knob = layer.querySelector<HTMLElement>('#knob')!;
    const showStick = (on: boolean) => (stick.style.display = on ? 'block' : 'none');
    const RADIUS = 56;

    layer.addEventListener(
      'touchstart',
      (e) => {
        this.usingTouch = true;
        for (const t of Array.from(e.changedTouches)) {
          const el = t.target as HTMLElement;
          if (el.dataset.btn === 'dash') this.tapDash = true;
          else if (el.dataset.btn === 'cycle') this.tapCycle = true;
          else if (el.dataset.btn === 'pause') this.tapPause = true;
          else if (t.clientX < innerWidth * 0.45 && this.moveId < 0) {
            this.moveId = t.identifier;
            this.moveOrigin = { x: t.clientX, y: t.clientY };
            this.moveVec = { x: 0, y: 0 };
            stick.style.left = `${t.clientX}px`;
            stick.style.top = `${t.clientY}px`;
            knob.style.transform = 'translate(-50%, -50%)';
            showStick(true);
          } else if (this.lookId < 0) {
            this.lookId = t.identifier;
            this.lookLast = { x: t.clientX, y: t.clientY };
          }
        }
        e.preventDefault();
      },
      { passive: false },
    );
    layer.addEventListener(
      'touchmove',
      (e) => {
        for (const t of Array.from(e.changedTouches)) {
          if (t.identifier === this.moveId) {
            let dx = t.clientX - this.moveOrigin.x;
            let dy = t.clientY - this.moveOrigin.y;
            const l = Math.hypot(dx, dy);
            if (l > RADIUS) {
              dx = (dx / l) * RADIUS;
              dy = (dy / l) * RADIUS;
            }
            this.moveVec = { x: dx / RADIUS, y: -dy / RADIUS };
            knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
          } else if (t.identifier === this.lookId) {
            this.lookDx += t.clientX - this.lookLast.x;
            this.lookDy += t.clientY - this.lookLast.y;
            this.lookLast = { x: t.clientX, y: t.clientY };
          }
        }
        e.preventDefault();
      },
      { passive: false },
    );
    const end = (e: TouchEvent) => {
      for (const t of Array.from(e.changedTouches)) {
        if (t.identifier === this.moveId) {
          this.moveId = -1;
          this.moveVec = { x: 0, y: 0 };
          showStick(false);
        } else if (t.identifier === this.lookId) this.lookId = -1;
      }
      e.preventDefault();
    };
    layer.addEventListener('touchend', end, { passive: false });
    layer.addEventListener('touchcancel', end, { passive: false });
  }

  private down(...codes: string[]): boolean {
    for (const c of codes) if (this.keys.has(c)) return true;
    return false;
  }
  private hit(...codes: string[]): boolean {
    for (const c of codes) if (this.pressed.has(c)) return true;
    return false;
  }

  poll(dt: number): InputFrame {
    const f: InputFrame = { mx: 0, my: 0, turn: 0, pitch: 0, fire: false, dash: false, cycle: 0, slot: -1, pause: false, confirm: false, mute: false };

    // keyboard + mouse
    f.mx += (this.down('KeyD') ? 1 : 0) - (this.down('KeyA') ? 1 : 0);
    f.my += (this.down('KeyW', 'ArrowUp') ? 1 : 0) - (this.down('KeyS', 'ArrowDown') ? 1 : 0);
    f.turn += ((this.down('ArrowRight', 'KeyE') ? 1 : 0) - (this.down('ArrowLeft', 'KeyQ') ? 1 : 0)) * 2.8 * dt;
    f.turn += this.mdx * this.sensitivity;
    const edgeSteer = this.lockDenied && !this.locked && !this.usingTouch;
    if (edgeSteer && Math.abs(this.mouseX) > 0.12) {
      f.turn += Math.sign(this.mouseX) * ((Math.abs(this.mouseX) - 0.12) / 0.88) * 3.6 * dt;
    }
    f.pitch += this.mdy * 0.0018;
    f.fire = (this.mouseDown && (this.locked || edgeSteer)) || this.down('ControlLeft', 'ControlRight', 'KeyJ', 'KeyF');
    f.dash = this.hit('Space', 'ShiftLeft', 'ShiftRight', 'MouseRight');
    if (this.wheel) f.cycle = Math.sign(this.wheel);
    for (let i = 0; i < 6; i++) if (this.hit(`Digit${i + 1}`)) f.slot = i;
    f.pause = this.hit('Escape', 'KeyP');
    f.confirm = this.hit('Enter', 'Space');
    f.mute = this.hit('KeyM');
    if (this.pressed.size || this.mdx) this.usingTouch = false;

    // gamepad
    const pads = navigator.getGamepads?.() ?? [];
    for (const pad of pads) {
      if (!pad || !pad.connected) continue;
      const b = (i: number) => !!pad.buttons[i] && (pad.buttons[i].pressed || pad.buttons[i].value > 0.4);
      const edge = (i: number) => b(i) && !this.padPrev[i];
      f.mx += dz(pad.axes[0] ?? 0);
      f.my -= dz(pad.axes[1] ?? 0);
      const rx = dz(pad.axes[2] ?? 0);
      f.turn += rx * Math.abs(rx) * 3.4 * dt;
      f.pitch += dz(pad.axes[3] ?? 0) * dt * 0.8;
      if (b(7) || b(0)) f.fire = true;
      if (edge(6) || edge(1)) f.dash = true;
      if (edge(5)) f.cycle = 1;
      if (edge(4)) f.cycle = -1;
      if (edge(9)) f.pause = true;
      if (edge(0) || edge(9)) f.confirm = true;
      this.padPrev = pad.buttons.map((_, i) => b(i));
      break;
    }

    // touch
    f.mx += this.moveVec.x;
    f.my += this.moveVec.y;
    f.turn += this.lookDx * 0.0062;
    f.pitch += this.lookDy * 0.002;
    if (this.lookId >= 0) f.fire = true;
    if (this.tapDash) f.dash = true;
    if (this.tapCycle) f.cycle = 1;
    if (this.tapPause) f.pause = true;

    const l = Math.hypot(f.mx, f.my);
    if (l > 1) {
      f.mx /= l;
      f.my /= l;
    }

    this.pressed.clear();
    this.mdx = this.mdy = this.wheel = 0;
    this.lookDx = this.lookDy = 0;
    this.tapDash = this.tapCycle = this.tapPause = false;
    return f;
  }
}
