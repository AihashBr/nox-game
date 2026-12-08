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
import { refLabel } from './store';
import { CharacterOutliner } from './outliner';
import { Timeline } from './timeline';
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
  const panel = new Panel(store, { upload }, { clipsOf: (file) => viewport.clipsOf(file), openAnimation: (ref, play) => viewport.openAnimation(ref, play) }, say);
  const outliner = new CharacterOutliner(store, viewport);
  const timeline = new Timeline(store, viewport);
  viewport.onModel = (loaded, bones) => {
    panel.setBones(bones);
    panel.setModelLoaded(loaded);
    outliner.render();
  };
  viewport.onMessage = say;
  viewport.onTime = () => timeline.refreshTime();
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
  const snapButton = toolButton({ icon: 'grid', label: '0.01', title: 'Snap: 0.01 m, 5°, 0.05 (G)', onClick: () => viewport.toggleSnapping() });
  const bonesPill = pill({ icon: 'person', label: 'Skeleton', title: 'Show the bones (click a joint to select its bone)', onClick: () => viewport.toggleSkeleton() });
  const modePill = pill({ icon: 'animation', label: 'T-pose', title: 'What the gizmo edits. Click to go back to the T-pose.', onClick: () => viewport.openAnimation(null, false) });
  const refreshTools = (): void => {
    setActive(modeButtons.values(), modeButtons.get(viewport.mode) ?? null);
    snapButton.classList.toggle('active', viewport.snapped);
    bonesPill.classList.toggle('active', viewport.skeletonShown);
    const ref = store.active;
    modePill.classList.toggle('keying', ref !== null);
    modePill.lastElementChild?.replaceChildren(ref === null ? 'T-pose · base position' : `Keyframes · ${refLabel(ref)}`);
    timeline.refreshPlayback();
  };
  viewport.onToolsChange = refreshTools;
  viewport.element.append(
    viewportBar(
      [
        pill({ icon: 'camera', label: 'Perspective', title: 'Back to the starting view', onClick: () => viewport.resetCamera() }),
        bonesPill,
        modePill,
      ],
      [
        toolGroup(modeButton('translate', 'move', 'Move (W)'), modeButton('rotate', 'rotate', 'Rotate (E)'), modeButton('scale', 'scale', 'Scale (R)')),
        toolGroup(snapButton),
      ],
    ),
    h('div', { class: 'viewport-keys', text: 'Click: select the model, an item or a joint · Drag: orbit · Right drag: pan · W E R: tools · G: snap · F: focus · Space: play · K: key · Esc: deselect' }),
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
          { label: 'Select Model', action: () => store.selectModel(true) },
          { label: 'Deselect', shortcut: 'Esc', action: () => store.select(null), disabled: () => store.selection === null },
        ],
      },
      {
        label: 'Animation',
        items: () => [
          { label: viewport.isPlaying ? 'Pause' : 'Play', shortcut: 'Space', action: () => viewport.togglePlay(), disabled: () => store.active === null },
          { label: 'Go to Start', action: () => viewport.setTime(0), disabled: () => store.active === null },
          null,
          { label: 'Set Key for the Selection', shortcut: 'K', action: () => timeline.keySelection(), disabled: () => store.active === null },
          { label: 'Delete Selected Key', shortcut: 'Del', action: () => timeline.deleteSelectedKey(), disabled: () => !timeline.hasSelectedKey },
          null,
          { label: 'Back to T-pose', action: () => viewport.openAnimation(null, false), disabled: () => store.active === null },
        ],
      },
      {
        label: 'View',
        items: () => [
          { label: 'Starting View', action: () => viewport.resetCamera() },
          { label: 'Focus Selection', shortcut: 'F', action: () => viewport.focusSelection() },
          { label: `${viewport.skeletonShown ? 'Hide' : 'Show'} Skeleton`, action: () => viewport.toggleSkeleton() },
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

  const details = dockPanel({ title: 'Details', icon: 'component', class: 'details', body: panel.element });
  const side = split({ direction: 'column', first: outliner.element, second: details, fixed: 'first', size: 230, min: 100, id: 'character-outliner' });
  const center = split({ direction: 'column', first: viewport.element, second: timeline.element, fixed: 'second', size: 200, min: 110, id: 'character-timeline' });
  const workspace = split({ direction: 'row', first: center.element, second: side.element, fixed: 'second', size: 400, min: 260, id: 'character-side' });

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
