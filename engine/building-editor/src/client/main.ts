import '@nox/editor-kit/base.css';
import './building.css';
import type { Building, Furniture } from '@nox/formats';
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
  toolSeparator,
  uploadFile,
  viewportBar,
  type IconName,
} from '@nox/editor-kit';
import { CatalogDock, FILES_API, FURNITURE_API } from './catalog';
import { Details } from './details';
import { BuildingOutliner } from './outliner';
import { BuildingStore, newBuilding, newLevel, type Tool, type WallView } from './store';
import { Viewport } from './viewport';

const API = '/__nox/buildings';
const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const listBuildings = (): Promise<string[]> => request<string[]>(API);
const fetchBuilding = async (name: string): Promise<Building> => (await request<{ value: Building }>(`${API}/${encodeURIComponent(name)}`)).value;

/** The tools of the toolbar: id, icon, label, key, hint. */
const TOOLS: readonly [Tool, IconName, string, string, string][] = [
  ['select', 'select', 'Select', 'V', 'Select and drag furniture, doors, windows, wall ends and roof corners'],
  ['wall', 'wall', 'Wall', 'W', 'Draw walls corner by corner (double-click or Esc to stop; Shift: 45°)'],
  ['room', 'room', 'Room', 'R', 'Drag a rectangle: a room with four walls (Shift: floor only)'],
  ['door', 'door', 'Door', 'D', 'Click a wall to add a door'],
  ['window', 'window', 'Window', 'N', 'Click a wall to add a window'],
  ['paint', 'paint', 'Paint', 'P', 'Paint walls, floors, roofs (Shift: whole room, Alt: pick)'],
  ['furniture', 'sofa', 'Furniture', 'F', 'Place the item picked in the catalog (, . to turn)'],
  ['stairs', 'stairs', 'Stairs', 'S', 'Stairs to the level above (, . to turn)'],
  ['roof', 'roof', 'Roof', 'O', 'Drag a rectangle to roof it, or click to cover the level'],
  ['erase', 'erase', 'Erase', 'X', 'Click anything to remove it'],
];

const WALL_VIEWS: readonly [WallView, string][] = [
  ['up', 'Walls up'],
  ['cutaway', 'Cutaway'],
  ['down', 'Walls down'],
];

async function main(): Promise<void> {
  const root = document.getElementById('editor');
  if (root === null) throw new Error('Missing #editor element.');

  const names = await listBuildings();
  const wanted = new URLSearchParams(location.search).get('building');
  const first = wanted !== null && names.includes(wanted) ? wanted : names[0];
  const store = first === undefined ? new BuildingStore('my-house', newBuilding('My house')) : new BuildingStore(first, await fetchBuilding(first));

  const status = statusBar();
  const say = (text: string, bad = false): void => status.say(text, bad);

  // The catalog and the files of the folder.
  const loadCatalog = async (): Promise<void> => {
    const items = await request<string[]>(FURNITURE_API);
    const loaded = await Promise.all(items.map((name) => request<{ value: Furniture }>(`${FURNITURE_API}/${encodeURIComponent(name)}`).then((result) => [name, result.value] as const, () => null)));
    store.catalog.clear();
    for (const entry of loaded) if (entry !== null) store.catalog.set(entry[0], entry[1]);
    store.files = await request<string[]>(FILES_API);
    store.catalogChanged();
  };

  const viewport = new Viewport(store);
  viewport.onMessage = say;
  const catalog = new CatalogDock(store, viewport.assets, say);
  const upload = async (file: File): Promise<string | null> => {
    const name = await uploadFile(FILES_API, file, say);
    if (name !== null) {
      store.files = await request<string[]>(FILES_API);
      store.catalogChanged();
    }
    return name;
  };
  const details = new Details(store, { upload, saveItem: (name, data) => catalog.saveItem(name, data), say });
  const outliner = new BuildingOutliner(store);
  void loadCatalog().catch((error: unknown) => say(String(error), true));
  void catalog.loadLibrary().catch(() => undefined);

  let buildingNames: readonly string[] = names;
  const picker = h('select', { title: 'Open a building' });
  const fillPicker = (list: readonly string[]): void => {
    buildingNames = list;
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
      store.load(name, await fetchBuilding(name));
      picker.value = name;
      history.replaceState(null, '', `?building=${encodeURIComponent(name)}`);
      void catalog.loadLibrary();
      say(`Opened "${name}".`);
    } catch (error) {
      say(String(error), true);
    }
  };
  picker.addEventListener('change', () => void open(picker.value));

  const save = async (): Promise<void> => {
    if (store.issues().length > 0) {
      say('Fix the problems listed at the bottom of Details first.', true);
      return;
    }
    try {
      await request(`${API}/${encodeURIComponent(store.fileName)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(store.building),
      });
      store.dirty = false;
      say(`Saved ${store.fileName}.building.json`);
      fillPicker(await listBuildings());
      refresh();
    } catch (error) {
      say(error instanceof Error ? error.message : String(error), true);
    }
  };

  const create = async (): Promise<void> => {
    const name = await ask('Name of the new building (lowercase letters and dashes), e.g. "beach-house"', true);
    if (name === null) return;
    if (!NAME.test(name)) {
      say('Use lowercase letters, digits and dashes, e.g. "beach-house".', true);
      return;
    }
    if (!(await confirmDiscard())) return;
    const building = newBuilding(name.replace(/-/g, ' ').replace(/^./, (letter) => letter.toUpperCase()));
    // Start with the materials of the open building, so the new one can be painted right away.
    building.materials = structuredClone(store.building.materials);
    store.load(name, building);
    fillPicker([...picker.options].map((option) => option.value));
    store.dirty = true;
    store.setTool('room');
    say(`New building "${name}": drag a rectangle to build the first room. Not saved yet.`);
  };

  // --- Levels -------------------------------------------------------------------------------------

  const addLevel = (): void => {
    store.commit(() => store.building.floors.push(newLevel(store.building)));
    store.setLevel(store.building.floors.length - 1);
    say(`Level ${store.level} added at ${store.currentLevel.elevation} m. Draw its walls; stairs from below open its floor.`);
  };
  const removeLevel = async (): Promise<void> => {
    if (store.building.floors.length === 1) {
      say('A building keeps at least one level.', true);
      return;
    }
    if ((await ask(`Delete level ${store.level} and everything on it?`, false)) === null) return;
    const index = store.level;
    store.commit(() => store.building.floors.splice(index, 1));
    store.setLevel(Math.min(index, store.building.floors.length - 1));
  };
  const levelLabel = h('span', { class: 'level-label' });
  const levelControls = h(
    'div',
    { class: 'level-controls', title: 'The level being edited (PageUp / PageDown)' },
    icon('layers', 14),
    toolButton({ label: '▼', title: 'Level below (PageDown)', onClick: () => store.setLevel(store.level - 1) }),
    levelLabel,
    toolButton({ label: '▲', title: 'Level above (PageUp)', onClick: () => store.setLevel(store.level + 1) }),
    toolButton({ icon: 'plus', title: 'Add a level above the top one', onClick: addLevel }),
  );

  // --- Tools ----------------------------------------------------------------------------------------

  const toolButtons = new Map<Tool, HTMLButtonElement>();
  const tools = toolGroup(
    ...TOOLS.map(([tool, iconName, label, key, hint]) => {
      const button = toolButton({ icon: iconName, label, title: `${label} (${key}): ${hint}`, onClick: () => store.setTool(tool) });
      toolButtons.set(tool, button);
      return button;
    }),
  );
  const undoButton = toolButton({ icon: 'undo', title: 'Undo (Ctrl+Z)', onClick: () => store.undo() });
  const redoButton = toolButton({ icon: 'redo', title: 'Redo (Ctrl+Y)', onClick: () => store.redo() });

  const cycleWalls = (): void => {
    const index = WALL_VIEWS.findIndex(([view]) => view === store.wallView);
    store.wallView = WALL_VIEWS[(index + 1) % WALL_VIEWS.length]?.[0] ?? 'up';
    store.touch();
  };
  const viewPill = pill({ icon: 'camera', label: 'Perspective', title: 'Perspective or top view (T)', onClick: () => viewport.toggleTopView() });
  const wallsPill = pill({ icon: 'wall', label: 'Cutaway', title: 'Walls up, cut away in front, or down (C)', onClick: cycleWalls });
  const roofsPill = pill({ icon: 'roof', label: 'Roofs', title: 'Show or hide the roofs', onClick: () => {
    store.showRoofs = !store.showRoofs;
    store.touch();
  } });
  const gridPill = pill({ icon: 'grid', label: 'Grid', title: 'Show or hide the grid (G)', onClick: () => viewport.toggleGrid() });
  const walkPill = pill({ icon: 'walk', label: 'Walk', title: 'Walk through the building (WASD, drag to look, Esc)', onClick: () => viewport.toggleWalk() });
  const hour = h('input', { class: 'hour', attrs: { type: 'range', min: '0', max: '24', step: '0.25', title: 'Time of day: sun, sky and lamps' } });
  hour.value = String(viewport.hour);
  hour.addEventListener('input', () => viewport.setHour(hour.valueAsNumber));
  const hourLabel = h('span', { class: 'hour-label' });
  const sunPill = h('label', { class: 'pill sun-pill', title: 'Time of day' }, icon('sun', 14), hourLabel, hour);

  const refreshTools = (): void => {
    setActive(toolButtons.values(), toolButtons.get(store.tool) ?? null);
    undoButton.disabled = !store.canUndo;
    redoButton.disabled = !store.canRedo;
    levelLabel.textContent = store.level === 0 ? 'Ground' : `Level ${store.level}`;
    viewPill.lastElementChild?.replaceChildren(viewport.isTopView ? 'Top' : 'Perspective');
    wallsPill.lastElementChild?.replaceChildren(WALL_VIEWS.find(([view]) => view === store.wallView)?.[1] ?? '');
    roofsPill.classList.toggle('active', store.showRoofs);
    gridPill.classList.toggle('active', viewport.gridVisible);
    walkPill.classList.toggle('active', viewport.walking);
    const hours = Math.floor(viewport.hour);
    hourLabel.textContent = `${String(hours).padStart(2, '0')}:${String(Math.round((viewport.hour - hours) * 60)).padStart(2, '0')}`;
  };
  viewport.onViewChange = refreshTools;
  viewport.element.append(
    viewportBar([viewPill, wallsPill, roofsPill, gridPill], [sunPill, walkPill]),
    h('div', { class: 'viewport-keys', text: 'Left: tool · Right drag: orbit · Middle drag: pan · Wheel: zoom · V W R D N P F S O X: tools · C: walls · T: top view · PgUp/PgDn: level · Del: delete · Ctrl+Z: undo' }),
  );

  // --- Menus, toolbar, panels ---------------------------------------------------------------------

  const menus = menuBar({
    icon: 'building',
    app: 'Building Editor',
    menus: [
      {
        label: 'File',
        items: () => [
          { label: 'New Building…', action: () => void create() },
          { label: 'Save Building', shortcut: 'Ctrl+S', action: () => void save() },
          null,
          ...buildingNames.map((name) => ({ label: `Open “${name}”`, action: () => void open(name), disabled: () => name === store.fileName })),
          null,
          { label: 'All Editors', action: () => location.assign('/editor') },
        ],
      },
      {
        label: 'Edit',
        items: () => [
          { label: 'Undo', shortcut: 'Ctrl+Z', action: () => store.undo(), disabled: () => !store.canUndo },
          { label: 'Redo', shortcut: 'Ctrl+Y', action: () => store.redo(), disabled: () => !store.canRedo },
          null,
          { label: 'Delete Selection', shortcut: 'Del', action: () => store.deleteSelection(), disabled: () => store.selection === null },
          { label: 'Deselect', shortcut: 'Esc', action: () => store.select(null), disabled: () => store.selection === null },
          null,
          { label: 'Building Settings', action: () => store.select(null) },
        ],
      },
      {
        label: 'Build',
        items: TOOLS.map(([tool, , label, key]) => ({ label, shortcut: key, action: () => store.setTool(tool) })),
      },
      {
        label: 'Level',
        items: () => [
          { label: 'Level Above', shortcut: 'PgUp', action: () => store.setLevel(store.level + 1), disabled: () => store.level >= store.building.floors.length - 1 },
          { label: 'Level Below', shortcut: 'PgDn', action: () => store.setLevel(store.level - 1), disabled: () => store.level === 0 },
          null,
          { label: 'Add Level Above', action: addLevel },
          { label: 'Delete This Level…', action: () => void removeLevel(), disabled: () => store.building.floors.length === 1 },
        ],
      },
      {
        label: 'View',
        items: () => [
          { label: viewport.isTopView ? 'Perspective View' : 'Top View', shortcut: 'T', action: () => viewport.toggleTopView() },
          { label: 'Frame the Level', shortcut: 'Home', action: () => viewport.frameBuilding() },
          null,
          ...WALL_VIEWS.map(([view, label]) => ({ label: `${store.wallView === view ? '● ' : ''}${label}`, action: () => {
            store.wallView = view;
            store.touch();
          } })),
          { label: `${store.showRoofs ? 'Hide' : 'Show'} Roofs`, action: () => {
            store.showRoofs = !store.showRoofs;
            store.touch();
          } },
          { label: `${viewport.gridVisible ? 'Hide' : 'Show'} Grid`, shortcut: 'G', action: () => viewport.toggleGrid() },
          null,
          { label: viewport.walking ? 'Stop Walking' : 'Walk Through', action: () => viewport.toggleWalk() },
          { label: 'Morning', action: () => setHour(8) },
          { label: 'Afternoon', action: () => setHour(15) },
          { label: 'Sunset', action: () => setHour(18.5) },
          { label: 'Night', action: () => setHour(22) },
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
  const setHour = (value: number): void => {
    hour.value = String(value);
    viewport.setHour(value);
  };

  const top = toolbar(
    toolButton({ icon: 'save', title: 'Save (Ctrl+S)', onClick: () => void save() }),
    toolButton({ icon: 'plus', label: 'New Building', title: 'Create a building file', onClick: () => void create() }),
    h('label', { class: 'toolbar-field', title: 'Open a building' }, icon('building', 14), picker),
    toolSeparator(),
    undoButton,
    redoButton,
    toolSeparator(),
    tools,
    toolSeparator(),
    levelControls,
  );

  const detailsDock = dockPanel({ title: 'Details', icon: 'component', class: 'details', body: details.element });
  const side = split({ direction: 'column', first: outliner.element, second: detailsDock, fixed: 'first', size: 240, min: 100, id: 'building-outliner' });
  const center = split({ direction: 'column', first: viewport.element, second: catalog.element, fixed: 'second', size: 210, min: 110, id: 'building-catalog' });
  const workspace = split({ direction: 'row', first: center.element, second: side.element, fixed: 'second', size: 380, min: 260, id: 'building-side' });

  const refresh = (): void => {
    menus.setDocument(store.fileName, store.dirty);
    document.title = `${store.dirty ? '• ' : ''}Building editor`;
    // Keep the saved file in the address, so a reload (Vite reloads when a file is added) reopens it.
    if (!store.dirty) {
      const url = new URL(location.href);
      if (url.searchParams.get('building') !== store.fileName) {
        url.searchParams.set('building', store.fileName);
        history.replaceState(null, '', url);
      }
    }
    const issues = store.issues().length;
    const floors = store.building.floors.length;
    status.setInfo(`${floors} level${floors === 1 ? '' : 's'} · ${store.building.interior ? 'interior' : 'outside only'} · ${issues === 0 ? 'Valid' : `${issues} problem${issues === 1 ? '' : 's'}`} · ${store.dirty ? 'Unsaved changes' : 'Saved'}`);
    refreshTools();
  };
  store.subscribe(refresh);

  const keys: Readonly<Record<string, Tool>> = Object.fromEntries(TOOLS.map(([tool, , , key]) => [`Key${key}`, tool]));
  window.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.code === 'KeyS') {
      event.preventDefault();
      void save();
      return;
    }
    const target = event.target;
    if (target instanceof HTMLInputElement || target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement) return;
    if (viewport.walking) return;
    if ((event.ctrlKey || event.metaKey) && event.code === 'KeyZ') {
      event.preventDefault();
      if (event.shiftKey) store.redo();
      else store.undo();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.code === 'KeyY') {
      event.preventDefault();
      store.redo();
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const tool = keys[event.code];
    if (tool !== undefined) {
      store.setTool(tool);
      return;
    }
    switch (event.code) {
      case 'Delete':
      case 'Backspace':
        if (store.deleteSelection()) event.preventDefault();
        break;
      case 'Escape':
        if (store.selection !== null) store.select(null);
        else store.setTool('select');
        break;
      case 'PageUp':
        event.preventDefault();
        store.setLevel(store.level + 1);
        break;
      case 'PageDown':
        event.preventDefault();
        store.setLevel(store.level - 1);
        break;
      case 'KeyC':
        cycleWalls();
        break;
      case 'KeyT':
        viewport.toggleTopView();
        break;
      case 'KeyG':
        viewport.toggleGrid();
        break;
      case 'Home':
        viewport.frameBuilding();
        break;
    }
  });
  window.addEventListener('beforeunload', (event) => {
    if (store.dirty) event.preventDefault();
  });

  root.replaceChildren(menus.element, top, h('main', { class: 'workspace' }, workspace.element), status.element);
  refresh();
}

main().catch((error: unknown) => {
  document.body.textContent = `Building editor failed to start: ${error instanceof Error ? error.message : String(error)}`;
});
