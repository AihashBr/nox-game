import { ObjectUI } from '@nox/framework';
import Speed from '../../components/speed/speed.component';
import type Car from './car.object';

/** A name tag that floats above the car and shows its speed. */
export default class CarUI extends ObjectUI<Car> {
  override anchor = 'object' as const;
  override anchorOffset: [number, number, number] = [0, 1.8, 0];

  private label: HTMLSpanElement | null = null;

  render(): HTMLElement {
    const tag = document.createElement('div');
    Object.assign(tag.style, {
      padding: '2px 8px',
      borderRadius: '6px',
      background: 'rgba(0, 0, 0, 0.6)',
      color: '#fff',
      font: '12px system-ui, sans-serif',
      whiteSpace: 'nowrap',
      pointerEvents: 'none',
    });

    const name = document.createElement('strong');
    name.textContent = `${this.object.name} `;
    this.label = document.createElement('span');
    tag.append(name, this.label);
    return tag;
  }

  override update(): void {
    if (this.label === null) return;
    const speed = this.object.requireComponent(Speed);
    // 1 world unit = 1 meter, so m/s * 3.6 = km/h.
    this.label.textContent = `${Math.round(Math.abs(speed.current) * 3.6)} km/h`;
  }
}
