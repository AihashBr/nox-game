import '@nox/editor-kit/base.css';
import './character.css';
import type { Character } from '@nox/formats';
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
import { CharacterOutliner } from './outliner';
import { Panel } from './panel';
import { CharacterStore, newCharacter } from './store';
import { Viewport, type Mode } from './viewport';

const API = '/__nox/characters';
const FILES_API = '/__nox/character-files';
const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const listCharacters = (): Promise<string[]> => request<string[]>(API);
const listFiles = (): Promise<string[]> => request<string[]>(FILES_API);
const fetchCharacter = async (name: string): Promise<Character> => (await request<{ value: Character }>(`${API}/${encodeURIComponent(name)}`)).value;

async function main(): Promise<void> {
  const root = document.getElementById('editor');
  if (root === null) throw new Error('Missing #editor element.');

  const names = await listCharacters();
  const first = new URLSearchParams(location.search).get('character') ?? names[0];
  const store = first === undefined ? new CharacterStore('my-character', newCharacter('my-character')) : new CharacterStore(first, await fetchCharacter(first));

  const status = statusBar();
  const say = (text: string, bad = false): void => status.say(text, bad);

  const viewport = new Viewport(store);
  const upload = async (file: File): Promise<string | null> => {
    const name = await uploadFile(FILES_API, file, say);
    if (name !== null) panel.setFiles(await listFiles());
    return name;
  };
  const panel = new Panel(store, { upload }, { clipsOf: (file) => viewport.clipsOf(file), play: (file, clip, speed, loop) => viewport.play(file, clip, speed, loop), stop: () => viewport.stopAnimation() }, say);
  viewport.onModel = (loaded) => panel.setModelLoaded(loaded);
  void listFiles().then((files) => panel.setFiles(files));

  let characterNames: readonly string[] = names;
  const picker = h('select', { title: 'Open a character' });
  const fillPicker = (list: readonly string[]): void => {
    characterNames = list;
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
      store.load(name, await fetchCharacter(name));
      picker.value = name;
      history.replaceState(null, '', `?character=${encodeURIComponent(name)}`);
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
        body: JSON.stringify(store.character),
      });
      store.dirty = false;
      say(`Saved ${store.fileName}.character.json`);
      fillPicker(await listCharacters());
    } catch (error) {
      say(error instanceof Error ? error.message : String(error), true);
    }
  };

  const create = async (): Promise<void> => {
    const name = await ask('Name of the new character (lowercase letters and dashes), e.g. "hero"', true);
    if (name === null) return;
    if (!NAME.test(name)) {
      say('Use lowercase letters, digits and dashes, e.g. "hero".', true);
      return;
    }
    if (!(await confirmDiscard())) return;
    store.load(name, newCharacter(name));
    fillPicker([...picker.options].map((option) => option.value));
    store.dirty = true;
    say(`New character "${name}": not saved yet.`);
  };

  // --- Viewport tools ---------------------------------------------------------

  const modeButtons = new Map<Mode, HTMLButtonElement>();
  const modeButton = (mode: Mode, iconName: 'move' | 'rotate' | 'scale', title: string): HTMLButtonElement => {
    const button = toolButton({ icon: iconName, title, onClick: () => viewport.setMode(mode) });
    modeButtons.set(mode, button);
    return button;
  };
  const snapButton = toolButton({ icon: 'grid', label: '0.05', title: 'Snap: 0.05 m, 5° (G)', onClick: () => viewport.toggleSnapping() });
  const refreshTools = (): void => {
    setActive(modeButtons.values(), modeButtons.get(viewport.mode) ?? null);
    snapButton.classList.toggle('active', viewport.snapped);
  };
  viewport.onToolsChange = refreshTools;
  viewport.element.append(
    viewportBar(
      [
        pill({ icon: 'camera', label: 'Perspective', title: 'Back to the starting view', onClick: () => viewport.resetCamera() }),
        pill({ icon: 'animation', label: 'Stop', title: 'Stop the animation preview (back to the T-pose)', onClick: () => viewport.stopAnimation() }),
      ],
      [
        toolGroup(modeButton('translate', 'move', 'Move the model (W)'), modeButton('rotate', 'rotate', 'Rotate the model (E)'), modeButton('scale', 'scale', 'Scale the model (R)')),
        toolGroup(snapButton),
      ],
    ),
    h('div', { class: 'viewport-keys', text: 'Drag: orbit · Right drag: pan · W E R: tools · G: snap · Esc: deselect the model' }),
  );

  // --- Menus, toolbar, panels ---------------------------------------------------

  const menus = menuBar({
    icon: 'person',
    app: 'Character Editor',
    menus: [
      {
        label: 'File',
        items: () => [
          { label: 'New Character…', action: () => void create() },
          { label: 'Save Character', shortcut: 'Ctrl+S', action: () => void save() },
          null,
          ...characterNames.map((name) => ({ label: `Open “${name}”`, action: () => void open(name), disabled: () => name === store.fileName })),
          null,
          { label: 'All Editors', action: () => location.assign('/editor') },
        ],
      },
      {
        label: 'Edit',
        items: () => [
          { label: store.modelSelected ? 'Deselect Model' : 'Select Model', shortcut: store.modelSelected ? 'Esc' : '', action: () => store.selectModel(!store.modelSelected) },
        ],
      },
      {
        label: 'View',
        items: () => [
          { label: 'Starting View', action: () => viewport.resetCamera() },
          { label: 'Stop Animation Preview', action: () => viewport.stopAnimation() },
          null,
          { label: `${viewport.snapped ? 'Disable' : 'Enable'} Snapping`, shortcut: 'G', action: () => viewport.toggleSnapping() },
        ],
      },
      {
        label: 'Tools',
        items: [
          { label: 'Move', shortcut: 'W', action: () => viewport.setMode('translate') },
          { label: 'Rotate', shortcut: 'E', action: () => viewport.setMode('rotate') },
          { label: 'Scale', shortcut: 'R', action: () => viewport.setMode('scale') },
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
    toolButton({ icon: 'plus', label: 'New Character', title: 'Create a character file', onClick: () => void create() }),
    h('label', { class: 'toolbar-field', title: 'Open a character' }, icon('person', 14), picker),
  );

  const outliner = new CharacterOutliner(store, viewport, say);
  const details = dockPanel({ title: 'Details', icon: 'component', class: 'details', body: panel.element });
  const side = split({ direction: 'column', first: outliner.element, second: details, fixed: 'first', size: 230, min: 100, id: 'character-outliner' });
  const workspace = split({ direction: 'row', first: viewport.element, second: side.element, fixed: 'second', size: 380, min: 260, id: 'character-side' });

  const refresh = (): void => {
    menus.setDocument(store.fileName, store.dirty);
    document.title = `${store.dirty ? '• ' : ''}Character editor`;
    const issues = store.issues().length;
    status.setInfo(`${store.character.role === 'npc' ? 'NPC' : 'Player'} · ${issues === 0 ? 'Valid' : `${issues} problem${issues === 1 ? '' : 's'}`} · ${
      store.dirty ? 'Unsaved changes' : 'Saved'}`);
    refreshTools();
  };
  store.subscribe(refresh);
  window.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.code === 'KeyS') {
      event.preventDefault();
      void save();
    }
  });
  window.addEventListener('beforeunload', (event) => {
    if (store.dirty) event.preventDefault();
  });

  root.replaceChildren(menus.element, top, h('main', { class: 'workspace' }, workspace.element), status.element);
  refresh();
}

main().catch((error: unknown) => {
  document.body.textContent = `Character editor failed to start: ${error instanceof Error ? error.message : String(error)}`;
});
