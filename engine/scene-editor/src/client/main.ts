import { Registry } from '@nox/framework';
import { compactScene, type Scene, type SceneObject } from '@nox/formats';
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

  const addObject = (type: string): void => {
    const object: SceneObject = {
      type,
      name: type,
      position: viewport.groundPointAtCenter(),
      properties: {},
      components: [],
      children: [],
    };
    if (store.currentFolder !== '') object.folder = store.currentFolder;
    store.commit(() => store.scene.objects.push(object));
    store.select(object);
  };
  const explorer = new Explorer(store, registry, addObject);

  // --- Toolbar ----------------------------------------------------------------

  const sceneSelect = h('select', { title: 'Open scene' });
  const fillScenes = (names: string[]): void => {
    const all = names.includes(store.sceneName) ? names : [...names, store.sceneName].sort();
    sceneSelect.replaceChildren(
      ...all.map((name) => {
        const option = h('option', { text: name, attrs: { value: name } });
        option.selected = name === store.sceneName;
        return option;
      }),
    );
  };
  fillScenes(scenes);

  const confirmDiscard = (): boolean => !store.dirty || window.confirm('Discard unsaved changes?');

  const openScene = async (name: string): Promise<void> => {
    if (!confirmDiscard()) {
      sceneSelect.value = store.sceneName;
      return;
    }
    try {
      store.load(name, await fetchScene(name));
      viewport.resetCamera();
      history.replaceState(null, '', `?scene=${encodeURIComponent(name)}`);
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

  const modeButtons = new Map<GizmoMode, HTMLButtonElement>();
  const setMode = (mode: GizmoMode): void => {
    viewport.setMode(mode);
    for (const [key, button] of modeButtons) button.classList.toggle('active', key === mode);
  };
  const modeButton = (mode: GizmoMode, label: string, key: string): HTMLButtonElement => {
    const button = h('button', { text: label, title: `${mode} (${key})`, on: { click: () => setMode(mode) } });
    modeButtons.set(mode, button);
    return button;
  };

  const snapButton = h('button', {
    text: 'Snap',
    title: 'Snap to grid: 0.25 m, 15°, 0.1 (G)',
    on: { click: () => snapButton.classList.toggle('active', viewport.toggleSnapping()) },
  });
  const undoButton = h('button', { text: '↶', title: 'Undo (Ctrl+Z)', on: { click: () => store.undo() } });
  const redoButton = h('button', { text: '↷', title: 'Redo (Ctrl+Shift+Z)', on: { click: () => store.redo() } });
  const status = h('span', { class: 'status' });
  const title = h('span', { class: 'title' });

  const toolbar = h(
    'header',
    { class: 'toolbar' },
    h('strong', { class: 'brand', text: 'Nox · Scene editor' }),
    sceneSelect,
    h('button', { text: 'New scene', on: { click: () => void newScene() } }),
    h('button', { class: 'primary', text: 'Save', title: 'Save (Ctrl+S)', on: { click: () => void save() } }),
    h('span', { class: 'separator' }),
    undoButton,
    redoButton,
    h('span', { class: 'separator' }),
    modeButton('translate', 'Move', 'W'),
    modeButton('rotate', 'Rotate', 'E'),
    modeButton('scale', 'Scale', 'R'),
    snapButton,
    h('span', { class: 'separator' }),
    h('button', { text: '▶ Play', title: 'Save and open the game on this scene', on: { click: () => void play() } }),
    title,
    status,
  );
  setMode('translate');

  const refreshToolbar = (): void => {
    undoButton.disabled = !store.canUndo;
    redoButton.disabled = !store.canRedo;
    title.textContent = `${store.sceneName}${store.dirty ? ' •' : ''}`;
    status.textContent = store.status;
  };
  store.subscribe(refreshToolbar);

  root.replaceChildren(toolbar, h('main', { class: 'layout' }, explorer.element, viewport.element, inspector.element));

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
    } else if (typing || ctrl) {
      return;
    } else if (event.code === 'KeyW') setMode('translate');
    else if (event.code === 'KeyE') setMode('rotate');
    else if (event.code === 'KeyR') setMode('scale');
    else if (event.code === 'KeyG') snapButton.click();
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
  refreshToolbar();
}

main().catch((error: unknown) => {
  const message = h('pre', { class: 'fatal', text: error instanceof Error ? error.message : String(error) });
  document.body.replaceChildren(message);
  throw error;
});
