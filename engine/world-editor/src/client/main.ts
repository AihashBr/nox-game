import '@nox/editor-kit/base.css';
import './world.css';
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
import { formatHour } from '@nox/framework';
import { CatalogDock } from './catalog';
import { Details } from './details';
import { blankWorld, FILES_API, listWorlds, loadWorld, saveWorld, type WorldParts } from './io';
import { WorldOutliner } from './outliner';
import { newLayer, WorldStore, type Tool } from './store';
import { Viewport } from './viewport';

const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** The tools of the toolbar: id, icon, label, key, hint. */
const TOOLS: readonly [Tool, IconName, string, string, string][] = [
  ['navigate', 'hand', 'Navigate', 'Esc', 'Left drag orbits; no brush'],
  ['raise', 'raise', 'Raise', '1', 'Raise the ground (Shift: lower)'],
  ['smooth', 'smooth', 'Smooth', '2', 'Soften bumps and edges'],
  ['flatten', 'flatten', 'Flatten', '3', 'Level the ground to the height where the stroke starts'],
  ['noise', 'noise', 'Noise', '4', 'Add bumps sized after the brush'],
  ['erode', 'erode', 'Erode', '5', 'Let steep slopes slide down'],
  ['paint', 'paint', 'Paint', '6', 'Paint the layer picked under the view'],
  ['auto-paint', 'wand', 'Auto', '7', 'Paint by the layers\' slope and height rules'],
  ['foliage', 'brush', 'Models', '8', 'Model brush: place the picked foliage types (Shift: erase)'],
  ['foliage-erase', 'erase', 'Erase', '9', 'Remove the picked foliage types'],
  ['place', 'tree', 'Place', '0', 'Place one model per click'],
];

const SPEEDS: readonly [number, string][] = [
  [1, '1×'],
  [10, '10×'],
  [60, '60×'],
  [240, '240×'],
];

/** A new world: flat ground with a grass-colored layer. */
function startingWorld(label: string): WorldParts {
  const parts = blankWorld(label);
  parts.world.terrain.layers.push(newLayer('ground', 'Ground', { color: '#6f8a4e' }));
  return parts;
}

async function main(): Promise<void> {
  const root = document.getElementById('editor');
  if (root === null) throw new Error('Missing #editor element.');

  const status = statusBar();
  const say = (text: string, bad = false): void => status.say(text, bad);

  const names = await listWorlds();
  const wanted = new URLSearchParams(location.search).get('world');
  const first = wanted !== null && names.includes(wanted) ? wanted : names[0];
  const parts = first === undefined ? startingWorld('My world') : await loadWorld(first, say);
  const store = new WorldStore(first ?? 'my-world', parts.world, parts.field, parts.splats, parts.scatter);
  if (first === undefined) store.dirty = true;
  /** The name the world was last saved under (null: never saved). */
  let savedAs: string | null = first ?? null;
  store.files = await request<string[]>(FILES_API).catch(() => []);

  const viewport = new Viewport(store);
  viewport.onMessage = say;
  const catalog = new CatalogDock(store, viewport.assets, say);
  const upload = async (file: File): Promise<string | null> => {
    const name = await uploadFile(FILES_API, file, say);
    if (name !== null) {
      store.files = await request<string[]>(FILES_API);
      store.filesVersion++;
      store.catalogChanged();
    }
    return name;
  };
  const details = new Details(store, { upload, say, setHour: (hour) => setHour(hour) });
  const outliner = new WorldOutliner(store);

  let worldNames: readonly string[] = names;
  const picker = h('select', { title: 'Open a world' });
  const fillPicker = (list: readonly string[]): void => {
    worldNames = list;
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
      say(`Opening "${name}"…`);
      const loaded = await loadWorld(name, say);
      store.load(name, loaded.world, loaded.field, loaded.splats, loaded.scatter);
      savedAs = name;
      picker.value = name;
      history.replaceState(null, '', `?world=${encodeURIComponent(name)}`);
      say(`Opened "${name}".`);
    } catch (error) {
      say(error instanceof Error ? error.message : String(error), true);
    }
  };
  picker.addEventListener('change', () => void open(picker.value));

  let saving = false;
  const save = async (): Promise<void> => {
    if (saving) return;
    store.endStroke();
    if (store.issues().length > 0) {
      say('Fix the problems listed at the bottom of Details first.', true);
      return;
    }
    saving = true;
    say('Saving…');
    try {
      await saveWorld(store, savedAs);
      savedAs = store.fileName;
      history.replaceState(null, '', `?world=${encodeURIComponent(store.fileName)}`);
      say(`Saved ${store.fileName}.world.json (heights, painted layers and ${store.scatter.reduce((sum, list) => sum + list.length / 4, 0).toLocaleString('en')} models).`);
      store.files = await request<string[]>(FILES_API);
      fillPicker(await listWorlds());
      store.touch();
    } catch (error) {
      say(error instanceof Error ? error.message : String(error), true);
    } finally {
      saving = false;
    }
  };

  const create = async (): Promise<void> => {
    const name = await ask('Name of the new world (lowercase letters and dashes), e.g. "green-valley"', true);
    if (name === null) return;
    if (!NAME.test(name)) {
      say('Use lowercase letters, digits and dashes, e.g. "green-valley".', true);
      return;
    }
    if (!(await confirmDiscard())) return;
    const fresh = startingWorld(name.replace(/-/g, ' ').replace(/^./, (letter) => letter.toUpperCase()));
    store.load(name, fresh.world, fresh.field, fresh.splats, fresh.scatter);
    store.dirty = true;
    savedAs = null;
    fillPicker([...picker.options].map((option) => option.value));
    store.setTool('raise');
    say(`New world "${name}": sculpt it (1–5), import texture sets and models under the view. Not saved yet.`);
  };

  // --- Tools and brush ------------------------------------------------------------------------------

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

  const brushSlider = (label: string, title: string, min: number, max: number, step: number, get: () => number, set: (value: number) => void, format: (value: number) => string): { element: HTMLElement; sync: () => void } => {
    const input = h('input', { class: 'brush-range', attrs: { type: 'range', min: String(min), max: String(max), step: String(step) } });
    const value = h('span', { class: 'brush-value' });
    const sync = (): void => {
      input.value = String(get());
      value.textContent = format(get());
    };
    input.addEventListener('input', () => {
      set(input.valueAsNumber);
      sync();
    });
    sync();
    return { element: h('label', { class: 'brush-field', title }, h('span', { class: 'brush-label', text: label }), input, value), sync };
  };
  // Size on a square-root scale: fine control of small brushes.
  const size = brushSlider('Size', 'Brush radius ([ and ])', 1, 20, 0.05, () => Math.sqrt(store.brush.radius), (value) => (store.brush.radius = Math.round(value * value * 10) / 10), () => `${store.brush.radius} m`);
  const strength = brushSlider('Strength', 'Brush strength (- and =)', 0.02, 1, 0.01, () => store.brush.strength, (value) => (store.brush.strength = value), (value) => `${Math.round(value * 100)}%`);
  const falloff = brushSlider('Falloff', 'Soft edge of the brush', 0, 1, 0.01, () => store.brush.falloff, (value) => (store.brush.falloff = value), (value) => `${Math.round(value * 100)}%`);
  const brushOptions = h('div', { class: 'brush-options' }, icon('brush', 14), size.element, strength.element, falloff.element);
  const resizeBrush = (factor: number): void => {
    store.brush.radius = Math.round(Math.min(Math.max(store.brush.radius * factor, 1), 400) * 10) / 10;
    size.sync();
  };
  const changeStrength = (delta: number): void => {
    store.brush.strength = Math.round(Math.min(Math.max(store.brush.strength + delta, 0.02), 1) * 100) / 100;
    strength.sync();
  };

  // --- View: time of day, fog, foliage ------------------------------------------------------------

  const hour = h('input', { class: 'hour', attrs: { type: 'range', min: '0', max: '24', step: '0.05', title: 'Time of day shown (the start hour is in Time of Day)' } });
  hour.addEventListener('input', () => viewport.setHour(hour.valueAsNumber));
  const hourLabel = h('span', { class: 'hour-label' });
  const playButton = h('button', { class: 'pill-button', title: 'Run the day/night cycle in the view', on: { click: () => viewport.togglePlay(Number(speed.value)) } });
  const speed = h('select', { class: 'speed', title: 'Speed of the cycle in the view (1× = the world\'s day length)' }, ...SPEEDS.map(([value, text]) => h('option', { text, attrs: { value: String(value) } })));
  speed.value = '60';
  speed.addEventListener('change', () => viewport.setCycleSpeed(Number(speed.value)));
  const timePill = h('div', { class: 'pill sun-pill', title: 'Time of day' }, icon('sun', 14), hourLabel, hour, playButton, speed);
  const fogPill = pill({ icon: 'cloud', label: 'Fog', title: 'Show or hide the fog', onClick: () => viewport.toggleFog() });
  const foliagePill = pill({ icon: 'tree', label: 'Foliage', title: 'Show or hide the foliage (F)', onClick: () => viewport.toggleFoliage() });
  const framePill = pill({ icon: 'focus', label: 'Frame', title: 'Look at the whole terrain (Home)', onClick: () => viewport.frameWorld() });
  const setHour = (value: number): void => {
    hour.value = String(value);
    viewport.setHour(value);
  };

  const refreshTools = (): void => {
    setActive(toolButtons.values(), toolButtons.get(store.tool) ?? null);
    undoButton.disabled = !store.canUndo;
    redoButton.disabled = !store.canRedo;
    brushOptions.classList.toggle('disabled', store.tool === 'navigate');
    hour.value = String(viewport.hour);
    hourLabel.textContent = formatHour(viewport.hour);
    playButton.replaceChildren(icon(viewport.cyclePlaying ? 'pause' : 'play', 13));
    fogPill.classList.toggle('active', viewport.fogVisible);
    foliagePill.classList.toggle('active', viewport.foliageVisible);
  };
  viewport.onViewChange = refreshTools;
  viewport.onCursor = (text) => status.setInfo(text === '' ? info() : text);
  viewport.element.append(
    viewportBar([framePill, fogPill, foliagePill], [timePill]),
    h('div', { class: 'viewport-keys', text: 'Left: brush · Right drag: orbit · Middle drag: pan · Wheel: zoom · WASD QE: fly · 1–9 0: tools · [ ]: size · - =: strength · Shift: lower / erase · Esc: navigate' }),
  );

  // --- Menus, toolbar, panels ---------------------------------------------------------------------

  const menus = menuBar({
    icon: 'mountain',
    app: 'World Editor',
    menus: [
      {
        label: 'File',
        items: () => [
          { label: 'New World…', action: () => void create() },
          { label: 'Save World', shortcut: 'Ctrl+S', action: () => void save() },
          null,
          ...worldNames.map((name) => ({ label: `Open “${name}”`, action: () => void open(name), disabled: () => name === store.fileName })),
          null,
          { label: 'Import Texture Set…', action: () => catalog.importTexturesDialog() },
          { label: 'Import Models…', action: () => catalog.importModelsDialog() },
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
          { label: 'Terrain Settings', action: () => store.select({ kind: 'terrain' }) },
          { label: 'Water', action: () => store.select({ kind: 'water' }) },
          { label: 'Atmosphere', action: () => store.select({ kind: 'atmosphere' }) },
          { label: 'Clouds', action: () => store.select({ kind: 'clouds' }) },
          { label: 'Time of Day', action: () => store.select({ kind: 'time' }) },
        ],
      },
      {
        label: 'Tools',
        items: () => [
          ...TOOLS.map(([tool, , label, key]) => ({ label, shortcut: key, action: () => store.setTool(tool) })),
          null,
          { label: 'Bigger Brush', shortcut: ']', action: () => resizeBrush(1.25) },
          { label: 'Smaller Brush', shortcut: '[', action: () => resizeBrush(0.8) },
          { label: 'Stronger', shortcut: '=', action: () => changeStrength(0.05) },
          { label: 'Weaker', shortcut: '-', action: () => changeStrength(-0.05) },
        ],
      },
      {
        label: 'View',
        items: () => [
          { label: 'Frame the World', shortcut: 'Home', action: () => viewport.frameWorld() },
          { label: `${viewport.fogVisible ? 'Hide' : 'Show'} Fog`, action: () => viewport.toggleFog() },
          { label: `${viewport.foliageVisible ? 'Hide' : 'Show'} Foliage`, shortcut: 'F', action: () => viewport.toggleFoliage() },
          null,
          { label: viewport.cyclePlaying ? 'Stop the Day Cycle' : 'Play the Day Cycle', shortcut: 'P', action: () => viewport.togglePlay(Number(speed.value)) },
          { label: 'Dawn', action: () => setHour(6.2) },
          { label: 'Morning', action: () => setHour(9) },
          { label: 'Noon', action: () => setHour(12.5) },
          { label: 'Sunset', action: () => setHour(18.6) },
          { label: 'Night', action: () => setHour(23) },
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
    toolButton({ icon: 'plus', label: 'New World', title: 'Create a world file', onClick: () => void create() }),
    h('label', { class: 'toolbar-field', title: 'Open a world' }, icon('mountain', 14), picker),
    toolSeparator(),
    undoButton,
    redoButton,
    toolSeparator(),
    tools,
    toolSeparator(),
    brushOptions,
  );

  const detailsDock = dockPanel({ title: 'Details', icon: 'component', class: 'details', body: details.element });
  const side = split({ direction: 'column', first: outliner.element, second: detailsDock, fixed: 'first', size: 250, min: 100, id: 'world-outliner' });
  const center = split({ direction: 'column', first: viewport.element, second: catalog.element, fixed: 'second', size: 200, min: 110, id: 'world-catalog' });
  const workspace = split({ direction: 'row', first: center.element, second: side.element, fixed: 'second', size: 380, min: 260, id: 'world-side' });

  const info = (): string => {
    const issues = store.issues().length;
    const { terrain } = store.world;
    return `${terrain.size} m · ${terrain.resolution}² heights · ${terrain.layers.length} layers · ${store.world.foliage.length} foliage types · ${issues === 0 ? 'Valid' : `${issues} problem${issues === 1 ? '' : 's'}`} · ${store.dirty ? 'Unsaved changes' : 'Saved'}`;
  };
  const refresh = (): void => {
    menus.setDocument(store.fileName, store.dirty);
    document.title = `${store.dirty ? '• ' : ''}World editor`;
    // Keep the saved file in the address, so a reload reopens it.
    if (!store.dirty && savedAs === store.fileName) {
      const url = new URL(location.href);
      if (url.searchParams.get('world') !== store.fileName) {
        url.searchParams.set('world', store.fileName);
        history.replaceState(null, '', url);
      }
    }
    status.setInfo(info());
    refreshTools();
  };
  store.subscribe((source) => {
    if (source !== 'stroke') refresh();
  });

  const keys: Readonly<Record<string, Tool>> = Object.fromEntries(TOOLS.filter(([, , , key]) => key !== 'Esc').map(([tool, , , key]) => [`Digit${key}`, tool]));
  window.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.code === 'KeyS') {
      event.preventDefault();
      void save();
      return;
    }
    const target = event.target;
    if (target instanceof HTMLInputElement || target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement) return;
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
      case 'Escape':
        store.setTool('navigate');
        break;
      case 'BracketRight':
        resizeBrush(1.25);
        break;
      case 'BracketLeft':
        resizeBrush(0.8);
        break;
      case 'Equal':
      case 'NumpadAdd':
        changeStrength(0.05);
        break;
      case 'Minus':
      case 'NumpadSubtract':
        changeStrength(-0.05);
        break;
      case 'Home':
        viewport.frameWorld();
        break;
      case 'KeyF':
        viewport.toggleFoliage();
        break;
      case 'KeyP':
        viewport.togglePlay(Number(speed.value));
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
  document.body.textContent = `World editor failed to start: ${error instanceof Error ? error.message : String(error)}`;
});
