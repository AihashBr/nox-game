import { ObjectUI } from '@nox/framework';
import type Hud from './hud.object';

const CONTROLS: readonly (readonly [string, string])[] = [
  ['W / ↑', 'accelerate'],
  ['S / ↓', 'brake / reverse'],
  ['A D / ← →', 'steer'],
  ['Space', 'drop a crate'],
];

export default class HudUI extends ObjectUI<Hud> {
  private counter: HTMLDivElement | null = null;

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
    });

    const title = document.createElement('div');
    title.textContent = this.object.properties.title;
    title.style.fontWeight = '700';
    panel.append(title);

    for (const [keys, action] of CONTROLS) {
      const row = document.createElement('div');
      const key = document.createElement('kbd');
      key.textContent = keys;
      key.style.fontFamily = 'inherit';
      key.style.opacity = '0.8';
      row.append(key, ` ${action}`);
      panel.append(row);
    }

    this.counter = document.createElement('div');
    this.counter.style.opacity = '0.7';
    panel.append(this.counter);
    return panel;
  }

  override update(): void {
    if (this.counter !== null) this.counter.textContent = `Objects: ${this.game.objectCount}`;
  }
}
