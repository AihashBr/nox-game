import { dockPanel, h, icon, type IconName } from '@nox/editor-kit';
import type { FurnitureStore, HandleKind } from './store';

const ICONS: Readonly<Record<HandleKind, IconName>> = {
  model: 'sofa',
  collider: 'cube',
  zone: 'hand',
  anchor: 'seat',
  light: 'sun',
  tester: 'person',
};

const KINDS: Readonly<Record<HandleKind, string>> = {
  model: 'Model',
  collider: 'Collision',
  zone: 'Interaction',
  anchor: 'Anchor',
  light: 'Light',
  tester: 'Test',
};

/** The outliner of the furniture editor: the model, its shapes, areas and anchors. */
export class Outliner {
  readonly element: HTMLElement;
  private readonly list = h('div', { class: 'tree' });
  private readonly footer = h('footer', { class: 'dock-footer' });

  constructor(private readonly store: FurnitureStore) {
    this.element = dockPanel({
      title: 'Outliner',
      icon: 'sofa',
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
    const test = this.store.test();
    this.list.replaceChildren(
      ...handles.map((handle) => {
        const selected = handle.id === this.store.selection;
        const zoneId = handle.kind === 'zone' ? handle.id.slice('zone:'.length) : '';
        const state = test.focused === zoneId && zoneId !== '' ? ' ★' : test.inside.has(zoneId) ? ' •' : '';
        return h(
          'div',
          {
            class: `list-row${selected ? ' selected' : ''}${handle.kind === 'anchor' ? ' nested' : ''}`,
            title: 'Select to move it in the view',
            on: { click: () => this.store.select(selected ? null : handle.id) },
          },
          h('span', { class: 'swatch', attrs: { style: `background:#${handle.color.toString(16).padStart(6, '0')}` } }),
          icon(ICONS[handle.kind], 14),
          h('span', { class: 'label', text: `${handle.label}${state}` }),
          h('span', { class: 'type', text: KINDS[handle.kind] }),
        );
      }),
    );
    const { colliders, interactions } = this.store.furniture;
    this.footer.textContent = `${colliders.length} shapes · ${interactions.length} areas${this.store.selection === null ? '' : ' (1 selected)'}`;
    this.list.querySelector('.selected')?.scrollIntoView({ block: 'nearest' });
  }
}
