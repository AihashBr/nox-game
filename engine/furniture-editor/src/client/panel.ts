import {
  colliderShapes,
  furnitureCategories,
  interactionShapes,
  interactionTriggers,
  type ColliderShapeData,
  type Furniture,
  type InteractionZone,
  type PropertyValue,
} from '@nox/formats';
import { Fields, h } from '@nox/editor-kit';
import {
  colliderFromBox,
  COMMON_ACTIONS,
  fitToBounds,
  footprintCollider,
  makeZone,
  normalizeCollider,
  normalizeZone,
  suggestedZone,
  uniqueId,
  ZONE_PRESETS,
  zonePresetNames,
  type ZonePresetName,
} from '../shapes';
import type { FurnitureStore } from './store';
import type { Viewport } from './viewport';

const PLACEMENTS: readonly Furniture['placement'][] = ['floor', 'wall', 'surface', 'ceiling'];
const MODEL = /\.(glb|gltf)$/i;
/** Most colliders made by "one per part" (more slows physics down for little gain). */
const MAX_PART_COLLIDERS = 16;

/** Disables a button while the item has no model. */
function needsModel(button: HTMLButtonElement, loaded: boolean): HTMLButtonElement {
  button.disabled = !loaded;
  if (!loaded) button.title = 'Needs a model';
  return button;
}

/** The Details panel: every field of the item, its colliders and its interaction zones. */
export class Panel {
  readonly element = document.createElement('div');

  private readonly f: Fields;
  private readonly lists = new Map<string, HTMLDataListElement>();
  private readonly issuesBox = h('div', { class: 'issues' });
  private readonly testBox = h('div', { class: 'hint test-result' });
  private modelLoaded = false;
  private shape: ColliderShapeData['shape'] = 'box';
  private preset: ZonePresetName = 'front';
  private layout = '';

  constructor(
    private readonly store: FurnitureStore,
    private readonly viewport: Viewport,
    files: { upload(file: File): Promise<string | null> },
    private readonly say: (text: string, bad?: boolean) => void,
  ) {
    this.f = new Fields({
      commit: (change) => store.commit(change, 'panel'),
      select: (id) => store.select(id),
      upload: (file) => files.upload(file),
    });
    this.element.className = 'panel';
    for (const id of ['models', 'actions']) {
      const list = document.createElement('datalist');
      list.id = `list-${id}`;
      this.lists.set(id, list);
    }
    this.lists.get('actions')?.replaceChildren(...COMMON_ACTIONS.map((action) => h('option', { attrs: { value: action } })));
    store.subscribe((source) => {
      if (source === 'load' || source === 'history' || this.layoutKey() !== this.layout) this.render();
      else this.f.syncAll();
      this.showIssues();
      this.showTest();
      this.highlightSelection();
    });
    this.render();
  }

  /** Files found in the buildings folder, to suggest in the model field. */
  setFiles(files: readonly string[]): void {
    this.lists.get('models')?.replaceChildren(...files.filter((file) => MODEL.test(file)).map((file) => h('option', { attrs: { value: file } })));
  }

  setModelLoaded(loaded: boolean): void {
    if (loaded === this.modelLoaded) return;
    this.modelLoaded = loaded;
    this.render();
  }

  /** Everything that changes which fields exist (counts, optional parts), not their values. */
  private layoutKey(): string {
    const item = this.store.furniture;
    return JSON.stringify([
      item.collision,
      item.colliders.map((collider) => collider.shape),
      item.interactions.map((zone) => [zone.shape, zone.anchor !== undefined, Object.keys(zone.data).length]),
      item.light !== undefined,
      this.store.tester.enabled,
    ]);
  }

  // --- Layout -----------------------------------------------------------------

  private render(): void {
    this.f.reset();
    this.layout = this.layoutKey();
    const item = this.store.furniture;
    this.element.replaceChildren(
      ...this.lists.values(),
      this.section('Item', true, ['model'], [
        this.f.text('name', 'Name', () => item.name, (v) => (item.name = v)),
        this.f.text('description', 'Description', () => item.description, (v) => (item.description = v)),
        this.f.fileField('model', 'Model (glb/gltf)', () => item.model, (v) => (item.model = v), 'models', MODEL, '.glb,.gltf,.bin,.png,.jpg,.jpeg,.webp'),
        h('div', {
          class: 'hint',
          text: this.modelLoaded ? 'Its front must face +Z (the arrow on the floor).' : 'Model not found: showing a box. Put the file in src/game/buildings/ or import it.',
        }),
        this.f.select('Category', furnitureCategories, () => item.category, (v) => (item.category = v as Furniture['category'])),
        this.f.select('Placement', PLACEMENTS, () => item.placement, (v) => (item.placement = v as Furniture['placement'])),
        this.f.vec2('Footprint (W × D)', () => item.footprint, (v) => (item.footprint = [Math.max(v[0], 0.01), Math.max(v[1], 0.01)]), 0.05),
        this.f.number('height', 'Height', () => item.height, (v) => (item.height = Math.max(v, 0.01)), { min: 0.01, step: 0.05 }),
        h('button', {
          text: 'Fit to the model',
          title: 'Footprint and height from the model size; moves the model so its bottom center is the origin',
          on: { click: () => this.fitItem() },
        }),
        this.f.vec3('Model position', () => item.modelOffset, (v) => (item.modelOffset = v), 'model'),
        this.f.vec3('Model rotation (°)', () => item.modelRotation, (v) => (item.modelRotation = v), 'model'),
        this.f.number('scale', 'Model scale', () => item.scale, (v) => (item.scale = Math.max(v, 0.001)), { min: 0.001, step: 0.1 }),
      ]),
      this.collisionSection(),
      this.interactionSection(),
      this.lightSection(),
      this.testSection(),
      this.issuesBox,
    );
    this.showIssues();
    this.showTest();
    this.highlightSelection();
  }

  private section(title: string, open: boolean, handles: readonly string[], children: (Node | string)[]): HTMLElement {
    const details = h('details', { class: 'section', attrs: { 'data-handles': handles.join(' ') } }, h('summary', { text: title }), ...children);
    details.open = open;
    return details;
  }

  // --- Collision ----------------------------------------------------------------

  private collisionSection(): HTMLElement {
    const item = this.store.furniture;
    const shapePicker = h('select', { attrs: { name: 'new-shape' } }, ...colliderShapes.map((shape) => h('option', { text: shape, attrs: { value: shape } })));
    shapePicker.value = this.shape;
    shapePicker.addEventListener('change', () => (this.shape = shapePicker.value as ColliderShapeData['shape']));
    const children: (Node | string)[] = [
      this.f.check('Solid (the player and cars bump into it)', () => item.collision, (v) => (item.collision = v)),
    ];
    if (item.collision) {
      children.push(
        h('div', {
          class: 'hint',
          text:
            item.colliders.length === 0
              ? 'No shapes: the game uses one box of footprint × height (dashed). Add shapes to follow the model closely, e.g. a table top and four legs.'
              : 'Orange shapes are solid. Select one to move (W), turn (E) or resize (R) it.',
        }),
        h(
          'div',
          { class: 'buttons wrap' },
          shapePicker,
          h('button', { text: 'Add shape', title: 'A shape the size of the footprint', on: { click: () => this.addCollider() } }),
          needsModel(h('button', { text: 'Fit to model', title: 'One shape around the whole model', on: { click: () => this.fitCollider() } }), this.modelLoaded),
          needsModel(h('button', { text: 'One per part', title: 'A box around each part (mesh) of the model', on: { click: () => this.colliderPerPart() } }), this.modelLoaded),
        ),
        ...item.colliders.map((collider, index) => this.colliderGroup(collider, index)),
      );
      if (item.colliders.length > 0) {
        children.push(h('button', { text: 'Remove all shapes', title: 'Back to the footprint box', on: { click: () => this.store.action(() => (item.colliders = [])) } }));
      }
    }
    return this.section('Collision', true, item.colliders.map((_collider, index) => `collider:${index}`), children);
  }

  private colliderGroup(collider: ColliderShapeData, index: number): HTMLElement {
    const id = `collider:${index}`;
    const round = collider.shape !== 'box';
    return h(
      'div',
      { class: 'group', attrs: { 'data-handles': id } },
      h(
        'div',
        { class: 'group-head' },
        h('h4', { text: `Shape ${index + 1}` }),
        h('button', { class: 'small', text: '◎', title: 'Select in the view', on: { click: () => this.store.select(id) } }),
        h('button', { class: 'small', text: '⧉', title: 'Duplicate', on: { click: () => this.duplicateCollider(index) } }),
        h('button', { class: 'small danger', text: '✕', title: 'Delete', on: { click: () => this.store.action(() => this.store.furniture.colliders.splice(index, 1)) } }),
      ),
      this.f.select('Shape', colliderShapes, () => collider.shape, (v) => {
        collider.shape = v as ColliderShapeData['shape'];
        normalizeCollider(collider);
      }),
      this.f.vec3('Center', () => collider.position, (v) => (collider.position = v), id),
      round
        ? this.f.vec2(collider.shape === 'sphere' ? 'Diameter, —' : 'Diameter, height', () => [collider.size[0], collider.size[1]], (v) => {
            collider.size = [v[0], v[1], v[0]];
            normalizeCollider(collider);
          }, 0.05)
        : this.f.vec3('Size (W, H, D)', () => collider.size, (v) => {
            collider.size = v;
            normalizeCollider(collider);
          }),
      this.f.number('rot', 'Turn (°)', () => collider.rotation, (v) => (collider.rotation = v), { step: 15 }),
    );
  }

  private addCollider(): void {
    const item = this.store.furniture;
    this.store.action(() => item.colliders.push(footprintCollider(item, this.shape)));
    this.store.select(`collider:${item.colliders.length - 1}`);
  }

  private duplicateCollider(index: number): void {
    const item = this.store.furniture;
    const source = item.colliders[index];
    if (source === undefined) return;
    const copy = structuredClone(source);
    copy.position = [copy.position[0] + 0.2, copy.position[1], copy.position[2]];
    this.store.action(() => item.colliders.splice(index + 1, 0, copy));
    this.store.select(`collider:${index + 1}`);
  }

  private fitCollider(): void {
    const bounds = this.viewport.modelBounds();
    if (bounds === null) return;
    const item = this.store.furniture;
    this.store.action(() => item.colliders.push(colliderFromBox(this.shape, bounds.min, bounds.max)));
    this.store.select(`collider:${item.colliders.length - 1}`);
  }

  private colliderPerPart(): void {
    const parts = this.viewport.partBounds();
    if (parts.length === 0) return;
    // Largest parts first: tiny details (handles, screws) do not need to be solid.
    const sized = parts
      .map((part) => ({ part, volume: (part.max[0] - part.min[0]) * (part.max[1] - part.min[1]) * (part.max[2] - part.min[2]) }))
      .sort((a, b) => b.volume - a.volume)
      .slice(0, MAX_PART_COLLIDERS);
    this.store.action(() => (this.store.furniture.colliders = sized.map(({ part }) => colliderFromBox('box', part.min, part.max))));
    this.say(`${sized.length} boxes made from ${parts.length} parts${parts.length > MAX_PART_COLLIDERS ? ` (the ${MAX_PART_COLLIDERS} largest)` : ''}. Delete the ones you do not need.`);
  }

  private fitItem(): void {
    const bounds = this.viewport.modelBounds();
    if (bounds === null) {
      this.say('Load a model first.', true);
      return;
    }
    const item = this.store.furniture;
    const fit = fitToBounds(bounds.min, bounds.max, item.modelOffset);
    this.store.action(() => Object.assign(item, fit));
    this.say(`Fitted: ${fit.footprint[0]} × ${fit.footprint[1]} m, ${fit.height} m tall.`);
  }

  // --- Interactions ---------------------------------------------------------------

  private interactionSection(): HTMLElement {
    const item = this.store.furniture;
    const presetPicker = h(
      'select',
      { attrs: { name: 'zone-preset' }, title: 'Where the new area goes' },
      ...zonePresetNames.map((name) => h('option', { text: ZONE_PRESETS[name].label, attrs: { value: name, title: ZONE_PRESETS[name].description } })),
    );
    presetPicker.value = this.preset;
    presetPicker.addEventListener('change', () => (this.preset = presetPicker.value as ZonePresetName));
    const suggestion = suggestedZone(item.category, `${this.store.fileName} ${item.name}`);
    const handles = item.interactions.flatMap((zone) => [`zone:${zone.id}`, `anchor:${zone.id}`]);
    return this.section('Interactions', true, handles, [
      h('div', {
        class: 'hint',
        text: 'Areas where the player can use the item. Inside one, the game shows the prompt and runs src/game/interactions/<action>.interaction.ts. The same script serves every item with that action.',
      }),
      h(
        'div',
        { class: 'buttons wrap' },
        presetPicker,
        h('button', { text: 'Add area', title: 'Add an interaction area', on: { click: () => this.addZone(this.preset) } }),
        ...(suggestion === null
          ? []
          : [
              h('button', {
                text: `Suggested: ${suggestion.label}`,
                title: `${ZONE_PRESETS[suggestion.preset].label}, action "${suggestion.action}"`,
                on: { click: () => this.addZone(suggestion.preset, suggestion.action, suggestion.label) },
              }),
            ]),
      ),
      ...item.interactions.map((zone, index) => this.zoneGroup(zone, index)),
    ]);
  }

  private zoneGroup(zone: InteractionZone, index: number): HTMLElement {
    const store = this.store;
    // The handle ids follow the zone id, which can be renamed: read it when used.
    const zoneId = (): string => `zone:${zone.id}`;
    const anchorId = (): string => `anchor:${zone.id}`;
    const group = h(
      'div',
      { class: 'group', attrs: { 'data-handles': `${zoneId()} ${anchorId()}` } },
      h(
        'div',
        { class: 'group-head' },
        h('h4', { text: `Area ${index + 1}` }),
        h('button', { class: 'small', text: '◎', title: 'Select in the view', on: { click: () => store.select(zoneId()) } }),
        h('button', { class: 'small', text: '⧉', title: 'Duplicate', on: { click: () => this.duplicateZone(index) } }),
        h('button', { class: 'small danger', text: '✕', title: 'Delete', on: { click: () => store.action(() => store.furniture.interactions.splice(index, 1)) } }),
      ),
      this.f.text('id', 'Id', () => zone.id, (v) => {
        const wasSelected = store.selection;
        const old = zone.id;
        zone.id = v;
        if (wasSelected === `zone:${old}`) store.selection = `zone:${v}`;
        if (wasSelected === `anchor:${old}`) store.selection = `anchor:${v}`;
        group.setAttribute('data-handles', `${zoneId()} ${anchorId()}`);
      }),
      this.f.text('action', 'Action (script)', () => zone.action, (v) => (zone.action = v), 'actions'),
      this.f.text('label', 'Prompt', () => zone.label, (v) => (zone.label = v)),
      h('div', { class: 'hint', text: `Runs src/game/interactions/${zone.action}.interaction.ts. Empty prompt: the script decides.` }),
      this.f.select('Trigger', interactionTriggers, () => zone.trigger, (v) => (zone.trigger = v as InteractionZone['trigger'])),
      this.f.select('Area shape', interactionShapes, () => zone.shape, (v) => {
        zone.shape = v as InteractionZone['shape'];
        normalizeZone(zone);
      }),
      this.f.vec3('Position (bottom)', () => zone.position, (v) => (zone.position = v), zoneId()),
      zone.shape === 'round'
        ? this.f.vec2('Diameter, height', () => [zone.size[0], zone.size[1]], (v) => {
            zone.size = [v[0], v[1], v[0]];
            normalizeZone(zone);
          }, 0.05)
        : this.f.vec3('Size (W, H, D)', () => zone.size, (v) => {
            zone.size = v;
            normalizeZone(zone);
          }),
      this.f.number('rot', 'Turn (°)', () => zone.rotation, (v) => (zone.rotation = v), { step: 15 }),
      this.f.slider('facing', 'Must look within (°)', () => zone.facing, (v) => (zone.facing = v), { min: 0, max: 180, step: 5 }),
      this.f.number('priority', 'Priority', () => zone.priority, (v) => (zone.priority = Math.round(v)), { step: 1 }),
      this.f.check('Anchor (where the character stands, sits or lies)', () => zone.anchor !== undefined, (v) => {
        if (!v) delete zone.anchor;
        else zone.anchor = { position: [0, Math.min(0.45, this.store.furniture.height), 0], rotation: 0 };
      }),
    );
    const anchor = zone.anchor;
    if (anchor !== undefined) {
      group.append(
        this.f.vec3('Anchor position', () => anchor.position, (v) => (anchor.position = v), anchorId()),
        this.f.number('anchor-rot', 'Anchor facing (°)', () => anchor.rotation, (v) => (anchor.rotation = v), { step: 15 }),
      );
    }
    group.append(this.dataEditor(zone));
    return group;
  }

  /** Key / value rows of `zone.data` (given to the script). Values are read as numbers and booleans when they look like one. */
  private dataEditor(zone: InteractionZone): HTMLElement {
    const box = h('div', { class: 'data' }, h('span', { class: 'hint', text: 'Values for the script' }));
    const parse = (text: string): PropertyValue => {
      if (text === 'true' || text === 'false') return text === 'true';
      const number = Number(text);
      return text.trim() !== '' && Number.isFinite(number) ? number : text;
    };
    for (const [key, value] of Object.entries(zone.data)) {
      const keyInput = h('input', { attrs: { type: 'text', value: key, placeholder: 'name' } });
      const valueInput = h('input', { attrs: { type: 'text', value: typeof value === 'object' ? JSON.stringify(value) : String(value), placeholder: 'value' } });
      keyInput.addEventListener('change', () => {
        const name = keyInput.value.trim();
        if (name === '' || name === key || Object.hasOwn(zone.data, name)) {
          keyInput.value = key;
          return;
        }
        this.store.action(() => {
          zone.data = Object.fromEntries(Object.entries(zone.data).map(([k, v]) => [k === key ? name : k, v]));
        });
      });
      valueInput.addEventListener('input', () => this.store.commit(() => (zone.data[key] = parse(valueInput.value)), 'panel'));
      box.append(
        h(
          'div',
          { class: 'data-row' },
          keyInput,
          valueInput,
          h('button', { class: 'small danger', text: '✕', title: 'Remove', on: { click: () => this.store.action(() => delete zone.data[key]) } }),
        ),
      );
    }
    box.append(
      h('button', {
        class: 'small',
        text: '+ Value',
        title: 'Add a value given to the script, e.g. book = diary',
        on: { click: () => this.store.action(() => (zone.data[uniqueId('value', Object.keys(zone.data))] = '')) },
      }),
    );
    return box;
  }

  private addZone(preset: ZonePresetName, action?: string, label?: string): void {
    const item = this.store.furniture;
    const zone = makeZone(preset, item, { ...(action === undefined ? {} : { action }), ...(label === undefined ? {} : { label }) });
    this.store.action(() => item.interactions.push(zone));
    this.store.select(`zone:${zone.id}`);
  }

  private duplicateZone(index: number): void {
    const item = this.store.furniture;
    const source = item.interactions[index];
    if (source === undefined) return;
    const copy = structuredClone(source);
    copy.id = uniqueId(source.id, item.interactions.map((zone) => zone.id));
    copy.position = [copy.position[0] + 0.3, copy.position[1], copy.position[2]];
    this.store.action(() => item.interactions.splice(index + 1, 0, copy));
    this.store.select(`zone:${copy.id}`);
  }

  // --- Light and test ---------------------------------------------------------------

  private lightSection(): HTMLElement {
    const item = this.store.furniture;
    const children: (Node | string)[] = [
      this.f.check('Gives light (lamp)', () => item.light !== undefined, (v) => {
        if (!v) delete item.light;
        else item.light = { color: '#ffd9a0', intensity: 4, distance: 6, offset: [0, Math.round(item.height * 85) / 100, 0], shadows: false };
      }),
    ];
    const light = item.light;
    if (light !== undefined) {
      children.push(
        this.f.color('Color', () => light.color, (v) => (light.color = v)),
        this.f.number('intensity', 'Intensity', () => light.intensity, (v) => (light.intensity = Math.max(v, 0)), { min: 0, step: 0.5 }),
        this.f.number('distance', 'Reach (m)', () => light.distance, (v) => (light.distance = Math.max(v, 0)), { min: 0, step: 0.5 }),
        this.f.vec3('Position', () => light.offset, (v) => (light.offset = v), 'light'),
        this.f.check('Casts shadows', () => light.shadows, (v) => (light.shadows = v)),
      );
    }
    return this.section('Light', item.light !== undefined, ['light'], children);
  }

  private testSection(): HTMLElement {
    const tester = this.store.tester;
    const toggle = h('input', { attrs: { type: 'checkbox' } });
    toggle.checked = tester.enabled;
    toggle.addEventListener('change', () => {
      this.store.moveTester(() => {
        tester.enabled = toggle.checked;
        // In front of the item, looking at it.
        if (tester.enabled) Object.assign(tester, { position: [0, 0, Math.round((this.store.furniture.footprint[1] / 2 + 0.5) * 100) / 100], yaw: 0 });
      }, 'panel');
      this.store.select(toggle.checked ? 'tester' : null);
    });
    return this.section('Test', tester.enabled, ['tester'], [
      h('label', { class: 'row' }, toggle, h('span', { text: 'Test player' })),
      h('div', { class: 'hint', text: 'A pretend player (pink). Move it (W) and turn it (E): the area the interact key would use turns yellow, as in the game.' }),
      this.testBox,
    ]);
  }

  private showTest(): void {
    if (!this.store.tester.enabled) {
      this.testBox.textContent = '';
      return;
    }
    const result = this.store.test();
    const zone = this.store.furniture.interactions.find((item) => item.id === result.focused);
    const walkIns = [...result.inside].filter((id) => this.store.furniture.interactions.find((item) => item.id === id)?.trigger === 'enter');
    const lines = [
      zone === undefined ? 'No prompt here.' : `Prompt: “E  ${zone.label === '' ? zone.action : zone.label}” → ${zone.action}.interaction.ts`,
      ...(walkIns.length > 0 ? [`Walk-in areas running: ${walkIns.join(', ')}`] : []),
      ...(result.facingAway.size > 0 ? [`Inside but not looking at the item: ${[...result.facingAway].join(', ')}`] : []),
    ];
    this.testBox.textContent = lines.join('\n');
  }

  // --- Selection and issues ---------------------------------------------------------

  private highlightSelection(): void {
    const { selection } = this.store;
    let first: Element | null = null;
    for (const element of this.element.querySelectorAll('[data-handles]')) {
      const match = selection !== null && (element.getAttribute('data-handles') ?? '').split(' ').includes(selection);
      element.classList.toggle('selected', match);
      if (match && element.classList.contains('group') && first === null) first = element;
    }
    first?.scrollIntoView({ block: 'nearest' });
  }

  private showIssues(): void {
    const issues = this.store.issues();
    this.issuesBox.replaceChildren(
      ...(issues.length === 0
        ? [h('div', { class: 'ok', text: '✔ Valid' })]
        : [
            h('div', { class: 'bad', text: `${issues.length} problem${issues.length === 1 ? '' : 's'} to fix before saving:` }),
            ...issues.map((issue) => h('div', { class: 'issue', text: `${issue.path}: ${issue.message}` })),
          ]),
    );
  }
}
