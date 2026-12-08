import type { Registry } from '@nox/framework';
import { dockPanel, icon, type IconName } from '@nox/editor-kit';
import { h } from './dom';

/** Drag data of an object type tile: the type's name. The viewport accepts it. */
export const TYPE_DRAG = 'application/x-nox-object-type';

type Source = 'objects' | 'components' | 'scenes' | 'vehicles';

export interface ContentActions {
  /** Adds an object of this type at the center of the view. */
  addObject(type: string): void;
  /** Adds a component to the selected object. */
  addComponent(type: string): void;
  openScene(name: string): void;
  /** Scene names (they change when scenes are created). */
  scenes(): readonly string[];
}

interface Tile {
  name: string;
  icon: IconName;
  hint: string;
  activate: () => void;
  drag?: string;
}

/**
 * The Content Browser: what the game project offers (object types, components, scenes, vehicles)
 * as tiles. Click an object type to add it, or drag it into the view to drop it where you want.
 */
export class ContentBrowser {
  readonly element: HTMLElement;
  private source: Source = 'objects';
  private readonly sources: HTMLDivElement;
  private readonly grid: HTMLDivElement;
  private readonly path: HTMLElement;
  private readonly search: HTMLInputElement;

  constructor(
    private readonly registry: Registry,
    private readonly actions: ContentActions,
  ) {
    this.sources = h('div', { class: 'content-sources' });
    this.grid = h('div', { class: 'content-grid' });
    this.path = h('span', { class: 'content-path' });
    this.search = h('input', { attrs: { type: 'search', placeholder: 'Search…' }, on: { input: () => this.renderGrid() } });
    this.element = dockPanel({
      title: 'Content Browser',
      icon: 'drawer',
      class: 'content-browser',
      body: h(
        'div',
        { class: 'content' },
        this.sources,
        h(
          'div',
          { class: 'content-main' },
          h('div', { class: 'content-bar' }, icon('folder', 14), this.path, h('div', { class: 'dock-search' }, icon('search', 14), this.search)),
          this.grid,
        ),
      ),
    });
    this.render();
  }

  /** Re-reads the lists (after a scene was created). */
  render(): void {
    const sources: [Source, string, IconName, number][] = [
      ['objects', 'Objects', 'cube', this.registry.objectTypes.length],
      ['components', 'Components', 'component', this.registry.componentTypes.length],
      ['scenes', 'Scenes', 'scene', this.actions.scenes().length],
      ['vehicles', 'Vehicles', 'car', this.registry.vehicleNames.length],
    ];
    this.sources.replaceChildren(
      h('div', { class: 'list-header' }, h('span', { text: 'Game' })),
      ...sources.map(([source, label, iconName, count]) =>
        h(
          'div',
          {
            class: `list-row${source === this.source ? ' selected' : ''}`,
            on: {
              click: () => {
                this.source = source;
                this.render();
              },
            },
          },
          icon('folder', 14),
          h('span', { class: 'label', text: label }),
          h('span', { class: 'count', text: String(count) }),
          icon(iconName, 12),
        ),
      ),
    );
    this.renderGrid();
  }

  private renderGrid(): void {
    const label = { objects: 'Objects', components: 'Components', scenes: 'Scenes', vehicles: 'Vehicles' }[this.source];
    this.path.textContent = `Game › ${label}`;
    const query = this.search.value.trim().toLowerCase();
    const tiles = this.tiles().filter((tile) => tile.name.toLowerCase().includes(query));
    this.grid.replaceChildren(
      ...tiles.map((tile) =>
        h(
          'button',
          {
            class: 'tile',
            title: tile.hint,
            attrs: tile.drag === undefined ? {} : { draggable: 'true' },
            on: {
              click: tile.activate,
              dragstart: (event) => {
                if (tile.drag === undefined || event.dataTransfer === null) return;
                event.dataTransfer.setData(TYPE_DRAG, tile.drag);
                event.dataTransfer.effectAllowed = 'copy';
              },
            },
          },
          h('span', { class: `tile-thumb ${this.source}` }, icon(tile.icon, 30)),
          h('span', { class: 'tile-name', text: tile.name }),
          h('span', { class: 'tile-kind', text: label.slice(0, -1) }),
        ),
      ),
    );
    if (tiles.length === 0) this.grid.append(h('p', { class: 'hint', text: 'Nothing here.' }));
  }

  private tiles(): Tile[] {
    switch (this.source) {
      case 'objects':
        return this.registry.objectTypes.map((type) => ({
          name: type.name,
          icon: 'cube',
          hint: `Click to add "${type.name}" at the center of the view, or drag it into the view.`,
          activate: () => this.actions.addObject(type.name),
          drag: type.name,
        }));
      case 'components':
        return this.registry.componentTypes.map((type) => ({
          name: type.name,
          icon: 'component',
          hint: `Click to add "${type.name}" to the selected object.`,
          activate: () => this.actions.addComponent(type.name),
        }));
      case 'scenes':
        return this.actions.scenes().map((name) => ({
          name,
          icon: 'scene',
          hint: `Open the scene "${name}".`,
          activate: () => this.actions.openScene(name),
        }));
      case 'vehicles':
        return this.registry.vehicleNames.map((name) => ({
          name,
          icon: 'car',
          hint: `Edit "${name}" in the vehicle editor. Use it in a scene with a "vehicle" component.`,
          activate: () => location.assign(`/editor/vehicle?vehicle=${encodeURIComponent(name)}`),
        }));
    }
  }
}
