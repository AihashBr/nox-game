import { furnitureCategories, openingTypes, roofTypes, type FloorLevel, type Furniture, type Material } from '@nox/formats';
import { ask, Fields, h } from '@nox/editor-kit';
import { wallLength } from '@nox/framework/internal';
import { polygonArea } from './plan';
import type { BuildingStore, Selection } from './store';

const IMAGE = /\.(png|jpe?g|webp)$/i;
const IMAGE_ACCEPT = '.png,.jpg,.jpeg,.webp';
const MODEL = /\.(glb|gltf)$/i;

type MapKey = 'map' | 'normalMap' | 'roughnessMap' | 'metalnessMap' | 'ormMap' | 'aoMap' | 'bumpMap' | 'emissiveMap';

const MAPS: readonly [MapKey, string][] = [
  ['map', 'Color map'],
  ['normalMap', 'Normal map'],
  ['roughnessMap', 'Roughness map'],
  ['metalnessMap', 'Metalness map'],
  ['ormMap', 'ORM map (AO·R·M)'],
  ['aoMap', 'AO map'],
  ['bumpMap', 'Height map'],
  ['emissiveMap', 'Emissive map'],
];

export interface DetailsHost {
  upload(file: File): Promise<string | null>;
  /** Saves a catalog item (its own file). */
  saveItem(name: string, data: Furniture): Promise<void>;
  say(text: string, bad?: boolean): void;
}

/** The Details panel: the settings of what is selected (or of the building and level). */
export class Details {
  readonly element = h('div', { class: 'panel' });
  private readonly f: Fields;
  private readonly itemFields: Fields;
  private readonly issuesBox = h('div', { class: 'issues' });
  private committing = false;
  private saveTimer = 0;

  constructor(
    private readonly store: BuildingStore,
    private readonly host: DetailsHost,
  ) {
    this.f = new Fields({
      commit: (change) => {
        this.committing = true;
        try {
          store.commit(change, 'panel');
        } finally {
          this.committing = false;
        }
      },
      select: () => {},
      upload: (file) => host.upload(file),
    });
    // Catalog items live in their own files: changes are saved a moment later.
    this.itemFields = new Fields({
      commit: (change) => {
        change();
        const selection = store.selection;
        if (selection?.kind !== 'item') return;
        const data = store.catalog.get(selection.name);
        if (data === undefined) return;
        window.clearTimeout(this.saveTimer);
        this.committing = true;
        store.catalogChanged();
        this.committing = false;
        this.saveTimer = window.setTimeout(() => {
          void host.saveItem(selection.name, data).then(
            () => host.say(`Saved ${selection.name}.furniture.json`),
            (error: unknown) => host.say(error instanceof Error ? error.message : String(error), true),
          );
        }, 500);
      },
      select: () => {},
      upload: (file) => host.upload(file),
    });
    store.subscribe((source) => {
      if (this.committing) {
        this.f.syncAll();
        this.showIssues();
        return;
      }
      if (source !== 'catalog' || store.selection?.kind === 'item' || store.selection?.kind === 'furniture') this.render();
    });
    this.render();
  }

  render(): void {
    this.f.reset();
    this.itemFields.reset();
    const lists = this.dataLists();
    const selection = this.store.selection;
    const body = selection === null ? this.buildingSections() : this.selectionSections(selection);
    this.element.replaceChildren(lists, ...body, this.issuesBox);
    this.showIssues();
  }

  private dataLists(): HTMLElement {
    const list = (id: string, pattern: RegExp): HTMLDataListElement => {
      const element = h('datalist', { attrs: { id: `list-${id}` } }, ...this.store.files.filter((file) => pattern.test(file)).map((file) => h('option', { attrs: { value: file } })));
      return element;
    };
    return h('div', { attrs: { hidden: '' } }, list('images', IMAGE), list('models', MODEL));
  }

  private section(title: string, open: boolean, children: (HTMLElement | null)[]): HTMLElement {
    const details = h('details', { class: 'section' }, h('summary', { text: title }), ...children);
    details.open = open;
    return details;
  }

  private hint(text: string): HTMLElement {
    return h('div', { class: 'hint', text });
  }

  /** A material drop-down: "(built-in)" or one of the building's materials. */
  private materialField(label: string, get: () => string | undefined, set: (value: string | undefined) => void, fallback = 'built-in'): HTMLElement {
    const options = [['', `(${fallback})`], ...Object.entries(this.store.building.materials).map(([id, item]) => [id, item.label === undefined ? id : `${item.label} (${id})`])];
    const input = h('select', {}, ...options.map(([value = '', text = '']) => h('option', { text, attrs: { value } })));
    const sync = (): void => {
      input.value = get() ?? '';
    };
    input.addEventListener('change', () => {
      this.committing = true;
      this.store.commit(() => set(input.value === '' ? undefined : input.value), 'panel');
      this.committing = false;
    });
    this.f.syncs.push(sync);
    sync();
    return this.f.label(label, input);
  }

  private button(text: string, title: string, onClick: () => void, variant = ''): HTMLButtonElement {
    return h('button', { class: variant, text, title, on: { click: onClick } });
  }

  // --- Nothing selected: the building and the level -------------------------------------------

  private buildingSections(): HTMLElement[] {
    const { building } = this.store;
    const level = this.store.currentLevel;
    const f = this.f;
    return [
      this.section('Building', true, [
        f.text('name', 'Name', () => building.name, (value) => (building.name = value)),
        f.check('Has an interior', () => building.interior, (value) => (building.interior = value)),
        this.hint(building.interior ? 'Rooms, furniture, stairs and opening doors are built.' : 'Only the outside is built: closed doors, dark windows (for background buildings).'),
        f.number('foundation', 'Foundation (m)', () => building.foundation, (value) => (building.foundation = Math.max(value, 0)), { min: 0, step: 0.05 }),
        this.materialField('Foundation material', () => building.foundationMaterial, (value) => (building.foundationMaterial = value)),
        f.number('grid', 'Grid (m)', () => building.gridSize, (value) => (building.gridSize = Math.max(value, 0.01)), { min: 0.01, step: 0.05 }),
      ]),
      this.levelSection(level),
      this.section('How to build', true, [
        this.hint('Wall (W): click corner after corner; double-click or Esc ends. Room (R): drag a rectangle; Shift+drag draws only a floor. Closed walls become rooms by themselves.'),
        this.hint('Door (D) / Window (N): click on a wall, then drag it along. Paint (P): pick a material below, click a wall face or floor; Shift+click paints the whole room; Alt+click picks a material.'),
        this.hint('Furniture (F): pick an item in the catalog; , and . turn it. Stairs (S) lead to the level above. Roof (O): drag a rectangle or click to cover the level.'),
        this.hint('C: walls up / cutaway / down · T: top view · PageUp/PageDown: level · Ctrl+Z / Ctrl+Y: undo / redo.'),
      ]),
    ];
  }

  private levelSection(level: FloorLevel): HTMLElement {
    const f = this.f;
    return this.section(`Level ${this.store.level} (of ${this.store.building.floors.length})`, true, [
      f.number('elevation', 'Elevation (m)', () => level.elevation, (value) => (level.elevation = value), { step: 0.1 }),
      f.number('height', 'Wall height (m)', () => level.height, (value) => (level.height = Math.max(value, 0.5)), { min: 0.5, step: 0.1 }),
      this.materialField('Default floor', () => level.floorMaterial, (value) => (level.floorMaterial = value)),
      this.materialField('Default ceiling', () => level.ceilingMaterial, (value) => (level.ceilingMaterial = value)),
      f.check('Ceilings', () => level.ceiling, (value) => (level.ceiling = value)),
      this.hint(`${level.walls.length} walls · ${level.rooms.length} rooms · ${level.furniture.length} items · ${level.stairs.length} stairs · ${level.roofs.length} roofs`),
    ]);
  }

  // --- A selection ----------------------------------------------------------------------------------

  private selectionSections(selection: Selection): HTMLElement[] {
    const { store } = this;
    const f = this.f;
    const remove = (label: string): HTMLElement =>
      h(
        'div',
        { class: 'buttons' },
        this.button(`Delete ${label}`, 'Delete (Del)', () => {
          store.deleteSelection();
        }, 'danger'),
        this.button('Deselect', 'Esc', () => store.select(null)),
      );

    if (selection.kind === 'material') {
      const item = store.building.materials[selection.id];
      return item === undefined ? [] : this.materialSections(selection.id, item);
    }
    if (selection.kind === 'item') {
      const item = store.catalog.get(selection.name);
      return item === undefined ? [] : this.itemSections(selection.name, item);
    }
    const level = store.building.floors[selection.level];
    if (level === undefined) return [];

    switch (selection.kind) {
      case 'wall': {
        const wall = level.walls[selection.index];
        if (wall === undefined) return [];
        return [
          this.section(`Wall ${wall.id}`, true, [
            this.hint(`Length ${wallLength(wall).toFixed(2)} m. Drag the orange ends to move them (corners move together).`),
            f.number('thickness', 'Thickness (m)', () => wall.thickness, (value) => (wall.thickness = Math.max(value, 0.02)), { min: 0.02, step: 0.05 }),
            f.check('Own height', () => wall.height !== undefined, (value) => (wall.height = value ? level.height : undefined)),
            ...(wall.height === undefined ? [] : [f.number('wall-height', 'Height (m)', () => wall.height ?? level.height, (value) => (wall.height = Math.max(value, 0.2)), { min: 0.2, step: 0.1 })]),
            this.materialField('Left face', () => wall.left, (value) => (wall.left = value)),
            this.materialField('Right face', () => wall.right, (value) => (wall.right = value)),
            h('div', { class: 'buttons' }, this.button('Swap faces', 'Swap the left and right materials', () => {
              this.f.syncs.length = 0;
              store.commit(() => ([wall.left, wall.right] = [wall.right, wall.left]));
            })),
            remove('wall'),
          ]),
          this.section(`Openings (${wall.openings.length})`, true, [
            ...wall.openings.map((hole, index) =>
              h('div', { class: 'list-row', on: { click: () => store.select({ kind: 'opening', level: selection.level, wall: selection.index, index }) } }, h('span', { class: 'label', text: `${hole.type} ${hole.width} × ${hole.height} m` }), h('span', { class: 'type', text: `at ${hole.offset} m` })),
            ),
            this.hint('Add doors and windows with the Door (D) and Window (N) tools.'),
          ]),
        ];
      }
      case 'opening': {
        const wall = level.walls[selection.wall];
        const hole = wall?.openings[selection.index];
        if (wall === undefined || hole === undefined) return [];
        return [
          this.section(`${hole.type[0]?.toUpperCase() ?? ''}${hole.type.slice(1)} in wall ${wall.id}`, true, [
            f.select('Type', openingTypes, () => hole.type, (value) => {
              const type = openingTypes.find((item) => item === value);
              if (type !== undefined) hole.type = type;
            }),
            f.number('offset', 'Center from wall start (m)', () => hole.offset, (value) => (hole.offset = value), { min: 0, step: 0.05 }),
            f.number('width', 'Width (m)', () => hole.width, (value) => (hole.width = Math.max(value, 0.1)), { min: 0.1, step: 0.05 }),
            f.number('height', 'Height (m)', () => hole.height, (value) => (hole.height = Math.max(value, 0.1)), { min: 0.1, step: 0.05 }),
            f.number('sill', 'Sill height (m)', () => hole.sill, (value) => (hole.sill = Math.max(value, 0)), { min: 0, step: 0.05 }),
            this.materialField('Frame and leaf', () => hole.frame, (value) => (hole.frame = value)),
            ...(hole.type === 'window'
              ? [f.vec2('Panes (columns, rows)', () => hole.panes, ([x, y]) => (hole.panes = [clampInt(x, 1, 8), clampInt(y, 1, 8)]), 1)]
              : []),
            ...(hole.type === 'door'
              ? [
                  f.check('Opens (at runtime)', () => hole.openable, (value) => (hole.openable = value)),
                  f.check('Opens to the other side', () => hole.flip, (value) => (hole.flip = value)),
                  f.check('Hinge at the other end', () => hole.hingeAtEnd, (value) => (hole.hingeAtEnd = value)),
                ]
              : []),
            f.fileField('model', 'Own model (optional)', () => hole.model ?? '', (value) => (hole.model = value === '' ? undefined : value), 'models', MODEL, '.glb,.gltf,.bin,.png,.jpg,.jpeg,.webp'),
            this.hint('Without a model, a door or window is built. A model is stretched to fill the opening.'),
            remove(hole.type),
          ]),
        ];
      }
      case 'room': {
        const room = level.rooms[selection.index];
        if (room === undefined) return [];
        return [
          this.section(`Room ${room.name === '' ? room.id : room.name}`, true, [
            f.text('room-name', 'Name', () => room.name, (value) => (room.name = value)),
            this.hint(`${polygonArea(room.points).toFixed(1)} m² · ${room.points.length} corners`),
            this.materialField('Floor', () => room.floor, (value) => (room.floor = value), 'level default'),
            this.materialField('Ceiling', () => room.ceiling, (value) => (room.ceiling = value), 'level default'),
            this.hint('Rooms follow the walls: they appear when walls close an area and split or merge with them.'),
            remove('room'),
          ]),
        ];
      }
      case 'furniture': {
        const item = level.furniture[selection.index];
        if (item === undefined) return [];
        const data = store.catalog.get(item.item);
        return [
          this.section(data?.name ?? item.item, true, [
            f.select('Item', [...new Set([item.item, ...store.catalog.keys()])].sort(), () => item.item, (value) => (item.item = value)),
            ...(data === undefined ? [this.hint(`"${item.item}.furniture.json" is missing: it shows as a pink box.`)] : []),
            f.vec3('Position (m)', () => item.position, (value) => (item.position = value)),
            f.number('rotation', 'Turn (°)', () => item.rotation, (value) => (item.rotation = value), { step: 15 }),
            f.check('Tint', () => item.tint !== undefined, (value) => (item.tint = value ? '#d8c3a5' : undefined)),
            ...(item.tint === undefined ? [] : [f.color('Tint color', () => item.tint ?? '#ffffff', (value) => (item.tint = value))]),
            this.hint('Drag it in the view; , and . turn it (Shift: 15°).'),
            h('div', { class: 'buttons' }, this.button('Edit catalog item', 'Its model, size, placement and light', () => store.select({ kind: 'item', name: item.item }))),
            remove('item'),
          ]),
        ];
      }
      case 'stairs': {
        const item = level.stairs[selection.index];
        if (item === undefined) return [];
        return [
          this.section('Stairs', true, [
            f.vec2('Start (x, z)', () => item.start, (value) => (item.start = value)),
            f.number('direction', 'Direction (°)', () => item.direction, (value) => (item.direction = value), { step: 90 }),
            f.number('stairs-width', 'Width (m)', () => item.width, (value) => (item.width = Math.max(value, 0.3)), { min: 0.3, step: 0.1 }),
            f.number('length', 'Length (m)', () => item.length, (value) => (item.length = Math.max(value, 0.5)), { min: 0.5, step: 0.1 }),
            this.materialField('Material', () => item.material, (value) => (item.material = value)),
            this.hint('They climb to the next level, whose floor gets an opening above them.'),
            remove('stairs'),
          ]),
        ];
      }
      case 'roof': {
        const roof = level.roofs[selection.index];
        if (roof === undefined) return [];
        return [
          this.section('Roof', true, [
            f.select('Shape', roofTypes, () => roof.type, (value) => {
              const type = roofTypes.find((item) => item === value);
              if (type !== undefined) roof.type = type;
            }),
            f.select('Ridge along', ['x', 'z'], () => roof.ridge, (value) => (roof.ridge = value === 'z' ? 'z' : 'x')),
            f.number('pitch', 'Slope (°)', () => roof.pitch, (value) => (roof.pitch = Math.min(Math.max(value, 0), 75)), { min: 0, max: 75, step: 5 }),
            f.number('overhang', 'Overhang (m)', () => roof.overhang, (value) => (roof.overhang = Math.max(value, 0)), { min: 0, step: 0.05 }),
            f.vec2('Corner min (x, z)', () => roof.min, (value) => (roof.min = value)),
            f.vec2('Corner max (x, z)', () => roof.max, (value) => (roof.max = value)),
            this.materialField('Roof material', () => roof.material, (value) => (roof.material = value)),
            this.materialField('Gable ends', () => roof.gable, (value) => (roof.gable = value), 'roof material'),
            this.hint('Drag the orange corners in the view. Use two roofs for an L-shaped house.'),
            remove('roof'),
          ]),
        ];
      }
    }
  }

  private materialSections(id: string, item: Material): HTMLElement[] {
    const { store } = this;
    const f = this.f;
    const users = countUses(store, id);
    return [
      this.section(`Material "${id}"`, true, [
        f.text('label', 'Name', () => item.label ?? '', (value) => (item.label = value === '' ? undefined : value)),
        f.color('Color', () => item.color, (value) => (item.color = value)),
        f.number('roughness', 'Roughness', () => item.roughness, (value) => (item.roughness = clamp01(value)), { min: 0, max: 1, step: 0.05 }),
        f.number('metalness', 'Metalness', () => item.metalness, (value) => (item.metalness = clamp01(value)), { min: 0, max: 1, step: 0.05 }),
        f.number('opacity', 'Opacity', () => item.opacity, (value) => (item.opacity = clamp01(value)), { min: 0, max: 1, step: 0.05 }),
        f.vec2('Repeat per meter', () => item.repeat, (value) => (item.repeat = value), 0.05),
        f.number('tex-rotation', 'Texture rotation (°)', () => item.rotation, (value) => (item.rotation = value), { step: 15 }),
        this.hint('Repeat 0.5 = the texture covers 2 m. Roughness and metalness multiply their maps.'),
      ]),
      this.section('Texture maps', true, [
        ...MAPS.map(([key, label]) => f.fileField(key, label, () => item[key] ?? '', (value) => (item[key] = value === '' ? undefined : value), 'images', IMAGE, IMAGE_ACCEPT)),
        f.vec2('Normal strength (x, y)', () => item.normalScale, (value) => (item.normalScale = value), 0.1),
        this.hint('DirectX normal maps (green flipped): use a negative y, e.g. 1, -1.'),
        f.number('ao', 'AO strength', () => item.aoIntensity, (value) => (item.aoIntensity = Math.max(value, 0)), { min: 0, step: 0.1 }),
        f.number('bump', 'Height strength', () => item.bumpScale, (value) => (item.bumpScale = value), { step: 0.5 }),
        f.color('Emissive color', () => item.emissive, (value) => (item.emissive = value)),
        f.number('emissive', 'Emissive strength', () => item.emissiveIntensity, (value) => (item.emissiveIntensity = Math.max(value, 0)), { min: 0, step: 0.5 }),
      ]),
      this.section('Use', true, [
        this.hint(`Used by ${users} surface${users === 1 ? '' : 's'}.`),
        h(
          'div',
          { class: 'buttons wrap' },
          this.button('Paint with it', 'Paint tool with this material', () => {
            store.paint = id;
            store.setTool('paint');
          }, 'primary'),
          this.button('Duplicate', 'A copy to vary', () => {
            let copy = `${id}-copy`;
            for (let i = 2; Object.hasOwn(store.building.materials, copy); i++) copy = `${id}-copy-${i}`;
            store.commit(() => (store.building.materials[copy] = structuredClone(item)));
            store.select({ kind: 'material', id: copy });
          }),
          this.button('Rename…', 'Change its id (every surface follows)', () => void this.renameMaterial(id)),
          this.button('Delete', users > 0 ? 'Surfaces using it go back to the built-in material' : 'Delete it', () => {
            store.commit(() => {
              replaceUses(store, id, undefined);
              Reflect.deleteProperty(store.building.materials, id);
            });
            if (store.paint === id) store.paint = null;
            store.select(null);
          }, 'danger'),
        ),
      ]),
    ];
  }

  private async renameMaterial(id: string): Promise<void> {
    const { store } = this;
    const name = await ask(`New id for "${id}" (lowercase letters, digits and dashes)`, true);
    if (name === null || name === id) return;
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) || Object.hasOwn(store.building.materials, name)) {
      this.host.say(`"${name}" is not a valid new id.`, true);
      return;
    }
    store.commit(() => {
      const item = store.building.materials[id];
      if (item === undefined) return;
      store.building.materials = Object.fromEntries(Object.entries(store.building.materials).map(([key, value]) => (key === id ? [name, item] : [key, value])));
      replaceUses(store, id, name);
    });
    if (store.paint === id) store.paint = name;
    store.select({ kind: 'material', id: name });
  }

  private itemSections(name: string, data: Furniture): HTMLElement[] {
    const f = this.itemFields;
    return [
      this.section(`Catalog item "${name}"`, true, [
        this.hint(`${name}.furniture.json — used by every building; changes are saved by themselves.`),
        f.text('item-name', 'Name', () => data.name, (value) => (data.name = value)),
        f.select('Category', furnitureCategories, () => data.category, (value) => {
          const category = furnitureCategories.find((item) => item === value);
          if (category !== undefined) data.category = category;
        }),
        f.select('Placement', ['floor', 'wall', 'surface', 'ceiling'], () => data.placement, (value) => {
          if (value === 'floor' || value === 'wall' || value === 'surface' || value === 'ceiling') data.placement = value;
        }),
        f.fileField('item-model', 'Model', () => data.model, (value) => (data.model = value), 'models', MODEL, '.glb,.gltf,.bin,.png,.jpg,.jpeg,.webp'),
        f.vec2('Footprint (w, d m)', () => data.footprint, (value) => (data.footprint = [Math.max(value[0], 0.01), Math.max(value[1], 0.01)]), 0.05),
        f.number('item-height', 'Height (m)', () => data.height, (value) => (data.height = Math.max(value, 0.01)), { min: 0.01, step: 0.05 }),
        f.vec3('Model offset', () => data.modelOffset, (value) => (data.modelOffset = value)),
        f.vec3('Model rotation (°)', () => data.modelRotation, (value) => (data.modelRotation = value)),
        f.number('item-scale', 'Model scale', () => data.scale, (value) => (data.scale = Math.max(value, 0.001)), { min: 0.001, step: 0.05 }),
        this.hint('The model should stand on the origin with its front towards +Z (the arrow of the placing ghost).'),
        f.check('Solid (collider)', () => data.collision, (value) => (data.collision = value)),
        f.text('description', 'Description', () => data.description, (value) => (data.description = value)),
      ]),
      this.section('Light (lamps)', true, [
        f.check('Gives light', () => data.light !== undefined, (value) => {
          data.light = value ? { color: '#ffd9a0', intensity: 4, distance: 6, offset: [0, data.height * 0.85, 0], shadows: false } : undefined;
          window.setTimeout(() => this.render(), 0);
        }),
        ...(data.light === undefined
          ? []
          : [
              f.color('Light color', () => data.light?.color ?? '#ffffff', (value) => data.light !== undefined && (data.light.color = value)),
              f.number('light-intensity', 'Intensity', () => data.light?.intensity ?? 0, (value) => data.light !== undefined && (data.light.intensity = Math.max(value, 0)), { min: 0, step: 0.5 }),
              f.number('light-distance', 'Reach (m)', () => data.light?.distance ?? 0, (value) => data.light !== undefined && (data.light.distance = Math.max(value, 0)), { min: 0, step: 0.5 }),
              f.vec3('Light position', () => data.light?.offset ?? [0, 0, 0], (value) => data.light !== undefined && (data.light.offset = value)),
              f.check('Casts shadows (costly)', () => data.light?.shadows ?? false, (value) => data.light !== undefined && (data.light.shadows = value)),
            ]),
      ]),
      h(
        'div',
        { class: 'buttons pad' },
        this.button('Place it', 'Furniture tool with this item', () => {
          this.store.item = name;
          this.store.setTool('furniture');
        }, 'primary'),
        this.button('Back', 'Deselect', () => this.store.select(null)),
      ),
    ];
  }

  private showIssues(): void {
    const issues = this.store.issues();
    this.issuesBox.replaceChildren(...issues.map((issue) => h('div', { class: 'issue', text: `${issue.path}: ${issue.message}` })));
  }
}

function clamp01(value: number): number {
  return Math.min(Math.max(value, 0), 1);
}

function clampInt(value: number, min: number, max: number): number {
  return Math.min(Math.max(Math.round(value), min), max);
}

/** Every place a material id is used: [object, key] pairs. */
function uses(store: BuildingStore): [Record<string, unknown>, string][] {
  const { building } = store;
  const result: [Record<string, unknown>, string][] = [[building, 'foundationMaterial']];
  for (const level of building.floors) {
    result.push([level, 'floorMaterial'], [level, 'ceilingMaterial']);
    for (const wall of level.walls) {
      result.push([wall, 'left'], [wall, 'right']);
      for (const hole of wall.openings) result.push([hole, 'frame']);
    }
    for (const room of level.rooms) result.push([room, 'floor'], [room, 'ceiling']);
    for (const stairs of level.stairs) result.push([stairs, 'material']);
    for (const roof of level.roofs) result.push([roof, 'material'], [roof, 'gable']);
  }
  return result;
}

function countUses(store: BuildingStore, id: string): number {
  return uses(store).filter(([object, key]) => object[key] === id).length;
}

/** Points every use of a material at another one (or none). */
function replaceUses(store: BuildingStore, id: string, next: string | undefined): void {
  for (const [object, key] of uses(store)) {
    if (object[key] !== id) continue;
    if (next === undefined) Reflect.deleteProperty(object, key);
    else object[key] = next;
  }
}

