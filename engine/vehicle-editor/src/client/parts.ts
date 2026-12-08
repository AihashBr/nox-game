import { dockPanel, h, icon, type IconName } from '@nox/editor-kit';
import type { VehicleStore } from './store';

/** Icon of a point, from its id prefix (`wheel:`, `seat:`…). */
function partIcon(id: string): IconName {
  const prefix = id.split(':')[0] ?? id;
  const icons: Record<string, IconName> = {
    model: 'car',
    wheel: 'wheel',
    seat: 'seat',
    exit: 'person',
    hinge: 'door',
    enter: 'animation',
  };
  return icons[prefix] ?? 'point';
}

/** Group shown in the Type column. */
function partKind(id: string): string {
  const prefix = id.split(':')[0] ?? id;
  const kinds: Record<string, string> = {
    model: 'Model',
    com: 'Physics',
    wheel: 'Wheel',
    seat: 'Seat',
    exit: 'Seat',
    hinge: 'Door',
    enter: 'Animation',
  };
  return kinds[prefix] ?? 'Point';
}

/** The outliner of the vehicle editor: every point that can be placed in the view. */
export class PartsList {
  readonly element: HTMLElement;
  private readonly list = h('div', { class: 'tree' });
  private readonly footer = h('footer', { class: 'dock-footer' });

  constructor(private readonly store: VehicleStore) {
    this.element = dockPanel({
      title: 'Outliner',
      icon: 'car',
      class: 'outliner',
      body: h(
        'div',
        { class: 'outliner-body' },
        h('div', { class: 'list-header' }, h('span', { text: 'Item Label' }), h('span', { text: 'Type' })),
        this.list,
      ),
      footer: this.footer,
    });
    store.subscribe(() => this.render());
    this.render();
  }

  private render(): void {
    const handles = this.store.handles();
    this.list.replaceChildren(
      ...handles.map((handle) => {
        const selected = handle.id === this.store.selection;
        return h(
          'div',
          {
            class: `list-row${selected ? ' selected' : ''}`,
            title: 'Select to place it in the view',
            on: { click: () => this.store.select(selected ? null : handle.id) },
          },
          h('span', { class: 'swatch', attrs: { style: `background:#${handle.color.toString(16).padStart(6, '0')}` } }),
          icon(partIcon(handle.id), 14),
          h('span', { class: 'label', text: handle.label }),
          h('span', { class: 'type', text: partKind(handle.id) }),
        );
      }),
    );
    this.footer.textContent = `${handles.length} points${this.store.selection === null ? '' : ' (1 selected)'}`;
    this.list.querySelector('.selected')?.scrollIntoView({ block: 'nearest' });
  }
}
