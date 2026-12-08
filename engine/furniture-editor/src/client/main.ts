import type { Furniture } from '@nox/formats';
import '@nox/editor-kit/base.css';
import './furniture.css';
import {
  ask,
  dockPanel,
  h,
  icon,
  menuBar,
  pill,
  request,
  setActive,
  split,
  statusBar,
  toolbar,
  toolButton,
  toolGroup,
  uploadFile,
  viewportBar,
} from '@nox/editor-kit';
import { guessCategory } from '@nox/building-editor/presets';
import { fitToBounds } from '../shapes';
import { Outliner } from './outliner';
import { Panel } from './panel';
import { FurnitureStore, newFurniture } from './store';
import { Viewport } from './viewport';

const API = '/__nox/furniture-items';
const FILES_API = '/__nox/furniture-files';
const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MODEL = /\.(glb|gltf)$/i;

const listItems = (): Promise<string[]> => request<string[]>(API);
const listFiles = (): Promise<string[]> => request<string[]>(FILES_API);
const fetchItem = async (name: string): Promise<Furniture> => (await request<{ value: Furniture }>(`${API}/${encodeURIComponent(name)}`)).value;

async function main(): Promise<void> {
  const root = document.getElementById('editor');
  if (root === null) throw new Error('Missing #editor element.');

  const names = await listItems();
  const first = new URLSearchParams(location.search).get('item') ?? names[0];
  const store = first === undefined ? new FurnitureStore('my-item', newFurniture('my-item')) : new FurnitureStore(first, await fetchItem(first));

  let files: string[] = await listFiles().catch(() => []);
  const viewport = new Viewport(store);
  const status = statusBar();
  const say = (text: string, bad = false): void => status.say(text, bad);

  const upload = async (file: File): Promise<string | null> => {
    const name = await uploadFile(FILES_API, file, say);
    if (name !== null) {
      files = await listFiles();
      panel.setFiles(files);
    }
    return name;
  };

  const panel = new Panel(store, viewport, { upload }, say);
  panel.setFiles(files);
  /** A new item fits itself to its model once it is loaded. */
  let fitOnLoad = false;
  viewport.onModel = (loaded) => {
    panel.setModelLoaded(loaded);
    if (!loaded || !fitOnLoad) return;
    fitOnLoad = false;
    const bounds = viewport.modelBounds();
    if (bounds === null) return;
    const fit = fitToBounds(bounds.min, bounds.max, store.furniture.modelOffset);
    store.action(() => Object.assign(store.furniture, fit));
    viewport.resetCamera();
  };

  let itemNames: readonly string[] = names;
  const picker = h('select', { class: 'doc-select', title: 'Open a catalog item' });
  const fillPicker = (list: readonly string[]): void => {
    itemNames = list;
    const all = list.includes(store.fileName) ? list : [store.fileName, ...list];
    picker.replaceChildren(...all.map((name) => h('option', { text: name, attrs: { value: name } })));
    picker.value = store.fileName;
  };
  fillPicker(names);

  const confirmDiscard = async (): Promise<boolean> => !store.dirty || (await ask('Discard unsaved changes?', false)) !== null;

  const open = async (name: string): Promise<void> => {
    if (!(await confirmDiscard())) {
      picker.value = store.fileName;
      return;
    }
    try {
      store.load(name, await fetchItem(name));
      picker.value = name;
      history.replaceState(null, '', `?item=${encodeURIComponent(name)}`);
      viewport.resetCamera();
      say(`Opened "${name}".`);
    } catch (error) {
      say(String(error), true);
    }
  };
  picker.addEventListener('change', () => void open(picker.value));

  const save = async (): Promise<void> => {
    if (store.issues().length > 0) {
      say('Fix the problems listed at the bottom of the panel first.', true);
      return;
    }
    try {
      await request(`${API}/${encodeURIComponent(store.fileName)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(store.furniture),
      });
      store.dirty = false;
      say(`Saved ${store.fileName}.furniture.json`);
      history.replaceState(null, '', `?item=${encodeURIComponent(store.fileName)}`);
      fillPicker(await listItems());
      refresh();
    } catch (error) {
      say(error instanceof Error ? error.message : String(error), true);
    }
  };

  const create = async (): Promise<void> => {
    const name = await ask('Name of the new item (lowercase letters and dashes), e.g. "reading-chair"', true);
    if (name === null) return;
    if (!NAME.test(name)) {
      say('Use lowercase letters, digits and dashes, e.g. "reading-chair".', true);
      return;
    }
    if (!(await confirmDiscard())) return;
    // A model of the same name in the folder is used right away.
    const model = files.find((file) => MODEL.test(file) && file.replace(MODEL, '') === name);
    const item = newFurniture(name, model ?? 'none.glb');
    Object.assign(item, guessCategory(name));
    fitOnLoad = model !== undefined;
    store.load(name, item);
    store.dirty = true;
    fillPicker(itemNames);
    say(`New item "${name}"${model === undefined ? ': choose its model in Details' : ` from ${model}`} (not saved yet).`);
  };

  const deleteSelection = (): void => {
    const id = store.selection;
    if (id === null) return;
    const item = store.furniture;
    const [kind, key = ''] = id.split(/:(.*)/s);
    if (kind === 'collider') store.action(() => item.colliders.splice(Number(key), 1));
    else if (kind === 'zone') store.action(() => (item.interactions = item.interactions.filter((zone) => zone.id !== key)));
    else if (kind === 'anchor') store.action(() => item.interactions.filter((zone) => zone.id === key).forEach((zone) => delete zone.anchor));
    else if (kind === 'light') store.action(() => delete item.light);
    else return;
    store.select(null);
  };

  const play = async (): Promise<void> => {
    if (store.dirty) await save();
    window.open('/', 'nox-game');
  };

  // --- Viewport tools ---------------------------------------------------------

  type Mode = 'translate' | 'rotate' | 'scale';
  const modeButtons = new Map<Mode, HTMLButtonElement>();
  const modeButton = (mode: Mode, iconName: 'move' | 'rotate' | 'scale', title: string): HTMLButtonElement => {
    const button = toolButton({ icon: iconName, title, onClick: () => viewport.setMode(mode) });
    modeButtons.set(mode, button);
    return button;
  };
  const snapButton = toolButton({ icon: 'grid', label: '0.05', title: 'Snap: 0.05 m, 15° (G)', onClick: () => viewport.toggleSnapping() });
  const showButton = (key: keyof Viewport['show'], iconName: 'sofa' | 'cube' | 'hand' | 'log', title: string): HTMLButtonElement => {
    const button = toolButton({
      icon: iconName,
      title,
      onClick: () => {
        viewport.show[key] = !viewport.show[key];
        button.classList.toggle('active', viewport.show[key]);
        viewport.refresh();
      },
    });
    button.classList.toggle('active', viewport.show[key]);
    return button;
  };
  const undoButton = toolButton({ icon: 'undo', title: 'Undo (Ctrl+Z)', onClick: () => store.undo() });
  const redoButton = toolButton({ icon: 'redo', title: 'Redo (Ctrl+Y)', onClick: () => store.redo() });
  const refreshTools = (): void => {
    setActive(modeButtons.values(), modeButtons.get(viewport.mode) ?? null);
    for (const [mode, button] of modeButtons) button.disabled = !viewport.canUseMode(mode);
    snapButton.classList.toggle('active', viewport.snapped);
    undoButton.disabled = !store.canUndo;
    redoButton.disabled = !store.canRedo;
  };
  viewport.onToolsChange = refreshTools;
  viewport.element.append(
    viewportBar(
      [
        pill({ icon: 'camera', label: 'Perspective', title: 'Back to the starting view', onClick: () => viewport.resetCamera() }),
        pill({ icon: 'focus', label: 'Focus', title: 'Look at the selection (F)', onClick: () => viewport.focusSelection() }),
      ],
      [
        toolGroup(
          modeButton('translate', 'move', 'Move (W)'),
          modeButton('rotate', 'rotate', 'Turn (E)'),
          modeButton('scale', 'scale', 'Resize (R): shapes, areas and the model'),
        ),
        toolGroup(snapButton),
        toolGroup(
          showButton('model', 'sofa', 'Show the model'),
          showButton('colliders', 'cube', 'Show the collision shapes'),
          showButton('zones', 'hand', 'Show the interaction areas'),
          showButton('labels', 'log', 'Show the prompts of the areas'),
        ),
      ],
    ),
    h('div', { class: 'viewport-keys', text: 'Click to select · Drag: orbit · Right drag: pan · W E R: tools · G: snap · F: focus · Del: delete · Esc: deselect' }),
  );

  // --- Menus, toolbar, panels ---------------------------------------------------

  const nothingSelected = (): boolean => store.selection === null;
  const menus = menuBar({
    icon: 'sofa',
    app: 'Furniture Editor',
    menus: [
      {
        label: 'File',
        items: () => [
          { label: 'New Item…', action: () => void create() },
          { label: 'Save Item', shortcut: 'Ctrl+S', action: () => void save() },
          null,
          ...itemNames.map((name) => ({ label: `Open “${name}”`, action: () => void open(name), disabled: () => name === store.fileName })),
          null,
          { label: 'Building Editor', action: () => location.assign('/editor/building') },
          { label: 'All Editors', action: () => location.assign('/editor') },
        ],
      },
      {
        label: 'Edit',
        items: [
          { label: 'Undo', shortcut: 'Ctrl+Z', action: () => store.undo(), disabled: () => !store.canUndo },
          { label: 'Redo', shortcut: 'Ctrl+Y', action: () => store.redo(), disabled: () => !store.canRedo },
          null,
          { label: 'Delete', shortcut: 'Del', action: deleteSelection, disabled: () => store.selection === null || store.selection === 'model' || store.selection === 'tester' },
          { label: 'Deselect', shortcut: 'Esc', action: () => store.select(null), disabled: nothingSelected },
        ],
      },
      {
        label: 'View',
        items: () => [
          { label: 'Focus Selection', shortcut: 'F', action: () => viewport.focusSelection(), disabled: nothingSelected },
          { label: 'Starting View', action: () => viewport.resetCamera() },
          null,
          { label: `${viewport.snapped ? 'Disable' : 'Enable'} Snapping`, shortcut: 'G', action: () => viewport.toggleSnapping() },
        ],
      },
      {
        label: 'Tools',
        items: [
          { label: 'Move', shortcut: 'W', action: () => viewport.setMode('translate') },
          { label: 'Turn', shortcut: 'E', action: () => viewport.setMode('rotate'), disabled: () => !viewport.canUseMode('rotate') },
          { label: 'Resize', shortcut: 'R', action: () => viewport.setMode('scale'), disabled: () => !viewport.canUseMode('scale') },
        ],
      },
      {
        label: 'Help',
        items: [
          { label: 'All Editors', action: () => location.assign('/editor') },
          { label: 'Scene Editor', action: () => location.assign('/editor/scene') },
        ],
      },
    ],
  });

  const top = toolbar(
    toolButton({ icon: 'save', title: 'Save (Ctrl+S)', onClick: () => void save() }),
    undoButton,
    redoButton,
    toolButton({ icon: 'plus', label: 'New Item', title: 'Create a catalog item', onClick: () => void create() }),
    h('label', { class: 'toolbar-field', title: 'Open a catalog item' }, icon('sofa', 14), picker),
    h('div', { class: 'toolbar-spacer' }),
    toolButton({ icon: 'play', label: 'Play', title: 'Save and open the game', variant: 'play', onClick: () => void play() }),
    h('div', { class: 'toolbar-spacer' }),
    toolButton({ icon: 'building', label: 'Building Editor', title: 'Place the item in a building', onClick: () => window.open('/editor/building', 'nox-building-editor') }),
  );

  const outliner = new Outliner(store);
  const details = dockPanel({ title: 'Details', icon: 'component', class: 'details', body: panel.element });
  const side = split({ direction: 'column', first: outliner.element, second: details, fixed: 'first', size: 200, min: 100, id: 'furniture-outliner' });
  const workspace = split({ direction: 'row', first: viewport.element, second: side.element, fixed: 'second', size: 390, min: 260, id: 'furniture-side' });

  const refresh = (): void => {
    menus.setDocument(store.fileName, store.dirty);
    document.title = `${store.dirty ? '• ' : ''}Furniture editor`;
    const item = store.furniture;
    const issues = store.issues().length;
    status.setInfo(
      `${item.category} · ${item.footprint[0]} × ${item.footprint[1]} × ${item.height} m · ${item.collision ? `${Math.max(item.colliders.length, 1)} solid shape${item.colliders.length > 1 ? 's' : ''}` : 'not solid'} · ${
        item.interactions.length} area${item.interactions.length === 1 ? '' : 's'} · ${issues === 0 ? 'Valid' : `${issues} problem${issues === 1 ? '' : 's'}`} · ${store.dirty ? 'Unsaved changes' : 'Saved'}`,
    );
    refreshTools();
  };
  store.subscribe(refresh);
  window.addEventListener('keydown', (event) => {
    const typing = event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLSelectElement;
    if ((event.ctrlKey || event.metaKey) && event.code === 'KeyS') {
      event.preventDefault();
      void save();
    } else if ((event.ctrlKey || event.metaKey) && !typing && event.code === 'KeyZ') {
      event.preventDefault();
      if (event.shiftKey) store.redo();
      else store.undo();
    } else if ((event.ctrlKey || event.metaKey) && !typing && event.code === 'KeyY') {
      event.preventDefault();
      store.redo();
    } else if (!typing && (event.code === 'Delete' || event.code === 'Backspace')) {
      deleteSelection();
    }
  });
  window.addEventListener('beforeunload', (event) => {
    if (store.dirty) event.preventDefault();
  });

  root.replaceChildren(menus.element, top, h('main', { class: 'workspace' }, workspace.element), status.element);
  refresh();
}

main().catch((error: unknown) => {
  document.body.textContent = `Furniture editor failed to start: ${error instanceof Error ? error.message : String(error)}`;
});
