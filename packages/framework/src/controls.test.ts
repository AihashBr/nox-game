import { describe, expect, it } from 'vitest';
import { Controls } from './controls';
import { applyDeadzone, applySensitivity, tiltAngle } from './controls-math';
import { sanitizeControlSettings } from './controls-settings';
import type { GamepadState } from './gamepad';
import { Input } from './input';
import { TILT_FULL_LOCK } from './touch-controls';

interface FakePad {
  connected: boolean;
  buttons: { pressed: boolean; value: number }[];
  axes: number[];
}

function fakePad(): FakePad {
  return {
    connected: true,
    buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })),
    axes: [0, 0, 0, 0],
  };
}

function setup() {
  const target = new EventTarget();
  const input = new Input(target as unknown as Window);
  const pads: (GamepadState | null)[] = [];
  const controls = new Controls({ input, target, container: null, getGamepads: () => pads, initialDevice: 'keyboard' });
  controls.define('go', { label: 'Go', keys: ['KeyW', 'ArrowUp'], gamepad: ['RT'] });
  controls.define('left', { keys: ['KeyA'], gamepad: ['LeftStickLeft'] });
  controls.define('right', { keys: ['KeyD'], gamepad: ['LeftStickRight'] });
  controls.define('jump', { keys: ['Space'], gamepad: ['A'] });
  const key = (type: 'keydown' | 'keyup', code: string): void => {
    target.dispatchEvent(Object.assign(new Event(type), { code, repeat: false }));
  };
  /** One game frame. */
  const frame = (): void => {
    controls.update(1 / 60);
    input.endFrame();
  };
  return { controls, key, frame, pads, input };
}

describe('Controls', () => {
  it('reads actions from the keyboard', () => {
    const { controls, key } = setup();
    key('keydown', 'ArrowUp');
    key('keydown', 'KeyD');
    controls.update(1 / 60);
    expect(controls.value('go')).toBe(1);
    expect(controls.isDown('go')).toBe(true);
    expect(controls.wasPressed('go')).toBe(true);
    expect(controls.axis('left', 'right')).toBe(1);
    expect(controls.device).toBe('keyboard');
  });

  it('reports a press and a release once', () => {
    const { controls, key, frame } = setup();
    key('keydown', 'Space');
    frame();
    frame();
    expect(controls.wasPressed('jump')).toBe(false);
    expect(controls.isDown('jump')).toBe(true);
    key('keyup', 'Space');
    controls.update(1 / 60);
    expect(controls.wasReleased('jump')).toBe(true);
  });

  it('rejects unknown actions', () => {
    const { controls } = setup();
    expect(() => controls.value('fly')).toThrow('Unknown action "fly"');
  });

  it('remaps keys and keeps the change in the settings', () => {
    const { controls, key } = setup();
    controls.keyboard.set('go', ['KeyI']);
    key('keydown', 'KeyW');
    controls.update(1 / 60);
    expect(controls.value('go')).toBe(0);
    key('keydown', 'KeyI');
    controls.update(1 / 60);
    expect(controls.value('go')).toBe(1);

    expect(controls.settings.keyboard).toEqual({ go: ['KeyI'] });
    expect(controls.action('go').defaultKeys).toEqual(['KeyW', 'ArrowUp']);
    expect(controls.keyboard.actionsUsing('KeyA')).toEqual(['left']);

    const saved = JSON.parse(JSON.stringify(controls.settings)) as unknown;
    controls.keyboard.reset();
    expect(controls.keyboard.get('go')).toEqual(['KeyW', 'ArrowUp']);
    controls.applySettings(saved);
    expect(controls.keyboard.get('go')).toEqual(['KeyI']);
  });

  it('notifies changes', () => {
    const { controls } = setup();
    const seen: number[] = [];
    const stop = controls.onChange((settings) => seen.push(settings.gamepad.sensitivity));
    controls.gamepad.sensitivity = 2;
    controls.gamepad.sensitivity = 99; // clamped
    stop();
    controls.gamepad.sensitivity = 1;
    expect(seen).toEqual([2, 4]);
  });

  it('captures the next key for remapping, ignoring actions meanwhile', async () => {
    const { controls, key } = setup();
    const next = controls.keyboard.capture();
    expect(controls.keyboard.capturing).toBe(true);
    key('keydown', 'KeyW');
    expect(await next).toBe('KeyW');
    // The captured key did not reach the game.
    controls.update(1 / 60);
    expect(controls.value('go')).toBe(0);

    const aborted = new AbortController();
    const cancelled = controls.keyboard.capture({ signal: aborted.signal });
    aborted.abort();
    expect(await cancelled).toBeNull();
  });

  it('reads gamepads with dead zone and sensitivity, and switches device', () => {
    const { controls, pads } = setup();
    const pad = fakePad();
    pads.push(pad);
    pad.axes[0] = -0.1; // inside the default dead zone (0.15)
    controls.update(1 / 60);
    expect(controls.value('left')).toBe(0);
    expect(controls.device).toBe('keyboard');

    pad.axes[0] = -0.575; // half way between the dead zone and the edge
    controls.update(1 / 60);
    expect(controls.value('left')).toBeCloseTo(0.5, 2);
    expect(controls.value('right')).toBe(0);
    expect(controls.device).toBe('gamepad');

    controls.gamepad.sensitivity = 2;
    controls.update(1 / 60);
    expect(controls.value('left')).toBeCloseTo(Math.SQRT1_2, 2);

    const trigger = pad.buttons[7];
    if (trigger === undefined) throw new Error('no RT');
    trigger.value = 1;
    controls.update(1 / 60);
    expect(controls.value('go')).toBe(1);
  });

  it('captures a gamepad input only after everything was released', async () => {
    const { controls, pads } = setup();
    const pad = fakePad();
    pads.push(pad);
    const a = pad.buttons[0];
    const rb = pad.buttons[5];
    if (a === undefined || rb === undefined) throw new Error('no buttons');
    a.pressed = true; // still held from clicking "remap"
    const next = controls.gamepad.capture();
    controls.update(1 / 60);
    a.pressed = false;
    controls.update(1 / 60);
    rb.pressed = true;
    controls.update(1 / 60);
    expect(await next).toBe('RB');
  });

  it('places on-screen controls and saves their layout', () => {
    const { controls } = setup();
    controls.touch.add({ id: 'jump', group: 'player', kind: 'button', action: 'jump', placement: { x: 0.9, y: 0.8, size: 80 } });
    controls.touch.place('jump', { x: 0.1, size: 9999 });
    expect(controls.touch.widget('jump')?.placement).toEqual({ x: 0.1, y: 0.8, size: 400 });
    expect(controls.settings.touch.layout).toEqual({ jump: { x: 0.1, y: 0.8, size: 400 } });
    controls.touch.resetLayout('jump');
    expect(controls.touch.widget('jump')?.custom).toBe(false);
  });

  it('shows on-screen controls by group, on touch devices', () => {
    const { controls } = setup();
    controls.touch.add({ id: 'jump', group: 'player', kind: 'button', action: 'jump', placement: { x: 0.9, y: 0.8, size: 80 } });
    expect(controls.touch.widget('jump')?.shown).toBe(false);
    controls.touch.showGroup('player');
    controls.touch.showGroup('player');
    controls.touch.hideGroup('player');
    expect(controls.touch.isGroupShown('player')).toBe(true);
    // Keyboard device: hidden unless visibility is "always" (or the layout is being edited).
    expect(controls.touch.widget('jump')?.shown).toBe(false);
    controls.touch.visibility = 'always';
    expect(controls.touch.widget('jump')?.shown).toBe(true);
  });

  it('steers by tilting the device', () => {
    const { controls } = setup();
    controls.touch.add({
      id: 'steering',
      group: 'car',
      kind: 'steering',
      actions: { left: 'left', right: 'right' },
      placement: { x: 0.2, y: 0.8, size: 150 },
    });
    controls.touch.showGroup('car');
    controls.touch.visibility = 'always';
    controls.touch.steering = 'tilt';
    // Portrait, phone turned clockwise by half the full lock: gravity leans to the left of the screen.
    const angle = TILT_FULL_LOCK / 2;
    controls.touch.setGravity({ x: -Math.sin(angle) * 9.81, y: Math.cos(angle) * 9.81 });
    controls.update(1 / 60);
    expect(controls.value('right')).toBeGreaterThan(0.4);
    expect(controls.value('left')).toBe(0);
    expect(controls.settings.touch.steering).toBe('tilt');
  });
});

describe('controls math', () => {
  it('shapes analog values', () => {
    expect(applyDeadzone(0.1, 0.2)).toBe(0);
    expect(applyDeadzone(-0.6, 0.2)).toBeCloseTo(-0.5);
    expect(applySensitivity(0.25, 1)).toBe(0.25);
    expect(applySensitivity(0.25, 2)).toBeCloseTo(0.5);
    expect(applySensitivity(-1, 0.5)).toBe(-1);
  });

  it('measures tilt the same way whatever the sign of gravity', () => {
    const lean = { x: -0.5, y: 9.8 };
    const flipped = { x: 0.5, y: -9.8 };
    expect(tiltAngle(lean, 0, null)).toBeGreaterThan(0);
    expect(tiltAngle(flipped, 0, null)).toBeCloseTo(tiltAngle(lean, 0, null));
    // Landscape (screen turned 90°): the same physical tilt reads the same.
    expect(tiltAngle({ x: 9.8, y: 0.5 }, 90, null)).toBeCloseTo(tiltAngle(lean, 0, null));
  });

  it('cleans settings read back from storage', () => {
    const settings = sanitizeControlSettings({
      keyboard: { go: ['KeyQ', 5] },
      gamepad: { bindings: { go: ['RT', 'Turbo'] }, sensitivity: 'high', deadzone: 3 },
      touch: { steering: 'pedals', sensitivity: 0.1, layout: { a: { x: 2, y: 0.5, size: 10 }, b: { x: 1 } } },
    });
    expect(settings.keyboard).toEqual({ go: ['KeyQ'] });
    expect(settings.gamepad).toEqual({ bindings: { go: ['RT'] }, sensitivity: 1, deadzone: 0.9 });
    expect(settings.touch).toEqual({ steering: 'buttons', sensitivity: 0.25, layout: { a: { x: 1, y: 0.5, size: 32 } } });
    expect(sanitizeControlSettings('garbage').version).toBe(1);
  });
});
