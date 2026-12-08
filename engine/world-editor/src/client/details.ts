import { renderQualities, renderStyles, terrainResolutions, type FoliageType, type RenderQuality, type TerrainLayer } from '@nox/formats';
import { ask, Fields, h } from '@nox/editor-kit';
import { formatHour } from '@nox/framework';
import { encodeHeights } from '@nox/framework/internal';
import {
  autoPaintAll,
  clearFoliage,
  fillFoliage,
  fillWithLayer,
  flattenAll,
  generate,
  importHeights,
  moveLayer,
  removeFoliage,
  removeLayer,
  setResolution,
  setSize,
  setSplatResolution,
} from './actions';
import { SKY_PRESETS, WATER_PRESETS } from './presets';
import type { WorldStore } from './store';

function qualityOf(value: string): RenderQuality {
  return renderQualities.find((quality) => quality === value) ?? 'medium';
}

const IMAGE = /\.(png|jpe?g|webp)$/i;
const IMAGE_ACCEPT = '.png,.jpg,.jpeg,.webp';
const MODEL = /\.(glb|gltf)$/i;

type LayerMap = 'map' | 'normalMap' | 'roughnessMap' | 'aoMap' | 'ormMap';
const LAYER_MAPS: readonly [LayerMap, string][] = [
  ['map', 'Color map'],
  ['normalMap', 'Normal map'],
  ['roughnessMap', 'Roughness map'],
  ['aoMap', 'AO map'],
  ['ormMap', 'ORM map (AO·R·-)'],
];

export interface DetailsHost {
  upload(file: File): Promise<string | null>;
  say(text: string, bad?: boolean): void;
  /** Shows a time of day in the view. */
  setHour(hour: number): void;
}

/** The Details panel: the settings of what is selected in the Outliner or the catalog. */
export class Details {
  readonly element = h('div', { class: 'panel' });
  private readonly f: Fields;
  private readonly issuesBox = h('div', { class: 'issues' });
  private committing = false;
  private readonly heightPicker = h('input', { attrs: { type: 'file', accept: '.r16,.raw,.png,.jpg,.jpeg,.webp' } });

  constructor(
    private readonly store: WorldStore,
    private readonly host: DetailsHost,
  ) {
    this.f = new Fields({
      commit: (change) => {
        this.committing = true;
        try {
          store.commit(change, { merge: 'panel' });
        } finally {
          this.committing = false;
        }
      },
      select: () => {},
      upload: (file) => host.upload(file),
    });
    this.heightPicker.hidden = true;
    this.heightPicker.addEventListener('change', () => {
      const file = this.heightPicker.files?.[0];
      this.heightPicker.value = '';
      if (file !== undefined) void this.importHeightmap(file);
    });
    store.subscribe((source, change) => {
      if (this.committing) {
        this.f.syncAll();
        this.showIssues();
        return;
      }
      if (source === 'stroke') return;
      if (source === 'edit' && !change.json && !['terrain', 'foliage', 'layer'].includes(store.selection.kind)) {
        this.showIssues();
        return;
      }
      this.render();
    });
    this.render();
  }

  render(): void {
    this.f.reset();
    const selection = this.store.selection;
    let body: HTMLElement[] = [];
    switch (selection.kind) {
      case 'terrain':
        body = this.terrainSections();
        break;
      case 'layer': {
        const layer = this.store.world.terrain.layers[selection.index];
        body = layer === undefined ? [] : this.layerSections(layer, selection.index);
        break;
      }
      case 'foliage': {
        const type = this.store.world.foliage[selection.index];
        body = type === undefined ? [] : this.foliageSections(type, selection.index);
        break;
      }
      case 'water':
        body = this.waterSections();
        break;
      case 'atmosphere':
        body = this.atmosphereSections();
        break;
      case 'clouds':
        body = this.cloudSections();
        break;
      case 'time':
        body = this.timeSections();
        break;
    }
    this.element.replaceChildren(this.dataLists(), ...body, this.heightPicker, this.issuesBox);
    this.showIssues();
  }

  private dataLists(): HTMLElement {
    const list = (id: string, pattern: RegExp): HTMLDataListElement =>
      h('datalist', { attrs: { id: `list-${id}` } }, ...this.store.files.filter((file) => pattern.test(file)).map((file) => h('option', { attrs: { value: file } })));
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

  private button(text: string, title: string, onClick: () => void, variant = ''): HTMLButtonElement {
    return h('button', { class: variant, text, title, on: { click: onClick } });
  }

  /** A drop-down whose change is a bigger edit (not a plain field). */
  private choice(label: string, options: readonly (readonly [string, string])[], value: string, onChange: (value: string) => void): HTMLElement {
    const input = h('select', {}, ...options.map(([key, text]) => h('option', { text, attrs: { value: key } })));
    input.value = value;
    input.addEventListener('change', () => onChange(input.value));
    return this.f.label(label, input);
  }

  // --- Terrain ------------------------------------------------------------------------------------

  private terrainSections(): HTMLElement[] {
    const { store } = this;
    const { world } = store;
    const terrain = world.terrain;
    const f = this.f;
    const [low, high] = store.field.range();
    const size = h('input', { attrs: { type: 'number', min: '16', step: '16' } });
    size.value = String(terrain.size);
    size.addEventListener('change', () => {
      const value = size.valueAsNumber;
      if (Number.isFinite(value) && value >= 16) setSize(store, value);
      else size.value = String(store.world.terrain.size);
    });
    const spacing = store.field.spacing;
    const instances = store.scatter.reduce((sum, list) => sum + list.length / 4, 0);
    return [
      this.section('World', true, [
        f.text('name', 'Name', () => world.name, (value) => (world.name = value)),
        this.hint(`${terrain.layers.length} layers · ${world.foliage.length} foliage types · ${instances.toLocaleString('en')} instances`),
      ]),
      this.section('Terrain', true, [
        f.label('Size (m)', size),
        this.choice(
          'Resolution',
          terrainResolutions.map((value) => [String(value), `${value} × ${value}`] as const),
          String(terrain.resolution),
          (value) => setResolution(store, Number(value)),
        ),
        this.hint(`A height every ${spacing.toFixed(2)} m. Heights from ${low.toFixed(1)} to ${high.toFixed(1)} m.`),
        this.choice(
          'Paint resolution',
          [256, 512, 1024, 2048].map((value) => [String(value), `${value} px (${(terrain.size / value).toFixed(2)} m)`] as const),
          String(store.splats.resolution),
          (value) => setSplatResolution(store, Number(value)),
        ),
        f.select('Texture size', ['256', '512', '1024', '2048'], () => String(terrain.textureSize), (value) => (terrain.textureSize = Number(value) as typeof terrain.textureSize)),
        f.check('Casts shadows', () => terrain.castShadows, (value) => (terrain.castShadows = value)),
      ]),
      this.section('Heights', true, [
        h(
          'div',
          { class: 'buttons wrap' },
          this.button('Generate hills…', 'Replace the heights with rolling hills', () => void this.generateHills()),
          this.button('Flatten all…', 'Set every height to one value', () => void this.flatten()),
          this.button('Import heightmap…', 'Heights from a .r16 / .raw (16-bit) file or a grayscale image', () => this.heightPicker.click()),
          this.button('Export .r16', 'Download the heights as a 16-bit file (rows from -Z)', () => this.exportHeights()),
        ),
      ]),
      this.section('Painting', true, [
        this.hint('Layers with an auto rule cover the terrain where its slope and height fit; the first layer is the base.'),
        h('div', { class: 'buttons' }, this.button('Auto paint everything', 'Paint the whole terrain by the layers\' rules', () => {
          if (terrain.layers.every((layer) => layer.auto === undefined)) {
            this.host.say('No layer has an auto rule yet: open a layer and turn on "Auto paint rule".', true);
            return;
          }
          autoPaintAll(store);
          this.host.say('Painted the terrain by the layers\' rules.');
        })),
      ]),
      this.section('How to edit', true, [
        this.hint('Sculpt: Raise (1, Shift lowers), Smooth (2), Flatten (3, to the height where you start), Noise (4), Erode (5).'),
        this.hint('Paint (6) the layer picked under the view; Auto paint (7) by the rules. Model brush (8, Shift erases), Erase (9), Place one (0).'),
        this.hint('[ ] brush size · - = strength · Right drag: orbit · Middle drag: pan · Wheel: zoom · WASD QE: fly · Esc: navigate · Ctrl+Z / Ctrl+Y.'),
      ]),
    ];
  }

  private async generateHills(): Promise<void> {
    const answer = await ask('Hills: height and width in meters (e.g. "40 180"). This replaces the heights.', true);
    if (answer === null) return;
    const [amplitude = 40, scale = 180] = answer.split(/[\s,;]+/).map(Number);
    if (!Number.isFinite(amplitude) || !Number.isFinite(scale) || scale <= 0) {
      this.host.say('Write two numbers, e.g. "40 180".', true);
      return;
    }
    generate(this.store, amplitude, scale);
    this.host.say(`Generated hills up to ${amplitude} m. Smooth, sculpt or paint them now.`);
  }

  private async flatten(): Promise<void> {
    const answer = await ask('Height for the whole terrain, meters:', true);
    if (answer === null) return;
    const value = Number(answer);
    if (!Number.isFinite(value)) {
      this.host.say('Write a number of meters.', true);
      return;
    }
    flattenAll(this.store, value);
  }

  private async importHeightmap(file: File): Promise<void> {
    const answer = await ask('Heights of black and white, meters (e.g. "0 120"):', true);
    if (answer === null) return;
    const [low = 0, high = 100] = answer.split(/[\s,;]+/).map(Number);
    if (!Number.isFinite(low) || !Number.isFinite(high)) {
      this.host.say('Write two numbers, e.g. "0 120".', true);
      return;
    }
    try {
      if (/\.(r16|raw)$/i.test(file.name)) {
        const bytes = new DataView(await file.arrayBuffer());
        const count = bytes.byteLength / 2;
        const side = Math.round(Math.sqrt(count));
        if (side * side !== count) throw new Error(`${file.name} is not a square 16-bit grid (${bytes.byteLength} bytes).`);
        const values = new Float32Array(count);
        for (let index = 0; index < count; index++) values[index] = bytes.getUint16(index * 2, true) / 65535;
        importHeights(this.store, values, side, side, low, high);
      } else {
        const image = await createImageBitmap(file, { colorSpaceConversion: 'none' });
        const canvas = document.createElement('canvas');
        canvas.width = image.width;
        canvas.height = image.height;
        const context = canvas.getContext('2d', { willReadFrequently: true });
        if (context === null) throw new Error('No 2D canvas available.');
        context.drawImage(image, 0, 0);
        const pixels = context.getImageData(0, 0, image.width, image.height).data;
        const values = new Float32Array(image.width * image.height);
        for (let index = 0; index < values.length; index++) values[index] = (pixels[index * 4] ?? 0) / 255;
        importHeights(this.store, values, image.width, image.height, low, high);
        this.host.say(`Imported ${file.name} (8-bit image: smooth it, or use a 16-bit .r16 file for fine steps).`);
        return;
      }
      this.host.say(`Imported ${file.name}.`);
    } catch (error) {
      this.host.say(error instanceof Error ? error.message : String(error), true);
    }
  }

  private exportHeights(): void {
    const { bytes, range } = encodeHeights(this.store.field.heights);
    const link = h('a', { attrs: { href: URL.createObjectURL(new Blob([bytes.slice().buffer])), download: `${this.store.fileName}-${this.store.field.resolution}.r16` } });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    this.host.say(`Exported ${this.store.field.resolution} × ${this.store.field.resolution} heights: 0 is ${range[0]} m, 65535 is ${range[1]} m.`);
  }

  // --- Layers -------------------------------------------------------------------------------------

  private layerSections(layer: TerrainLayer, index: number): HTMLElement[] {
    const { store } = this;
    const f = this.f;
    const layers = store.world.terrain.layers;
    const ruleFields = layer.auto === undefined ? [] : [
      f.vec2('Slope (°)', () => layer.auto?.slope ?? [0, 90], (value) => {
        if (layer.auto !== undefined) layer.auto.slope = value;
      }, 1),
      f.vec2('Height (m)', () => layer.auto?.height ?? [-10000, 10000], (value) => {
        if (layer.auto !== undefined) layer.auto.height = value;
      }, 1),
    ];
    return [
      this.section(`Layer ${index + 1}: ${layer.name}`, true, [
        f.text('name', 'Name', () => layer.name, (value) => (layer.name = value)),
        f.text('id', 'Id', () => layer.id, (value) => {
          const old = layer.id;
          layer.id = value;
          for (const type of store.world.foliage) type.layers = type.layers.map((id) => (id === old ? value : id));
        }),
        f.color('Tint', () => layer.color, (value) => (layer.color = value)),
        f.number('size', 'Tiles every (m)', () => layer.size, (value) => (layer.size = Math.max(value, 0.05)), { min: 0.05, step: 0.5 }),
        f.slider('roughness', 'Roughness', () => layer.roughness, (value) => (layer.roughness = value), { min: 0, max: 1, step: 0.01 }),
        f.number('normalScale', 'Normal strength', () => layer.normalScale, (value) => (layer.normalScale = value), { step: 0.1 }),
        this.hint('A negative normal strength flips DirectX-style normal maps.'),
        h(
          'div',
          { class: 'buttons wrap' },
          this.button('Paint it', 'Paint this layer (6)', () => {
            store.layer = index;
            store.setTool('paint');
          }, 'primary'),
          this.button('Fill terrain', 'Cover the whole terrain with this layer', () => fillWithLayer(store, index)),
          this.button('▲', 'Move up', () => moveLayer(store, index, -1)),
          this.button('▼', 'Move down', () => moveLayer(store, index, 1)),
          this.button('Delete', 'Remove the layer (its area goes to the first layer)', () => {
            if (layers.length === 1) {
              this.host.say('Keep at least one layer (it is the ground).', true);
              return;
            }
            removeLayer(store, index);
          }, 'danger'),
        ),
      ]),
      this.section('Textures', true, [
        ...LAYER_MAPS.map(([key, label]) =>
          f.fileField(key, label, () => layer[key] ?? '', (value) => {
            if (value === '') delete layer[key];
            else layer[key] = value;
          }, 'images', IMAGE, IMAGE_ACCEPT),
        ),
        this.hint('Roughness uses the green channel, AO the red one; an ORM map packs both (used when they are not set).'),
      ]),
      this.section('Auto paint rule', true, [
        f.check('Use a rule', () => layer.auto !== undefined, (value) => {
          if (value) layer.auto = { slope: [0, 90], height: [-10000, 10000] };
          else delete layer.auto;
          queueMicrotask(() => this.render());
        }),
        ...ruleFields,
        this.hint(index === 0 ? 'The first layer is the base: it covers what no rule takes.' : 'Covers the terrain where both its slope and height fit (later layers on top). Use Auto paint (7) or "Auto paint everything" in Terrain.'),
      ]),
    ];
  }

  // --- Foliage ------------------------------------------------------------------------------------

  private foliageSections(type: FoliageType, index: number): HTMLElement[] {
    const { store } = this;
    const f = this.f;
    const count = (store.scatter[index]?.length ?? 0) / 4;
    const layerChecks = store.world.terrain.layers.map((layer) =>
      f.check(`On ${layer.name}`, () => type.layers.includes(layer.id), (value) => {
        type.layers = value ? [...type.layers, layer.id] : type.layers.filter((id) => id !== layer.id);
      }),
    );
    return [
      this.section(type.name, true, [
        f.text('name', 'Name', () => type.name, (value) => (type.name = value)),
        f.text('id', 'Id', () => type.id, (value) => {
          const active = store.activeFoliage.delete(type.id);
          type.id = value;
          if (active) store.activeFoliage.add(value);
        }),
        f.fileField('model', 'Model', () => type.model, (value) => (type.model = value), 'models', MODEL, '.glb,.gltf,.bin,.png,.jpg,.jpeg,.webp'),
        this.hint(`${count.toLocaleString('en')} placed.`),
        h(
          'div',
          { class: 'buttons wrap' },
          this.button('Brush it', 'Paint this type with the model brush (8)', () => {
            store.activeFoliage.clear();
            store.activeFoliage.add(type.id);
            store.setTool('foliage');
          }, 'primary'),
          this.button('Fill terrain', 'Place it over the whole terrain at its density, by its rules (replaces its instances)', () => {
            const placed = fillFoliage(store, index);
            this.host.say(`Placed ${placed.toLocaleString('en')} ${type.name}.`);
          }),
          this.button('Clear', 'Remove all its instances', () => clearFoliage(store, index)),
          this.button('Delete', 'Remove the type and its instances', () => removeFoliage(store, index), 'danger'),
        ),
      ]),
      this.section('Model brush', true, [
        f.number('density', 'Density (per m²)', () => type.density, (value) => (type.density = Math.max(value, 0.0001)), { min: 0.0001, step: 0.01 }),
        f.number('spacing', 'Spacing (m)', () => type.spacing, (value) => (type.spacing = Math.max(value, 0)), { min: 0, step: 0.1 }),
        f.slider('maxSlope', 'Max slope (°)', () => type.maxSlope, (value) => (type.maxSlope = value), { min: 0, max: 90, step: 1 }),
        ...(layerChecks.length > 0 ? [this.hint('Only on these layers (none checked: anywhere):'), ...layerChecks] : []),
      ]),
      this.section('Instances', true, [
        f.vec2('Scale (min, max)', () => type.scale, (value) => (type.scale = value), 0.05),
        f.check('Random rotation', () => type.randomRotation, (value) => (type.randomRotation = value)),
        f.slider('alignToSlope', 'Follow the slope', () => type.alignToSlope, (value) => (type.alignToSlope = value), { min: 0, max: 1, step: 0.05 }),
        f.number('sink', 'Sink (m)', () => type.sink, (value) => (type.sink = value), { step: 0.05 }),
        f.slider('wind', 'Wind sway', () => type.wind, (value) => (type.wind = value), { min: 0, max: 1, step: 0.05 }),
        f.check('Casts shadows', () => type.castShadows, (value) => (type.castShadows = value)),
        f.number('cullDistance', 'Visible up to (m)', () => type.cullDistance, (value) => (type.cullDistance = Math.max(value, 1)), { min: 1, step: 10 }),
      ]),
      this.section('Collision', true, [
        f.select('Collider', ['none', 'trunk'], () => type.collision, (value) => (type.collision = value === 'trunk' ? 'trunk' : 'none')),
        f.number('trunkRadius', 'Trunk radius (m)', () => type.trunkRadius, (value) => (type.trunkRadius = Math.max(value, 0.01)), { min: 0.01, step: 0.05 }),
        this.hint('A trunk is a cylinder as tall as the model: for trees, posts and big rocks.'),
      ]),
    ];
  }

  // --- Water and sky -----------------------------------------------------------------------------

  private waterSections(): HTMLElement[] {
    const water = this.store.world.water;
    const f = this.f;
    return [
      this.section('Water', true, [
        f.check('Water', () => water.enabled, (value) => (water.enabled = value)),
        f.number('level', 'Level (m)', () => water.level, (value) => (water.level = value), { step: 0.1 }),
        this.presetChoice(Object.keys(WATER_PRESETS), (name) => {
          const preset = WATER_PRESETS[name];
          if (preset !== undefined) this.store.commit(() => Object.assign(water, preset));
        }),
        f.select('Style', renderStyles, () => water.style, (value) => (water.style = value === 'stylized' ? 'stylized' : 'realistic')),
        f.select('Quality', renderQualities, () => water.quality, (value) => (water.quality = qualityOf(value))),
        this.hint('low: flat, sky colors (phones). medium: waves, sky and clouds reflected, caustics. high / ultra: also mirror reflections of the world and refraction (costly).'),
        this.hint('A flat sheet over the whole terrain: dig below the level for lakes and seas.'),
      ]),
      this.section('Color and depth', true, [
        f.color('Shallow color', () => water.color, (value) => (water.color = value)),
        f.color('Deep color', () => water.deepColor, (value) => (water.deepColor = value)),
        f.slider('opacity', 'Shallow opacity', () => water.opacity, (value) => (water.opacity = value), { min: 0, max: 1, step: 0.01 }),
        f.slider('clarity', 'Clarity (m)', () => water.clarity, (value) => (water.clarity = Math.max(value, 0.05)), { min: 0.05, max: 20, step: 0.05 }),
        f.slider('bands', 'Color bands (stylized)', () => water.bands, (value) => (water.bands = Math.round(value)), { min: 2, max: 8, step: 1 }),
      ]),
      this.section('Waves', true, [
        f.slider('waveHeight', 'Wave height (m)', () => water.waveHeight, (value) => (water.waveHeight = value), { min: 0, max: 4, step: 0.01 }),
        f.slider('waveLength', 'Wave length (m)', () => water.waveLength, (value) => (water.waveLength = Math.max(value, 0.5)), { min: 0.5, max: 80, step: 0.5 }),
        f.slider('choppiness', 'Choppiness', () => water.choppiness, (value) => (water.choppiness = value), { min: 0, max: 1, step: 0.01 }),
        f.slider('waterWind', 'Direction (°)', () => water.windDirection, (value) => (water.windDirection = value), { min: 0, max: 360, step: 1 }),
        f.slider('speed', 'Speed', () => water.speed, (value) => (water.speed = value), { min: 0, max: 3, step: 0.05 }),
        f.slider('waves', 'Ripples', () => water.waves, (value) => (water.waves = value), { min: 0, max: 4, step: 0.05 }),
        this.hint('Waves are drawn from quality medium; low keeps their shading on a flat surface.'),
      ]),
      this.section('Light and foam', true, [
        f.slider('reflections', 'Reflections', () => water.reflections, (value) => (water.reflections = value), { min: 0, max: 1, step: 0.01 }),
        f.slider('refraction', 'Refraction', () => water.refraction, (value) => (water.refraction = value), { min: 0, max: 1, step: 0.01 }),
        f.slider('specular', 'Sun glints', () => water.specular, (value) => (water.specular = value), { min: 0, max: 4, step: 0.05 }),
        f.slider('foam', 'Foam', () => water.foam, (value) => (water.foam = value), { min: 0, max: 1, step: 0.01 }),
        f.color('Foam color', () => water.foamColor, (value) => (water.foamColor = value)),
        f.slider('caustics', 'Caustics', () => water.caustics, (value) => (water.caustics = value), { min: 0, max: 1, step: 0.01 }),
      ]),
    ];
  }

  /** A drop-down of ready-made looks: picking one applies it (one undo step). */
  private presetChoice(names: readonly string[], apply: (name: string) => void): HTMLElement {
    const input = h('select', {}, h('option', { text: 'Apply a preset…', attrs: { value: '' } }), ...names.map((name) => h('option', { text: name, attrs: { value: name } })));
    input.addEventListener('change', () => {
      if (input.value !== '') apply(input.value);
      input.value = '';
    });
    return this.f.label('Preset', input);
  }

  private atmosphereSections(): HTMLElement[] {
    const a = this.store.world.atmosphere;
    const f = this.f;
    return [
      this.section('Atmosphere', true, [
        this.presetChoice(Object.keys(SKY_PRESETS), (name) => {
          const preset = SKY_PRESETS[name];
          if (preset === undefined) return;
          const { world } = this.store;
          this.store.commit(() => {
            Object.assign(world.atmosphere, preset.atmosphere);
            Object.assign(world.clouds, preset.clouds);
          });
        }),
        f.select('Style', renderStyles, () => a.style, (value) => (a.style = value === 'stylized' ? 'stylized' : 'realistic')),
        f.slider('turbidity', 'Haze', () => a.turbidity, (value) => (a.turbidity = value), { min: 1, max: 20, step: 0.1 }),
        f.slider('rayleigh', 'Blue scattering', () => a.rayleigh, (value) => (a.rayleigh = value), { min: 0, max: 4, step: 0.05 }),
        f.slider('mie', 'Sun glow', () => a.mie, (value) => (a.mie = value), { min: 0, max: 10, step: 0.1 }),
        f.slider('mieDirection', 'Glow size', () => a.mieDirection, (value) => (a.mieDirection = value), { min: 0, max: 0.999, step: 0.001 }),
        f.slider('saturation', 'Saturation', () => a.saturation, (value) => (a.saturation = value), { min: 0, max: 2, step: 0.01 }),
        f.slider('skyBands', 'Color bands (stylized)', () => a.bands, (value) => (a.bands = Math.round(value)), { min: 0, max: 12, step: 1 }),
        f.slider('exposure', 'Exposure', () => a.exposure, (value) => (a.exposure = Math.max(value, 0.05)), { min: 0.05, max: 4, step: 0.05 }),
        f.slider('fog', 'Fog', () => a.fog, (value) => (a.fog = value), { min: 0, max: 0.02, step: 0.0001 }),
      ]),
      this.section('Sun, moon and stars', true, [
        f.slider('sunSize', 'Sun size', () => a.sunSize, (value) => (a.sunSize = value), { min: 0, max: 5, step: 0.05 }),
        f.slider('sunIntensity', 'Sunlight', () => a.sunIntensity, (value) => (a.sunIntensity = value), { min: 0, max: 4, step: 0.05 }),
        f.slider('ambient', 'Sky light', () => a.ambient, (value) => (a.ambient = value), { min: 0, max: 4, step: 0.05 }),
        f.slider('stars', 'Stars', () => a.stars, (value) => (a.stars = value), { min: 0, max: 2, step: 0.05 }),
        f.check('Moonlight', () => a.moon, (value) => (a.moon = value)),
      ]),
    ];
  }

  private cloudSections(): HTMLElement[] {
    const c = this.store.world.clouds;
    const f = this.f;
    return [
      this.section('Volumetric clouds', true, [
        f.check('Clouds', () => c.enabled, (value) => (c.enabled = value)),
        f.select('Style', renderStyles, () => c.style, (value) => (c.style = value === 'stylized' ? 'stylized' : 'realistic')),
        f.select('Quality', renderQualities, () => c.quality, (value) => (c.quality = qualityOf(value))),
        f.slider('resolution', 'Resolution (0 = by quality)', () => c.resolution ?? 0, (value) => {
          if (value < 0.25) delete c.resolution;
          else c.resolution = value;
        }, { min: 0, max: 1, step: 0.05 }),
        f.slider('coverage', 'Coverage', () => c.coverage, (value) => (c.coverage = value), { min: 0, max: 1, step: 0.01 }),
        f.slider('density', 'Density', () => c.density, (value) => (c.density = value), { min: 0, max: 3, step: 0.01 }),
        f.slider('scale', 'Shape size', () => c.scale, (value) => (c.scale = Math.max(value, 0.1)), { min: 0.1, max: 4, step: 0.05 }),
        f.slider('detail', 'Detail', () => c.detail, (value) => (c.detail = value), { min: 0, max: 1, step: 0.01 }),
        f.slider('anvil', 'Storm tops', () => c.anvil, (value) => (c.anvil = value), { min: 0, max: 1, step: 0.01 }),
        f.slider('cirrus', 'High cirrus', () => c.cirrus, (value) => (c.cirrus = value), { min: 0, max: 1, step: 0.01 }),
      ]),
      this.section('Cloud light', true, [
        f.slider('absorption', 'Dark bellies', () => c.absorption, (value) => (c.absorption = value), { min: 0, max: 4, step: 0.05 }),
        f.slider('silverLining', 'Silver lining', () => c.silverLining, (value) => (c.silverLining = value), { min: 0, max: 1, step: 0.01 }),
        f.slider('cloudAmbient', 'Sky light', () => c.ambient, (value) => (c.ambient = value), { min: 0, max: 3, step: 0.05 }),
        f.slider('shadows', 'Shadows on the world', () => c.shadows, (value) => (c.shadows = value), { min: 0, max: 1, step: 0.01 }),
        f.color('Color', () => c.color, (value) => (c.color = value)),
        f.color('Shade color (stylized)', () => c.shadowColor, (value) => (c.shadowColor = value)),
        f.slider('cloudBands', 'Light bands (stylized)', () => c.bands, (value) => (c.bands = Math.round(value)), { min: 2, max: 6, step: 1 }),
      ]),
      this.section('Layer and wind', true, [
        f.number('base', 'Base height (m)', () => c.base, (value) => (c.base = value), { step: 50 }),
        f.number('thickness', 'Thickness (m)', () => c.thickness, (value) => (c.thickness = Math.max(value, 10)), { min: 10, step: 50 }),
        f.number('windSpeed', 'Wind (m/s)', () => c.windSpeed, (value) => (c.windSpeed = Math.max(value, 0)), { min: 0, step: 1 }),
        f.slider('windDirection', 'Wind direction (°)', () => c.windDirection, (value) => (c.windDirection = value), { min: 0, max: 360, step: 1 }),
      ]),
    ];
  }

  private timeSections(): HTMLElement[] {
    const t = this.store.world.time;
    const f = this.f;
    return [
      this.section('Time of day', true, [
        f.slider('hour', 'Start hour', () => t.hour, (value) => {
          t.hour = value;
          this.host.setHour(value);
        }, { min: 0, max: 24, step: 0.25 }),
        this.hint(`The game starts at ${formatHour(t.hour)}.`),
        f.check('Fixed time (no day/night cycle)', () => t.fixed, (value) => (t.fixed = value)),
        f.number('dayMinutes', 'Day length (real minutes)', () => t.dayMinutes, (value) => (t.dayMinutes = Math.max(value, 0.1)), { min: 0.1, step: 1 }),
      ]),
      this.section('Sun path', true, [
        f.slider('latitude', 'Latitude (°)', () => t.latitude, (value) => (t.latitude = value), { min: -80, max: 80, step: 1 }),
        f.slider('month', 'Month', () => t.month, (value) => (t.month = Math.round(value)), { min: 1, max: 12, step: 1 }),
        f.slider('north', 'North (°)', () => t.north, (value) => (t.north = value), { min: -180, max: 180, step: 1 }),
        this.hint('Latitude and month set how high the sun climbs and how long days are; north turns the sun path.'),
      ]),
    ];
  }

  private showIssues(): void {
    const issues = this.store.issues();
    this.issuesBox.replaceChildren(...issues.map((issue) => h('div', { class: 'issue', text: `${issue.path}: ${issue.message}` })));
  }
}
