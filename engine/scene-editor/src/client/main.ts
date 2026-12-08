import { Registry } from '@nox/framework';
import { compactScene, type Scene, type SceneObject, type Vec3 } from '@nox/formats';
import {
  icon,
  menuBar,
  pill,
  setActive,
  split,
  statusBar,
  toolbar,
  toolButton,
  toolGroup,
  toolSeparator,
  viewportBar,
} from '@nox/editor-kit';
import '@nox/editor-kit/base.css';
import { ContentBrowser, TYPE_DRAG } from './content';
import { h } from './dom';
import './editor.css';
import { Explorer } from './explorer';
import { Inspector } from './inspector';
import { EditorStore, emptyScene } from './store';
import { Viewport, type GizmoMode } from './viewport';

const API = '/__nox/scenes';
const SCENE_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const body: unknown = await response.json();
  if (!response.ok) {
    const message =
      typeof body === 'object' && body !== null && 'error' in body ? String(body.error) : response.statusText;
    throw new Error(message);
  }
  return body as T;
}

const listScenes = (): Promise<string[]> => request<string[]>(API);
const fetchScene = async (name: string): Promise<Scene> =>
  (await request<{ scene: Scene }>(`${API}/${encodeURIComponent(name)}`)).scene;
const saveScene = (name: string, scene: Scene): Promise<unknown> =>
  request(`${API}/${encodeURIComponent(name)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(compactScene(scene)),
  });

async function main(): Promise<void> {
  const root = document.getElementById('editor');
  if (root === null) throw new Error('Missing #editor element.');

  const registry = await Registry.load({ scenes: false });
  const scenes = await listScenes();
  const initialName = new URLSearchParams(location.search).get('scene') ?? scenes[0] ?? 'main';
  const initialScene = scenes.includes(initialName) ? await fetchScene(initialName) : emptyScene();

  const store = new EditorStore(initialName, initialScene);
  const viewport = new Viewport(store, registry);
  const inspector = new Inspector(store, registry, viewport);

  const addObject = (type: string, position: Vec3 = viewport.groundPointAtCenter()): void => {
    const object: SceneObject = {
      type,
      name: type,
      position,
      properties: {},
      components: [],
      children: [],
    };
    if (store.currentFolder !== '') object.folder = store.currentFolder;
    store.commit(() => store.scene.objects.push(object));
    store.select(object);
  };
  const explorer = new Explorer(store);

  const addComponent = (type: string): void => {
    const object = store.selected;
    if (object === null) {
      store.setStatus(`Select an object first, then click "${type}" to add the component.`);
      return;
    }
    if (object.components.some((component) => component.type === type)) {
      store.setStatus(`"${object.name ?? object.type}" already has a "${type}" component.`);
      return;
    }
    store.commit(() => object.components.push({ type, properties: {} }), { kind: 'object', object });
  };

  let sceneNames = scenes;
  const content = new ContentBrowser(registry, {
    addObject,
    addComponent,
    openScene: (name) => void openScene(name),
    scenes: () => sceneNames,
  });

  // --- Scene files ------------------------------------------------------------

  const sceneSelect = h('select', { title: 'Open scene' });
  const fillScenes = (names: string[]): void => {
    sceneNames = names;
    const all = names.includes(store.sceneName) ? names : [...names, store.sceneName].sort();
    sceneSelect.replaceChildren(
      ...all.map((name) => {
        const option = h('option', { text: name, attrs: { value: name } });
        option.selected = name === store.sceneName;
        return option;
      }),
    );
    content.render();
  };

  const confirmDiscard = (): boolean => !store.dirty || window.confirm('Discard unsaved changes?');

  const openScene = async (name: string): Promise<void> => {
    if (name === store.sceneName && !store.dirty) return;
    if (!confirmDiscard()) {
      sceneSelect.value = store.sceneName;
      return;
    }
    try {
      store.load(name, await fetchScene(name));
      viewport.resetCamera();
      history.replaceState(null, '', `?scene=${encodeURIComponent(name)}`);
      fillScenes(sceneNames);
      store.setStatus(`Opened "${name}".`);
    } catch (error: unknown) {
      store.setStatus(error instanceof Error ? error.message : String(error));
    }
  };
  sceneSelect.addEventListener('change', () => void openScene(sceneSelect.value));

  const save = async (): Promise<void> => {
    try {
      await saveScene(store.sceneName, store.scene);
      store.dirty = false;
      fillScenes(await listScenes());
      store.setStatus(`Saved src/game/scenes/${store.sceneName}/index.json`);
    } catch (error: unknown) {
      store.setStatus(`Save failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const newScene = async (): Promise<void> => {
    if (!confirmDiscard()) return;
    const name = window.prompt('Scene name (lowercase, digits and dashes, e.g. "level-2")');
    if (name === null) return;
    if (!SCENE_NAME.test(name)) {
      store.setStatus('Invalid scene name. Use lowercase letters, digits and dashes.');
      return;
    }
    store.load(name, emptyScene());
    viewport.resetCamera();
    await save();
    history.replaceState(null, '', `?scene=${encodeURIComponent(name)}`);
  };

  const play = async (): Promise<void> => {
    if (store.dirty) await save();
    window.open(`/?scene=${encodeURIComponent(store.sceneName)}`, 'nox-game');
  };

  const useViewAsCamera = (): void => {
    const view = viewport.currentView();
    store.commit(() => {
      store.scene.camera.position = view.position;
      store.scene.camera.lookAt = view.lookAt;
    });
    store.setStatus('The start camera now uses the current view.');
  };

  // --- Transform tools ----------------------------------------------------------

  const modeButtons = new Map<GizmoMode, HTMLButtonElement>();
  const setMode = (mode: GizmoMode): void => {
    viewport.setMode(mode);
    setActive(modeButtons.values(), modeButtons.get(mode) ?? null);
  };
  const modeButton = (mode: GizmoMode, iconName: 'move' | 'rotate' | 'scale', key: string): HTMLButtonElement => {
    const button = toolButton({ icon: iconName, title: `${iconName[0]?.toUpperCase() ?? ''}${iconName.slice(1)} (${key})`, onClick: () => setMode(mode) });
    modeButtons.set(mode, button);
    return button;
  };
  const snapButton = toolButton({ icon: 'grid', label: '0.25', title: 'Snap to grid: 0.25 m, 15°, 0.1 (G)', onClick: () => toggleSnap() });
  const toggleSnap = (): void => {
    snapButton.classList.toggle('active', viewport.toggleSnapping());
  };

  viewport.element.append(
    viewportBar(
      [
        pill({ icon: 'camera', label: 'Perspective', title: 'Back to the start camera of the scene', onClick: () => viewport.resetCamera() }),
        pill({ icon: 'focus', label: 'Focus', title: 'Look at the selected object (F)', onClick: () => viewport.focusSelection() }),
      ],
      [toolGroup(modeButton('translate', 'move', 'W'), modeButton('rotate', 'rotate', 'E'), modeButton('scale', 'scale', 'R')), toolGroup(snapButton)],
    ),
    h('div', { class: 'viewport-keys', text: 'Click: select · Drag: orbit · Right drag: pan · Wheel: zoom · W E R: tools · F: focus' }),
  );
  setMode('translate');

  // Drop object types from the Content Browser where they should go.
  viewport.element.addEventListener('dragover', (event) => {
    if (!event.dataTransfer?.types.includes(TYPE_DRAG)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  });
  viewport.element.addEventListener('drop', (event) => {
    const type = event.dataTransfer?.getData(TYPE_DRAG) ?? '';
    if (type === '') return;
    event.preventDefault();
    addObject(type, viewport.groundPointAt(event.clientX, event.clientY));
  });

  // --- Menus, toolbar, panels ---------------------------------------------------

  const duplicateSelected = (): void => {
    if (store.selected !== null) inspector.duplicate(store.selected);
  };
  const deleteSelected = (): void => {
    if (store.selected !== null) inspector.remove(store.selected);
  };
  const nothingSelected = (): boolean => store.selected === null;

  const menus = menuBar({
    app: 'Scene Editor',
    menus: [
      {
        label: 'File',
        items: () => [
          { label: 'New Scene…', action: () => void newScene() },
          { label: 'Save Scene', shortcut: 'Ctrl+S', action: () => void save() },
          null,
          ...sceneNames.map((name) => ({ label: `Open “${name}”`, action: () => void openScene(name), disabled: () => name === store.sceneName })),
          null,
          { label: 'All Editors', action: () => location.assign('/editor') },
        ],
      },
      {
        label: 'Edit',
        items: [
          { label: 'Undo', shortcut: 'Ctrl+Z', action: () => store.undo(), disabled: () => !store.canUndo },
          { label: 'Redo', shortcut: 'Ctrl+Shift+Z', action: () => store.redo(), disabled: () => !store.canRedo },
          null,
          { label: 'Duplicate', shortcut: 'Ctrl+D', action: duplicateSelected, disabled: nothingSelected },
          { label: 'Delete', shortcut: 'Del', action: deleteSelected, disabled: nothingSelected },
          { label: 'Deselect', shortcut: 'Esc', action: () => store.select(null), disabled: nothingSelected },
          null,
          { label: 'New Folder…', action: () => explorer.newFolder() },
        ],
      },
      {
        label: 'View',
        items: () => [
          { label: 'Focus Selection', shortcut: 'F', action: () => viewport.focusSelection(), disabled: nothingSelected },
          { label: 'Start Camera', action: () => viewport.resetCamera() },
          { label: 'Use View as Start Camera', action: useViewAsCamera },
          null,
          { label: `${viewport.snapped ? 'Disable' : 'Enable'} Grid Snapping`, shortcut: 'G', action: toggleSnap },
          { label: `${contentSplit.collapsed ? 'Show' : 'Hide'} Content Browser`, shortcut: 'Ctrl+Space', action: toggleContent },
        ],
      },
      {
        label: 'Tools',
        items: [
          { label: 'Move', shortcut: 'W', action: () => setMode('translate') },
          { label: 'Rotate', shortcut: 'E', action: () => setMode('rotate') },
          { label: 'Scale', shortcut: 'R', action: () => setMode('scale') },
        ],
      },
      {
        label: 'Help',
        items: [
          { label: 'All Editors', action: () => location.assign('/editor') },
          { label: 'Play This Scene', action: () => void play() },
        ],
      },
    ],
  });

  const undoButton = toolButton({ icon: 'undo', title: 'Undo (Ctrl+Z)', onClick: () => store.undo() });
  const redoButton = toolButton({ icon: 'redo', title: 'Redo (Ctrl+Shift+Z)', onClick: () => store.redo() });
  const top = toolbar(
    toolButton({ icon: 'save', title: 'Save (Ctrl+S)', onClick: () => void save() }),
    toolButton({ icon: 'plus', label: 'New Scene', title: 'Create an empty scene', onClick: () => void newScene() }),
    h('label', { class: 'toolbar-field', title: 'Open scene' }, icon('scene', 14), sceneSelect),
    toolSeparator(),
    undoButton,
    redoButton,
    h('div', { class: 'toolbar-spacer' }),
    toolButton({ icon: 'play', label: 'Play', title: 'Save and open the game on this scene', variant: 'play', onClick: () => void play() }),
    h('div', { class: 'toolbar-spacer' }),
    toolButton({ icon: 'camera', label: 'Start Camera', title: 'Use the current view as the camera the scene starts with', onClick: useViewAsCamera }),
  );

  const contentSplit = split({ direction: 'column', first: viewport.element, second: content.element, fixed: 'second', size: 220, min: 120, id: 'scene-content' });
  const sideSplit = split({ direction: 'column', first: explorer.element, second: inspector.element, fixed: 'first', size: 280, min: 120, id: 'scene-outliner' });
  const mainSplit = split({ direction: 'row', first: contentSplit.element, second: sideSplit.element, fixed: 'second', size: 340, min: 240, id: 'scene-side' });

  const drawerButton = h('button', { title: 'Show or hide the Content Browser (Ctrl+Space)' }, icon('drawer', 14), h('span', { text: 'Content Drawer' }));
  const toggleContent = (): void => {
    contentSplit.setCollapsed(!contentSplit.collapsed);
    drawerButton.classList.toggle('active', !contentSplit.collapsed);
  };
  drawerButton.addEventListener('click', toggleContent);
  drawerButton.classList.add('active');
  const status = statusBar(drawerButton);

  const refresh = (): void => {
    undoButton.disabled = !store.canUndo;
    redoButton.disabled = !store.canRedo;
    menus.setDocument(store.sceneName, store.dirty);
    status.say(store.status, /fail|error|invalid|unknown|missing/i.test(store.status));
    status.setInfo(`${store.scene.objects.length} objects · ${store.dirty ? 'Unsaved changes' : 'Saved'}`);
  };
  store.subscribe(refresh);

  root.replaceChildren(menus.element, top, h('main', { class: 'workspace' }, mainSplit.element), status.element);
  fillScenes(scenes);

  // --- Keyboard ---------------------------------------------------------------

  window.addEventListener('keydown', (event) => {
    const target = event.target;
    const typing = target instanceof HTMLInputElement || target instanceof HTMLSelectElement;
    const ctrl = event.ctrlKey || event.metaKey;

    if (ctrl && event.code === 'KeyS') {
      event.preventDefault();
      void save();
    } else if (ctrl && event.code === 'KeyZ' && !typing) {
      event.preventDefault();
      if (event.shiftKey) store.redo();
      else store.undo();
    } else if (ctrl && event.code === 'KeyY' && !typing) {
      event.preventDefault();
      store.redo();
    } else if (ctrl && event.code === 'KeyD' && store.selected !== null) {
      event.preventDefault();
      inspector.duplicate(store.selected);
    } else if (ctrl && event.code === 'Space') {
      event.preventDefault();
      toggleContent();
    } else if (typing || ctrl) {
      return;
    } else if (event.code === 'KeyW') setMode('translate');
    else if (event.code === 'KeyE') setMode('rotate');
    else if (event.code === 'KeyR') setMode('scale');
    else if (event.code === 'KeyG') toggleSnap();
    else if (event.code === 'KeyF') viewport.focusSelection();
    else if (event.code === 'Escape') store.select(null);
    else if ((event.code === 'Delete' || event.code === 'Backspace') && store.selected !== null) {
      inspector.remove(store.selected);
    }
  });

  window.addEventListener('beforeunload', (event) => {
    if (store.dirty) event.preventDefault();
  });

  store.load(initialName, initialScene);
  viewport.resetCamera();
  if (!scenes.includes(initialName)) store.setStatus(`New scene "${initialName}" (not saved yet).`);
  refresh();
}

main().catch((error: unknown) => {
  const message = h('pre', { class: 'fatal', text: error instanceof Error ? error.message : String(error) });
  document.body.replaceChildren(message);
  throw error;
});
