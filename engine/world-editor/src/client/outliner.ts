import { dockPanel, h, icon, type IconName } from '@nox/editor-kit';
import { sameSelection, type Selection, type WorldStore } from './store';

/** The outliner: the parts of the world (terrain, layers, foliage, water, sky, time); click to edit one. */
export class WorldOutliner {
  readonly element: HTMLElement;
  private readonly list = h('div', { class: 'tree' });
  private readonly footer = h('footer', { class: 'dock-footer' });
  private readonly folded = new Set<string>();

  constructor(private readonly store: WorldStore) {
    this.element = dockPanel({
      title: 'Outliner',
      icon: 'scene',
      class: 'outliner',
      body: h('div', { class: 'outliner-body' }, h('div', { class: 'list-header' }, h('span', { text: 'Item Label' }), h('span', { text: 'Type' })), this.list),
      footer: this.footer,
    });
    store.subscribe((source, change) => {
      if (source === 'stroke' || (source === 'edit' && !change.json && change.scatter === null)) return;
      this.render();
    });
    this.render();
  }

  render(): void {
    const { store } = this;
    const { world } = store;
    const row = (selection: Selection, iconName: IconName, label: string, type: string, indent: number): HTMLElement =>
      h(
        'div',
        {
          class: `list-row${sameSelection(store.selection, selection) ? ' selected' : ''}`,
          attrs: { style: `padding-left:${indent}px` },
          on: { click: () => store.select(selection) },
        },
        h('span', { class: 'twisty' }),
        icon(iconName, 14),
        h('span', { class: 'label', text: label }),
        h('span', { class: 'type', text: type }),
      );
    const folder = (id: string, iconName: IconName, label: string, count: number, children: () => HTMLElement[]): HTMLElement[] => {
      const open = !this.folded.has(id);
      const head = h(
        'div',
        {
          class: 'list-row folder',
          attrs: { style: 'padding-left:10px' },
          on: {
            click: () => {
              if (open) this.folded.add(id);
              else this.folded.delete(id);
              this.render();
            },
          },
        },
        h('span', { class: 'twisty', text: open ? '▾' : '▸' }),
        icon(iconName, 14),
        h('span', { class: 'label', text: label }),
        h('span', { class: 'count', text: String(count) }),
      );
      return open ? [head, ...children()] : [head];
    };
    const instances = store.scatter.reduce((sum, list) => sum + list.length / 4, 0);
    this.list.replaceChildren(
      row({ kind: 'terrain' }, 'mountain', world.name, `${world.terrain.size} m`, 10),
      ...folder('layers', 'paint', 'Layers', world.terrain.layers.length, () =>
        world.terrain.layers.map((layer, index) => row({ kind: 'layer', index }, 'image', layer.name, index === store.layer ? 'painting' : layer.auto === undefined ? 'layer' : 'auto', 26)),
      ),
      ...folder('foliage', 'tree', 'Foliage', world.foliage.length, () =>
        world.foliage.map((type, index) => row({ kind: 'foliage', index }, store.activeFoliage.has(type.id) ? 'brush' : 'tree', type.name, ((store.scatter[index]?.length ?? 0) / 4).toLocaleString('en'), 26)),
      ),
      row({ kind: 'water' }, 'water', 'Water', world.water.enabled ? `${world.water.level} m` : 'off', 10),
      row({ kind: 'atmosphere' }, 'sun', 'Atmosphere', 'sky', 10),
      row({ kind: 'clouds' }, 'cloud', 'Clouds', world.clouds.enabled ? world.clouds.quality : 'off', 10),
      row({ kind: 'time' }, 'clock', 'Time of Day', world.time.fixed ? 'fixed' : 'cycle', 10),
    );
    this.footer.textContent = `${world.terrain.layers.length} layers · ${world.foliage.length} foliage types · ${instances.toLocaleString('en')} instances`;
  }
}
