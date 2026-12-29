// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Input, type InputFrame } from './input';

let canvas: HTMLCanvasElement;
let layer: HTMLElement;
let input: Input;
let lockEl: Element | null = null;
let pads: unknown[] = [];

beforeEach(() => {
  document.body.innerHTML = `
    <canvas id="c"></canvas>
    <div id="touch">
      <div id="stick"><div id="knob"></div></div>
      <button data-btn="dash"></button>
      <button data-btn="cycle"></button>
      <button data-btn="pause"></button>
    </div>`;
  canvas = document.querySelector('canvas')!;
  layer = document.querySelector('#touch')!;
  lockEl = null;
  pads = [];
  Object.defineProperty(document, 'pointerLockElement', { configurable: true, get: () => lockEl });
  Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => pads });
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1000 });
  input = new Input(canvas, layer);
});
afterEach(() => {
  // Release anything still held so listeners from earlier instances stay inert.
  window.dispatchEvent(new Event('blur'));
  vi.restoreAllMocks();
});

const key = (type: 'keydown' | 'keyup', code: string, repeat = false) => {
  const e = new KeyboardEvent(type, { code, repeat, cancelable: true });
  window.dispatchEvent(e);
  return e;
};
const press = (code: string) => key('keydown', code);

/** A synthetic event with extra read-only fields, for what the DOM shim does not fill in. */
const fire = (target: EventTarget, type: string, props: Record<string, unknown> = {}) => {
  const e = new Event(type, { bubbles: true, cancelable: true });
  for (const [k, v] of Object.entries(props)) Object.defineProperty(e, k, { value: v });
  target.dispatchEvent(e);
  return e;
};
const touch = (type: string, identifier: number, clientX: number, clientY: number, target: Element = layer) =>
  fire(layer, type, { changedTouches: [{ identifier, clientX, clientY, target }] });
const lock = (on: boolean) => {
  lockEl = on ? canvas : null;
  document.dispatchEvent(new Event('pointerlockchange'));
};
const button = (name: string) => layer.querySelector(`[data-btn="${name}"]`)!;

describe('keyboard', () => {
  it('returns a neutral frame with no input', () => {
    expect(input.poll(0.1)).toEqual<InputFrame>({
      mx: 0, my: 0, turn: 0, pitch: 0, fire: false, dash: false, cycle: 0, slot: -1, pause: false, confirm: false, mute: false,
    });
  });

  it.each([
    ['KeyW', 0, 1], ['KeyS', 0, -1], ['KeyA', -1, 0], ['KeyD', 1, 0], ['ArrowUp', 0, 1], ['ArrowDown', 0, -1],
  ])('%s moves', (code, mx, my) => {
    press(code);
    expect(input.poll(0.1)).toMatchObject({ mx, my });
    expect(input.poll(0.1)).toMatchObject({ mx, my }); // held
    key('keyup', code);
    expect(input.poll(0.1)).toMatchObject({ mx: 0, my: 0 });
  });

  it('normalises diagonals to length 1', () => {
    press('KeyW');
    press('KeyD');
    const f = input.poll(0.1);
    expect(f.mx).toBeCloseTo(Math.SQRT1_2, 10);
    expect(f.my).toBeCloseTo(Math.SQRT1_2, 10);
  });

  it.each([['ArrowRight', 1], ['KeyE', 1], ['ArrowLeft', -1], ['KeyQ', -1]])('%s turns in proportion to dt', (code, sign) => {
    press(code);
    const a = input.poll(0.1).turn;
    const b = input.poll(0.2).turn;
    expect(Math.sign(a)).toBe(sign);
    expect(b).toBeCloseTo(a * 2, 10);
  });

  it('Space is dash and confirm for one poll only', () => {
    expect(press('Space').defaultPrevented).toBe(true);
    expect(input.poll(0.1)).toMatchObject({ dash: true, confirm: true });
    expect(input.poll(0.1)).toMatchObject({ dash: false, confirm: false });
    key('keydown', 'Space', true); // auto-repeat must not retrigger
    expect(input.poll(0.1).dash).toBe(false);
  });

  it.each([1, 2, 3, 4, 5, 6])('Digit%i selects a slot once', (n) => {
    press(`Digit${n}`);
    expect(input.poll(0.1).slot).toBe(n - 1);
    expect(input.poll(0.1).slot).toBe(-1);
  });

  it.each([['Escape', 'pause'], ['KeyP', 'pause'], ['KeyM', 'mute'], ['Enter', 'confirm'], ['ShiftLeft', 'dash']] as const)(
    '%s triggers %s once',
    (code, field) => {
      press(code);
      expect(input.poll(0.1)[field]).toBe(true);
      expect(input.poll(0.1)[field]).toBe(false);
    },
  );

  it.each(['ControlLeft', 'ControlRight', 'KeyF', 'KeyJ'])('%s fires without pointer lock', (code) => {
    press(code);
    expect(input.poll(0.1).fire).toBe(true);
    expect(input.poll(0.1).fire).toBe(true);
    key('keyup', code);
    expect(input.poll(0.1).fire).toBe(false);
  });

  it('window blur releases held keys and mouse button', () => {
    lock(true);
    press('KeyW');
    press('KeyF');
    window.dispatchEvent(new MouseEvent('mousedown', { button: 0 }));
    window.dispatchEvent(new Event('blur'));
    expect(input.poll(0.1)).toMatchObject({ my: 0, fire: false });
  });
});

describe('mouse', () => {
  it('wheel cycles weapons once per poll', () => {
    fire(window, 'wheel', { deltaY: 120 });
    fire(window, 'wheel', { deltaY: 120 });
    expect(input.poll(0.1).cycle).toBe(1);
    expect(input.poll(0.1).cycle).toBe(0);
    fire(window, 'wheel', { deltaY: -3 });
    expect(input.poll(0.1).cycle).toBe(-1);
  });

  it('movement turns only while pointer-locked', () => {
    const move = () => fire(window, 'mousemove', { movementX: 100, movementY: 50 });
    move();
    expect(input.poll(0.1)).toMatchObject({ turn: 0, pitch: 0 });
    lock(true);
    expect(input.locked).toBe(true);
    move();
    const f = input.poll(0.1);
    expect(f.turn).toBeCloseTo(100 * input.sensitivity, 10);
    expect(f.pitch).toBeGreaterThan(0);
    expect(input.poll(0.1).turn).toBe(0); // consumed
    lock(false);
    move();
    expect(input.poll(0.1).turn).toBe(0);
  });

  it('left button fires only while locked', () => {
    window.dispatchEvent(new MouseEvent('mousedown', { button: 0 }));
    expect(input.poll(0.1).fire).toBe(false);
    lock(true);
    expect(input.poll(0.1).fire).toBe(true);
    window.dispatchEvent(new MouseEvent('mouseup', { button: 0 }));
    expect(input.poll(0.1).fire).toBe(false);
  });

  it('right button dashes once', () => {
    window.dispatchEvent(new MouseEvent('mousedown', { button: 2 }));
    expect(input.poll(0.1).dash).toBe(true);
    expect(input.poll(0.1).dash).toBe(false);
  });

  it('requestLock() survives a refusing browser', () => {
    canvas.requestPointerLock = vi.fn(() => {
      throw new Error('nope');
    });
    expect(() => input.requestLock()).not.toThrow();
  });
});

describe('touch', () => {
  it('left side drives the move stick, up on screen is forward', () => {
    const e = touch('touchstart', 1, 200, 400);
    expect(e.defaultPrevented).toBe(true);
    expect(input.usingTouch).toBe(true);
    const stick = layer.querySelector<HTMLElement>('#stick')!;
    expect(stick.style.display).toBe('block');
    touch('touchmove', 1, 200, 372); // half of the 56 px radius upwards
    const f = input.poll(0.1);
    expect(f.mx).toBeCloseTo(0, 10);
    expect(f.my).toBeCloseTo(0.5, 10);
    expect(f.fire).toBe(false);
    expect(input.poll(0.1).my).toBeCloseTo(0.5, 10); // held

    touch('touchmove', 1, 600, 100); // far outside: clamped to magnitude 1
    const g = input.poll(0.1);
    expect(Math.hypot(g.mx, g.my)).toBeCloseTo(1, 10);
    expect(g.mx).toBeGreaterThan(0);
    expect(g.my).toBeGreaterThan(0);

    touch('touchend', 1, 600, 100);
    expect(input.poll(0.1)).toMatchObject({ mx: 0, my: 0 });
    expect(stick.style.display).toBe('none');
  });

  it('right side turns by the drag delta and fires while held', () => {
    touch('touchstart', 2, 700, 300);
    expect(input.poll(0.1)).toMatchObject({ fire: true, turn: 0, mx: 0, my: 0 });
    touch('touchmove', 2, 750, 320);
    const f = input.poll(0.1);
    expect(f.turn).toBeCloseTo(50 * 0.0062, 10);
    expect(f.pitch).toBeCloseTo(20 * 0.002, 10);
    expect(input.poll(0.1)).toMatchObject({ fire: true, turn: 0 }); // delta consumed
    touch('touchend', 2, 750, 320);
    expect(input.poll(0.1).fire).toBe(false);
  });

  it('move and look work together and touchcancel releases', () => {
    touch('touchstart', 1, 100, 400);
    touch('touchstart', 2, 800, 400);
    touch('touchmove', 1, 156, 400);
    expect(input.poll(0.1)).toMatchObject({ mx: 1, fire: true });
    touch('touchcancel', 1, 156, 400);
    touch('touchcancel', 2, 800, 400);
    expect(input.poll(0.1)).toMatchObject({ mx: 0, fire: false });
  });

  it.each([['dash', 'dash', true], ['cycle', 'cycle', 1], ['pause', 'pause', true]] as const)(
    'the %s button acts for one poll without firing or steering',
    (name, field, value) => {
      touch('touchstart', 3, 900, 500, button(name));
      const f = input.poll(0.1);
      expect(f[field]).toBe(value);
      expect(f.fire).toBe(false);
      expect(input.poll(0.1)[field]).toBeFalsy();
    },
  );
});

describe('gamepad', () => {
  const makePad = () => ({
    connected: true,
    axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })),
  });

  it('ignores stick drift inside the dead zone', () => {
    const pad = makePad();
    pad.axes = [0.17, -0.17, 0.1, -0.1];
    pads = [null, pad];
    expect(input.poll(0.1)).toMatchObject({ mx: 0, my: 0, turn: 0, pitch: 0 });
  });

  it('maps the sticks', () => {
    const pad = makePad();
    pads = [pad];
    pad.axes = [0, -1, 1, 0.5];
    const f = input.poll(0.1);
    expect(f.my).toBeCloseTo(1, 10);
    expect(f.mx).toBeCloseTo(0, 10);
    expect(f.turn).toBeCloseTo(3.4 * 0.1, 10);
    expect(f.pitch).toBeGreaterThan(0);
    pad.axes = [0.59, 0, -1, 0];
    const g = input.poll(0.1);
    expect(g.mx).toBeCloseTo(0.5, 10); // rescaled from the edge of the dead zone
    expect(g.turn).toBeCloseTo(-3.4 * 0.1, 10);
  });

  it('ignores a disconnected pad', () => {
    const pad = makePad();
    pad.connected = false;
    pad.axes = [1, 0, 0, 0];
    pads = [pad];
    expect(input.poll(0.1).mx).toBe(0);
  });

  it('fires while the trigger is held', () => {
    const pad = makePad();
    pads = [pad];
    pad.buttons[7] = { pressed: false, value: 0.3 };
    expect(input.poll(0.1).fire).toBe(false);
    pad.buttons[7] = { pressed: false, value: 0.9 };
    expect(input.poll(0.1).fire).toBe(true);
    expect(input.poll(0.1).fire).toBe(true);
  });

  it.each([
    [6, 'dash', true], [1, 'dash', true], [5, 'cycle', 1], [4, 'cycle', -1],
    [9, 'pause', true], [9, 'confirm', true], [0, 'confirm', true],
  ] as const)('button %i is edge-triggered %s', (index, field, value) => {
    const pad = makePad();
    pads = [pad];
    const set = (down: boolean) => (pad.buttons[index] = { pressed: down, value: down ? 1 : 0 });
    set(true);
    expect(input.poll(0.1)[field]).toBe(value);
    expect(input.poll(0.1)[field]).toBeFalsy();
    set(false);
    input.poll(0.1);
    set(true);
    expect(input.poll(0.1)[field]).toBe(value);
  });
});

describe('mouse fallback when capture is refused', () => {
  it('steers by cursor offset and fires on click once pointer lock is denied', () => {
    const canvas = document.createElement('canvas');
    const layer = document.createElement('div');
    layer.innerHTML = '<div id="stick"><div id="knob"></div></div>';
    document.body.append(canvas, layer);
    const input = new Input(canvas, layer);
    input.usingTouch = false;

    const move = (x: number) => {
      const e = new Event('mousemove') as Event & { clientX: number; movementX: number; movementY: number };
      Object.assign(e, { clientX: x, movementX: 0, movementY: 0 });
      window.dispatchEvent(e);
    };
    move(window.innerWidth);
    expect(input.poll(0.1).turn).toBe(0);

    document.dispatchEvent(new Event('pointerlockerror'));
    expect(input.lockDenied).toBe(true);
    move(window.innerWidth);
    expect(input.poll(0.1).turn).toBeGreaterThan(0.2);
    move(0);
    expect(input.poll(0.1).turn).toBeLessThan(-0.2);
    move(window.innerWidth / 2);
    expect(input.poll(0.1).turn).toBe(0);

    const down = new Event('mousedown') as Event & { button: number };
    down.button = 0;
    window.dispatchEvent(down);
    expect(input.poll(0.1).fire).toBe(true);
  });
});
