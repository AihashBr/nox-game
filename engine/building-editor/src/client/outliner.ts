import { dockPanel, h, icon, type IconName } from '@nox/editor-kit';
import { sameSelection, type BuildingStore, type Selection } from './store';

/**
 * The outliner: the levels of the building (click one to edit it) and, for each, its walls,
 * rooms, furniture, stairs and roofs (click to select).
 */
export class BuildingOutliner {
  readonly element: HTMLElement;
  private readonly list = h('div', { class: 'tree' });
  private readonly footer = h('footer', { class: 'dock-footer' });
  private readonly folded = new Set<string>();

  constructor(private readonly store: BuildingStore) {
    this.element = dockPanel({
      title: 'Outliner',
      icon: 'building',
      class: 'outliner',
      body: h('div', { class: 'outliner-body' }, h('div', { class: 'list-header' }, h('span', { text: 'Item Label' }), h('span', { text: 'Type' })), this.list),
      footer: this.footer,
    });
    store.subscribe(() => this.render());
    this.render();
  }

  render(): void {
    const { building } = this.store;
    const rows: HTMLElement[] = [];
    let total = 0;
    building.floors.forEach((level, index) => {
      const current = index === this.store.level;
      const id = `level:${index}`;
      const open = current && !this.folded.has(id);
      rows.push(
        h(
          'div',
          {
            class: `list-row folder${current ? ' current' : ''}`,
            title: current ? 'The level being edited' : 'Edit this level',
            on: {
              click: () => {
                if (!current) this.store.setLevel(index);
                else if (this.folded.has(id)) this.folded.delete(id);
                else this.folded.add(id);
                this.render();
              },
            },
          },
          h('span', { class: 'twisty', text: open ? '▾' : '▸' }),
          icon('layers', 14),
          h('span', { class: 'label', text: index === 0 ? 'Ground level' : `Level ${index}` }),
          h('span', { class: 'count', text: `${level.elevation} m` }),
        ),
      );
      total += level.walls.length + level.rooms.length + level.furniture.length + level.stairs.length + level.roofs.length;
      if (!open) return;
      const group = (key: string, label: string, iconName: IconName, entries: [Selection, string, string][]): void => {
        if (entries.length === 0) return;
        const groupId = `${id}:${key}`;
        const shown = !this.folded.has(groupId);
        rows.push(
          h(
            'div',
            {
              class: 'list-row folder',
              attrs: { style: 'padding-left:26px' },
              on: {
                click: () => {
                  if (shown) this.folded.add(groupId);
                  else this.folded.delete(groupId);
                  this.render();
                },
              },
            },
            h('span', { class: 'twisty', text: shown ? '▾' : '▸' }),
            icon('folder', 14),
            h('span', { class: 'label', text: label }),
            h('span', { class: 'count', text: String(entries.length) }),
          ),
        );
        if (!shown) return;
        for (const [selection, name, kind] of entries) {
          const selected = sameSelection(selection, this.store.selection);
          rows.push(
            h(
              'div',
              { class: `list-row${selected ? ' selected' : ''}`, attrs: { style: 'padding-left:42px' }, on: { click: () => this.store.select(selected ? null : selection) } },
              icon(iconName, 14),
              h('span', { class: 'label', text: name }),
              h('span', { class: 'type', text: kind }),
            ),
          );
        }
      };
      group('rooms', 'Rooms', 'room', level.rooms.map((room, i) => [{ kind: 'room', level: index, index: i }, room.name === '' ? room.id : room.name, 'Room']));
      group('walls', 'Walls', 'wall', level.walls.map((wall, i) => [{ kind: 'wall', level: index, index: i }, wall.id, wall.openings.length === 0 ? 'Wall' : `${wall.openings.length} openings`]));
      group('furniture', 'Furniture', 'sofa', level.furniture.map((item, i) => [{ kind: 'furniture', level: index, index: i }, this.store.catalog.get(item.item)?.name ?? item.item, 'Item']));
      group('stairs', 'Stairs', 'stairs', level.stairs.map((_item, i) => [{ kind: 'stairs', level: index, index: i }, `Stairs ${i + 1}`, 'Stairs']));
      group('roofs', 'Roofs', 'roof', level.roofs.map((roof, i) => [{ kind: 'roof', level: index, index: i }, `Roof ${i + 1}`, roof.type]));
    });
    this.list.replaceChildren(...rows);
    this.footer.textContent = `${building.floors.length} level${building.floors.length === 1 ? '' : 's'} · ${total} parts · ${Object.keys(building.materials).length} materials`;
    this.list.querySelector('.selected')?.scrollIntoView({ block: 'nearest' });
  }
}
