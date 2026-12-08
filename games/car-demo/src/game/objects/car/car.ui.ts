import { ObjectUI } from '@nox/framework';
import Vehicle from '../../components/vehicle/vehicle.component';
import type Car from './car.object';

/** A name tag that floats above the car and shows its speed. */
export default class CarUI extends ObjectUI<Car> {
  override anchor = 'object' as const;
  override anchorOffset: [number, number, number] = [0, 2, 0];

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
    const vehicle = this.object.requireComponent(Vehicle);
    // 1 world unit = 1 meter, so m/s * 3.6 = km/h.
    this.label.textContent = `${Math.round(Math.abs(vehicle.speed) * 3.6)} km/h`;
  }
}
