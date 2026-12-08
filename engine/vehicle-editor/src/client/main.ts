import type { Vehicle } from '@nox/formats';
import '@nox/editor-kit/base.css';
import { ask, h, request, uploadFile } from '@nox/editor-kit';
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
  const status = h('span', { class: 'status' });
  const say = (text: string, bad = false): void => {
    status.textContent = text;
    status.className = bad ? 'status bad' : 'status';
  };

  const upload = async (file: File): Promise<string | null> => {
    const name = await uploadFile(FILES_API, file, say);
    if (name !== null) panel.setFiles(await listFiles());
    return name;
  };

  const panel = new Panel(store, { upload });
  viewport.onModel = (meshNames, loaded) => panel.setMesh(meshNames, loaded);
  void listFiles().then((files) => panel.setFiles(files));

  const picker = h('select', { title: 'Open a vehicle' });
  const fillPicker = (list: readonly string[]): void => {
    const all = list.includes(store.fileName) ? list : [store.fileName, ...list];
    picker.replaceChildren(...all.map((name) => h('option', { text: name, attrs: { value: name } })));
    picker.value = store.fileName;
  };
  fillPicker(names);

  const confirmDiscard = async (): Promise<boolean> => !store.dirty || (await ask('Discard unsaved changes?', false)) !== null;

  picker.addEventListener('change', () => {
    const name = picker.value;
    void (async () => {
      if (!(await confirmDiscard())) {
        picker.value = store.fileName;
        return;
      }
      fetchVehicle(name).then((vehicle) => store.load(name, vehicle), (error: unknown) => say(String(error), true));
    })();
  });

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

  store.subscribe(() => {
    document.title = `${store.dirty ? '• ' : ''}Vehicle editor`;
  });
  window.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.code === 'KeyS') {
      event.preventDefault();
      void save();
    }
  });
  window.addEventListener('beforeunload', (event) => {
    if (store.dirty) event.preventDefault();
  });

  root.replaceChildren(
    h(
      'header',
      { class: 'topbar' },
      h('a', { class: 'back', text: '← Editors', attrs: { href: '/editor' } }),
      h('strong', { text: 'Vehicle editor' }),
      picker,
      h('button', { text: 'New vehicle', on: { click: () => void create() } }),
      h('button', { class: 'primary', text: 'Save (Ctrl+S)', on: { click: () => void save() } }),
      status,
      h('span', { class: 'keys', text: 'W move · E rotate · R scale · G snap · Esc deselect' }),
    ),
    h('main', { class: 'main' }, panel.element, viewport.element),
  );
}

main().catch((error: unknown) => {
  document.body.textContent = `Vehicle editor failed to start: ${error instanceof Error ? error.message : String(error)}`;
});
