import type { SceneObject } from '@nox/formats';
import type { Registry } from '@nox/framework';
import { h } from './dom';
import type { EditorStore } from './store';

const DRAG_TYPE = 'application/x-nox-object';

/**
 * Left panel: objects organized in folders (folders are only for organization; they do not
 * move objects), plus the palette of object types to add.
 */
export class Explorer {
  readonly element: HTMLElement;
  private readonly tree: HTMLDivElement;
  private readonly collapsed = new Set<string>();

  constructor(
    private readonly store: EditorStore,
    private readonly registry: Registry,
    private readonly addObject: (type: string) => void,
  ) {
    this.tree = h('div', { class: 'tree' });
    const palette = h(
      'div',
      { class: 'palette' },
      ...registry.objectTypes.map((type) =>
        h('button', {
          class: 'palette-item',
          text: type.name,
          title: `Add "${type.name}" at the center of the view`,
          on: { click: () => addObject(type.name) },
        }),
      ),
    );

    this.element = h(
      'aside',
      { class: 'panel explorer' },
      h(
        'header',
        { class: 'panel-header' },
        h('span', {}, h('a', { class: 'back', text: '← Editors', title: 'All editors', attrs: { href: '/editor' } }), ' · Scene'),
        h('button', { class: 'icon', text: '+ Folder', title: 'New folder', on: { click: () => this.newFolder() } }),
      ),
      this.tree,
      h('header', { class: 'panel-header' }, h('span', { text: 'Add object' })),
      palette,
    );

    store.subscribe((change) => {
      if (change.kind !== 'status' && change.kind !== 'transform') this.render();
    });
    this.render();
  }

  private render(): void {
    const rows: HTMLElement[] = [this.folderRow('', 'Scene root', 0)];
    if (!this.collapsed.has('')) {
      for (const path of this.store.folderPaths) {
        const depth = path.split('/').length;
        if (this.isHidden(path)) continue;
        rows.push(this.folderRow(path, path.split('/').at(-1) ?? path, depth));
      }
    }
    this.tree.replaceChildren(...rows);
  }

  private isHidden(path: string): boolean {
    if (this.collapsed.has('')) return true;
    const parts = path.split('/');
    for (let index = 1; index < parts.length; index += 1) {
      if (this.collapsed.has(parts.slice(0, index).join('/'))) return true;
    }
    return false;
  }

  private folderRow(path: string, label: string, depth: number): HTMLElement {
    const objects = this.store.scene.objects.filter((object) => (object.folder ?? '') === path);
    const open = !this.collapsed.has(path);
    const isCurrent = this.store.selected === null && this.store.currentFolder === path;

    const header = h(
      'div',
      {
        class: `row folder${isCurrent ? ' current' : ''}`,
        attrs: { style: `padding-left:${depth * 14 + 6}px` },
        on: {
          click: () => {
            this.store.currentFolder = path;
            this.store.select(null);
          },
          dragover: (event) => {
            event.preventDefault();
            header.classList.add('drop');
          },
          dragleave: () => header.classList.remove('drop'),
          drop: (event) => {
            event.preventDefault();
            header.classList.remove('drop');
            const index = Number(event.dataTransfer?.getData(DRAG_TYPE));
            const object = this.store.scene.objects[index];
            if (object !== undefined) this.moveToFolder(object, path);
          },
        },
      },
      h('span', {
        class: 'twisty',
        text: open ? '▾' : '▸',
        on: {
          click: (event) => {
            event.stopPropagation();
            if (open) this.collapsed.add(path);
            else this.collapsed.delete(path);
            this.render();
          },
        },
      }),
      h('span', { class: 'label', text: `${path === '' ? '◆' : '📁'} ${label}` }),
      h('span', { class: 'count', text: String(objects.length) }),
      path === ''
        ? null
        : h('button', {
            class: 'icon small',
            text: '✕',
            title: 'Delete folder (its objects move to the parent folder)',
            on: {
              click: (event) => {
                event.stopPropagation();
                this.deleteFolder(path);
              },
            },
          }),
    );

    const items = open ? objects.map((object) => this.objectRow(object, depth + 1)) : [];
    return h('div', {}, header, ...items);
  }

  private objectRow(object: SceneObject, depth: number): HTMLElement {
    const selected = this.store.selected === object;
    const index = this.store.scene.objects.indexOf(object);
    const extra = object.children.length > 0 ? ` (+${object.children.length})` : '';
    return h(
      'div',
      {
        class: `row object${selected ? ' selected' : ''}`,
        attrs: { draggable: 'true', style: `padding-left:${depth * 14 + 20}px` },
        title: `${object.type}${object.components.length > 0 ? ` · ${object.components.map((c) => c.type).join(', ')}` : ''}`,
        on: {
          click: () => this.store.select(object),
          dragstart: (event) => event.dataTransfer?.setData(DRAG_TYPE, String(index)),
        },
      },
      h('span', { class: 'label', text: `${object.name ?? object.type}${extra}` }),
      h('span', { class: 'type', text: object.type }),
    );
  }

  private newFolder(): void {
    const parent = this.store.currentFolder;
    const name = window.prompt(parent === '' ? 'Folder name' : `New folder inside "${parent}"`);
    if (name === null || name.trim() === '') return;
    const clean = name.trim().replaceAll('/', '-');
    const path = parent === '' ? clean : `${parent}/${clean}`;
    if (this.store.folderPaths.includes(path)) return;
    this.store.commit(() => {
      this.store.scene.folders.push(path);
      this.store.currentFolder = path;
    });
  }

  private deleteFolder(path: string): void {
    const parent = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    const inside = (folder: string | undefined): boolean =>
      folder !== undefined && (folder === path || folder.startsWith(`${path}/`));
    this.store.commit(() => {
      const { scene } = this.store;
      scene.folders = scene.folders.filter((folder) => !inside(folder));
      for (const object of scene.objects) {
        if (!inside(object.folder)) continue;
        if (parent === '') delete object.folder;
        else object.folder = parent;
      }
      this.store.currentFolder = parent;
    });
  }

  private moveToFolder(object: SceneObject, path: string): void {
    if ((object.folder ?? '') === path) return;
    this.store.commit(() => {
      if (path === '') delete object.folder;
      else object.folder = path;
    });
  }
}
