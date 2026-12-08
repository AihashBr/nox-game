import type { Vehicle } from '@nox/formats';
import '@nox/editor-kit/base.css';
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
import { PartsList } from './parts';
import { Panel } from './panel';
import { newVehicle, VehicleStore } from './store';
import { Viewport } from './viewport';

const API = '/__nox/vehicles';
const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const listVehicles = (): Promise<string[]> => request<string[]>(API);
const FILES_API = '/__nox/vehicle-files';
const listFiles = (): Promise<string[]> => request<string[]>(FILES_API);
const fetchVehicle = async (name: string): Promise<Vehicle> => (await request<{ value: Vehicle }>(`${API}/${encodeURIComponent(name)}`)).value;

async function main(): Promise<void> {
  const root = document.getElementById('editor');
  if (root === null) throw new Error('Missing #editor element.');

  const names = await listVehicles();
  const first = new URLSearchParams(location.search).get('vehicle') ?? names[0];
  const store = first === undefined ? new VehicleStore('my-vehicle', newVehicle('my-vehicle')) : new VehicleStore(first, await fetchVehicle(first));

  const viewport = new Viewport(store);
  const status = statusBar();
  const say = (text: string, bad = false): void => status.say(text, bad);

  const upload = async (file: File): Promise<string | null> => {
    const name = await uploadFile(FILES_API, file, say);
    if (name !== null) panel.setFiles(await listFiles());
    return name;
  };

  const panel = new Panel(store, { upload });
  viewport.onModel = (meshNames, loaded) => panel.setMesh(meshNames, loaded);
  void listFiles().then((files) => panel.setFiles(files));

  let vehicleNames: readonly string[] = names;
  const picker = h('select', { class: 'doc-select', title: 'Open a vehicle' });
  const fillPicker = (list: readonly string[]): void => {
    vehicleNames = list;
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
      store.load(name, await fetchVehicle(name));
      picker.value = name;
      history.replaceState(null, '', `?vehicle=${encodeURIComponent(name)}`);
      say(`Opened "${name}".`);
    } catch (error) {
      say(String(error), true);
    }
  };
  picker.addEventListener('change', () => void open(picker.value));

  const save = async (): Promise<void> => {
    const issues = store.issues();
    if (issues.length > 0) {
      say('Fix the problems listed at the bottom of the panel first.', true);
      return;
    }
    try {
      await request(`${API}/${encodeURIComponent(store.fileName)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(store.vehicle),
      });
      store.dirty = false;
      say(`Saved ${store.fileName}.vehicle.json`);
      fillPicker(await listVehicles());
    } catch (error) {
      say(error instanceof Error ? error.message : String(error), true);
    }
  };

  const create = async (): Promise<void> => {
    const name = await ask('Name of the new vehicle (lowercase letters and dashes), e.g. "fire-truck"', true);
    if (name === null) return;
    if (!NAME.test(name)) {
      say('Use lowercase letters, digits and dashes, e.g. "fire-truck".', true);
      return;
    }
    if (!(await confirmDiscard())) return;
    store.load(name, newVehicle(name));
    fillPicker([...picker.options].map((option) => option.value));
    store.dirty = true;
    say(`New vehicle "${name}": not saved yet.`);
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
  const snapButton = toolButton({ icon: 'grid', label: '0.05', title: 'Snap: 0.05 m, 5° (G)', onClick: () => viewport.toggleSnapping() });
  const refreshTools = (): void => {
    setActive(modeButtons.values(), modeButtons.get(viewport.mode) ?? null);
    for (const [mode, button] of modeButtons) button.disabled = !viewport.canUseMode(mode);
    snapButton.classList.toggle('active', viewport.snapped);
  };
  viewport.onToolsChange = refreshTools;
  viewport.element.append(
    viewportBar(
      [
        pill({ icon: 'camera', label: 'Perspective', title: 'Back to the starting view', onClick: () => viewport.resetCamera() }),
        pill({ icon: 'focus', label: 'Focus', title: 'Look at the selected point (F)', onClick: () => viewport.focusSelection() }),
      ],
      [
        toolGroup(
          modeButton('translate', 'move', 'Move (W)'),
          modeButton('rotate', 'rotate', 'Rotate (E): the model, seats and entry points'),
          modeButton('scale', 'scale', 'Scale (R): the model'),
        ),
        toolGroup(snapButton),
      ],
    ),
    h('div', { class: 'viewport-keys', text: 'Click a point to select it · Drag: orbit · Right drag: pan · W E R: tools · G: snap · F: focus · Esc: deselect' }),
  );

  // --- Menus, toolbar, panels ---------------------------------------------------

  const nothingSelected = (): boolean => store.selection === null;
  const menus = menuBar({
    icon: 'car',
    app: 'Vehicle Editor',
    menus: [
      {
        label: 'File',
        items: () => [
          { label: 'New Vehicle…', action: () => void create() },
          { label: 'Save Vehicle', shortcut: 'Ctrl+S', action: () => void save() },
          null,
          ...vehicleNames.map((name) => ({ label: `Open “${name}”`, action: () => void open(name), disabled: () => name === store.fileName })),
          null,
          { label: 'All Editors', action: () => location.assign('/editor') },
        ],
      },
      {
        label: 'Edit',
        items: [{ label: 'Deselect', shortcut: 'Esc', action: () => store.select(null), disabled: nothingSelected }],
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
          { label: 'Rotate', shortcut: 'E', action: () => viewport.setMode('rotate'), disabled: () => !viewport.canUseMode('rotate') },
          { label: 'Scale', shortcut: 'R', action: () => viewport.setMode('scale'), disabled: () => !viewport.canUseMode('scale') },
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
    toolButton({ icon: 'plus', label: 'New Vehicle', title: 'Create a vehicle file', onClick: () => void create() }),
    h('label', { class: 'toolbar-field', title: 'Open a vehicle' }, icon('car', 14), picker),
    h('div', { class: 'toolbar-spacer' }),
    toolButton({ icon: 'play', label: 'Play', title: 'Save and open the game to drive it', variant: 'play', onClick: () => void play() }),
    h('div', { class: 'toolbar-spacer' }),
  );

  const parts = new PartsList(store);
  const details = dockPanel({ title: 'Details', icon: 'component', class: 'details', body: panel.element });
  const side = split({ direction: 'column', first: parts.element, second: details, fixed: 'first', size: 230, min: 100, id: 'vehicle-parts' });
  const workspace = split({ direction: 'row', first: viewport.element, second: side.element, fixed: 'second', size: 380, min: 260, id: 'vehicle-side' });

  const refresh = (): void => {
    menus.setDocument(store.fileName, store.dirty);
    document.title = `${store.dirty ? '• ' : ''}Vehicle editor`;
    const issues = store.issues().length;
    status.setInfo(`${store.vehicle.wheels.length} wheels · ${store.vehicle.seats.length} seats · ${store.vehicle.doors.length} doors · ${
      issues === 0 ? 'Valid' : `${issues} problem${issues === 1 ? '' : 's'}`} · ${store.dirty ? 'Unsaved changes' : 'Saved'}`);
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
  document.body.textContent = `Vehicle editor failed to start: ${error instanceof Error ? error.message : String(error)}`;
});
