import type { SceneObject } from '@nox/formats';
import { dockPanel, icon, toolButton, type IconName } from '@nox/editor-kit';
import { h } from './dom';
import type { EditorStore } from './store';

/** Drag data of an outliner row: the object's index in the scene. */
const DRAG_TYPE = 'application/x-nox-object';

/** Icon of an object in the lists: vehicles and characters get their own. */
export function objectIcon(object: SceneObject): IconName {
  if (object.components.some((component) => component.type === 'vehicle')) return 'car';
  if (object.components.some((component) => component.type === 'character' || component.type === 'npc')) return 'person';
  return 'cube';
}

/**
 * The Outliner: the scene's objects grouped in folders (folders only organize; they do not move
 * objects), with a search filter. Drag a row onto a folder to move it there.
 */
export class Explorer {
  readonly element: HTMLElement;
  private readonly tree: HTMLDivElement;
  private readonly footer: HTMLElement;
  private readonly search: HTMLInputElement;
  private readonly collapsed = new Set<string>();

  constructor(private readonly store: EditorStore) {
    this.tree = h('div', { class: 'tree' });
    this.footer = h('footer', { class: 'dock-footer' });
    this.search = h('input', {
      attrs: { type: 'search', placeholder: 'Search…' },
      on: { input: () => this.render() },
    });

    this.element = dockPanel({
      title: 'Outliner',
      icon: 'scene',
      class: 'outliner',
      tools: [toolButton({ icon: 'folder', label: 'Folder', title: 'New folder', onClick: () => this.newFolder() })],
      body: h(
        'div',
        { class: 'outliner-body' },
        h('div', { class: 'dock-search' }, icon('search', 14), this.search),
        h('div', { class: 'list-header' }, h('span', { text: 'Item Label' }), h('span', { text: 'Type' })),
        this.tree,
      ),
      footer: this.footer,
    });

    store.subscribe((change) => {
      if (change.kind !== 'status' && change.kind !== 'transform') this.render();
    });
    this.render();
  }

  private render(): void {
    const { objects } = this.store.scene;
    const query = this.search.value.trim().toLowerCase();
    if (query !== '') {
      const matches = objects.filter((object) =>
        `${object.name ?? ''} ${object.type} ${object.folder ?? ''}`.toLowerCase().includes(query),
      );
      this.tree.replaceChildren(...matches.map((object) => this.objectRow(object, 0, true)));
    } else {
      const rows: HTMLElement[] = [...this.folderRows('', 'Scene root', 0)];
      for (const path of this.store.folderPaths) {
        if (this.isHidden(path)) continue;
        rows.push(...this.folderRows(path, path.split('/').at(-1) ?? path, path.split('/').length));
      }
      this.tree.replaceChildren(...rows);
    }
    const count = objects.length;
    const selected = this.store.selected === null ? '' : ' (1 selected)';
    this.footer.textContent = `${count} object${count === 1 ? '' : 's'}${selected}`;
    this.tree.querySelector('.selected')?.scrollIntoView({ block: 'nearest' });
  }

  private isHidden(path: string): boolean {
    if (this.collapsed.has('')) return true;
    const parts = path.split('/');
    for (let index = 1; index < parts.length; index += 1) {
      if (this.collapsed.has(parts.slice(0, index).join('/'))) return true;
    }
    return false;
  }

  /** A folder's row followed by its objects' rows (when open). */
  private folderRows(path: string, label: string, depth: number): HTMLElement[] {
    const objects = this.store.scene.objects.filter((object) => (object.folder ?? '') === path);
    const open = !this.collapsed.has(path);
    const isCurrent = this.store.selected === null && this.store.currentFolder === path;

    const row = h(
      'div',
      {
        class: `list-row folder${isCurrent ? ' current' : ''}`,
        attrs: { style: `padding-left:${depth * 14 + 6}px` },
        title: path === '' ? 'Objects without a folder. Click to add new objects here.' : `Folder "${path}". Click to add new objects here.`,
        on: {
          click: () => {
            this.store.currentFolder = path;
            this.store.select(null);
          },
          dragover: (event) => {
            if (!event.dataTransfer?.types.includes(DRAG_TYPE)) return;
            event.preventDefault();
            row.classList.add('drop');
          },
          dragleave: () => row.classList.remove('drop'),
          drop: (event) => {
            event.preventDefault();
            row.classList.remove('drop');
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
      icon(path === '' ? 'scene' : 'folder', 14),
      h('span', { class: 'label', text: label }),
      h('span', { class: 'count', text: String(objects.length) }),
      path === ''
        ? null
        : h('button', {
            class: 'icon small row-action',
            title: 'Delete folder (its objects move to the parent folder)',
            on: {
              click: (event) => {
                event.stopPropagation();
                this.deleteFolder(path);
              },
            },
          }, icon('close', 12)),
    );

    const items = open ? objects.map((object) => this.objectRow(object, depth + 1, false)) : [];
    return [row, ...items];
  }

  private objectRow(object: SceneObject, depth: number, showFolder: boolean): HTMLElement {
    const selected = this.store.selected === object;
    const index = this.store.scene.objects.indexOf(object);
    const extra = object.children.length > 0 ? ` (+${object.children.length})` : '';
    const components = object.components.map((component) => component.type).join(', ');
    return h(
      'div',
      {
        class: `list-row object${selected ? ' selected' : ''}`,
        attrs: { draggable: 'true', style: `padding-left:${depth * 14 + 20}px` },
        title: `${object.type}${components === '' ? '' : ` · ${components}`}`,
        on: {
          click: () => this.store.select(object),
          dragstart: (event) => event.dataTransfer?.setData(DRAG_TYPE, String(index)),
        },
      },
      icon(objectIcon(object), 14),
      h('span', { class: 'label', text: `${object.name ?? object.type}${extra}` }),
      h('span', { class: 'type', text: showFolder && object.folder !== undefined ? `${object.folder} · ${object.type}` : object.type }),
    );
  }

  newFolder(): void {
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
