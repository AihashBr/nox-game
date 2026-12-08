import { keyName, ObjectUI, VEHICLE_ACTIONS } from '@nox/framework';
import { DROP_CRATE } from '../car/car.behavior';
import type Hud from './hud.object';

/** Actions listed in the help panel, as [label, actions whose bindings are shown]. */
const HELP: readonly (readonly [string, readonly string[]])[] = [
  ['accelerate', [VEHICLE_ACTIONS.accelerate]],
  ['brake / reverse', [VEHICLE_ACTIONS.brake]],
  ['steer', [VEHICLE_ACTIONS.steerLeft, VEHICLE_ACTIONS.steerRight]],
  ['handbrake', [VEHICLE_ACTIONS.handbrake]],
  ['back on the wheels', [VEHICLE_ACTIONS.reset]],
  ['drop a crate', [DROP_CRATE]],
];

/**
 * On-screen help. It reads the current bindings from `game.controls`, so it follows the device
 * the player uses and any remapping the game's settings screen made.
 */
export default class HudUI extends ObjectUI<Hud> {
  private rows: HTMLDivElement | null = null;
  private counter: HTMLDivElement | null = null;
  private shown = '';

  render(): HTMLElement {
    const panel = document.createElement('div');
    Object.assign(panel.style, {
      position: 'absolute',
      top: '16px',
      left: '16px',
      padding: '12px 16px',
      borderRadius: '10px',
      background: 'rgba(0, 0, 0, 0.55)',
      color: '#fff',
      font: '14px system-ui, sans-serif',
      lineHeight: '1.6',
      pointerEvents: 'none',
    });

    const title = document.createElement('div');
    title.textContent = this.object.properties.title;
    title.style.fontWeight = '700';
    this.rows = document.createElement('div');
    this.counter = document.createElement('div');
    this.counter.style.opacity = '0.7';
    panel.append(title, this.rows, this.counter);
    return panel;
  }

  override update(): void {
    if (this.counter !== null) this.counter.textContent = `Objects: ${this.game.objectCount}`;
    const lines = this.helpLines();
    const key = lines.join('\n');
    if (this.rows === null || key === this.shown) return;
    this.shown = key;
    this.rows.replaceChildren(
      ...lines.map((line) => {
        const row = document.createElement('div');
        row.textContent = line;
        return row;
      }),
    );
  }

  private helpLines(): string[] {
    const { controls } = this.game;
    if (controls.device === 'touch') return ['Use the on-screen controls'];
    if (!HELP.every(([, actions]) => actions.every((action) => controls.has(action)))) return [];
    return HELP.map(([label, actions]) => {
      const inputs = actions.map((action) => {
        const info = controls.action(action);
        const names = controls.device === 'gamepad' ? info.gamepad : info.keys.map(keyName);
        return names.join(' / ') || '—';
      });
      return `${inputs.join('  ')}  ${label}`;
    });
  }
}
