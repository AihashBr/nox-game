import type { FoliageType, TerrainLayer } from '@nox/formats';
import { dockPanel, h, icon, isDirectXNormal, mapSlotOf, request, textureSetId, uploadFile, type IconName } from '@nox/editor-kit';
import type { Assets } from '@nox/framework';
import { AmbientLight, Box3, DirectionalLight, PerspectiveCamera, Scene, SRGBColorSpace, Vector3, WebGLRenderer } from 'three';
import { addFoliage, addLayer } from './actions';
import { fileUrl, FILES_API, FOLDER } from './io';
import { FOLIAGE_TOOLS, newFoliage, newLayer, PAINT_TOOLS, type WorldStore } from './store';

const MODEL = /\.(glb|gltf)$/i;
const IMAGE = /\.(png|jpe?g|webp)$/i;

/**
 * Settings for a foliage type guessed from its model's file name and size: grass and flowers are
 * dense, small and sway; trees are sparse, tall, with trunk colliders; rocks follow the slope.
 */
export function guessFoliage(name: string, size: Vector3): Partial<FoliageType> {
  const lower = name.toLowerCase();
  if (/grass|flower|fern|weed|clover|tuft|reed|plant/.test(lower)) {
    return { density: 2.5, spacing: 0.3, scale: [0.7, 1.3], wind: 0.6, cullDistance: 80, castShadows: false, maxSlope: 40, alignToSlope: 0.6 };
  }
  if (/tree|oak|pine|birch|palm|fir|spruce|maple|willow|cedar/.test(lower)) {
    const trunk = Math.max(Math.min(size.x, size.z) * 0.06, 0.15);
    return { density: 0.01, spacing: Math.max(Math.max(size.x, size.z) * 0.7, 2), scale: [0.8, 1.25], wind: 0.12, cullDistance: 500, maxSlope: 30, collision: 'trunk', trunkRadius: Math.round(trunk * 100) / 100, sink: 0.1 };
  }
  if (/bush|shrub|hedge/.test(lower)) {
    return { density: 0.06, spacing: Math.max(Math.max(size.x, size.z) * 0.8, 1), scale: [0.7, 1.3], wind: 0.25, cullDistance: 180, maxSlope: 35 };
  }
  if (/rock|stone|boulder|pebble/.test(lower)) {
    const big = Math.max(size.x, size.z) > 1.5;
    return {
      density: big ? 0.004 : 0.03,
      spacing: Math.max(Math.max(size.x, size.z), 0.5),
      scale: [0.6, 1.6],
      alignToSlope: 0.8,
      maxSlope: 60,
      sink: Math.round(size.y * 0.2 * 100) / 100,
      cullDistance: big ? 600 : 150,
      collision: big ? 'trunk' : 'none',
      trunkRadius: Math.round(Math.max(Math.min(size.x, size.z) * 0.4, 0.1) * 100) / 100,
    };
  }
  return {};
}

/** Small pictures of foliage models, rendered with a second, tiny renderer. */
class Thumbnails {
  private renderer: WebGLRenderer | null = null;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(30, 1, 0.01, 1000);
  private readonly cache = new Map<string, Promise<string>>();
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly assets: Assets) {
    const sun = new DirectionalLight(0xffffff, 2.4);
    sun.position.set(2, 4, 3);
    this.scene.add(new AmbientLight(0xffffff, 1.2), sun);
  }

  picture(model: string): Promise<string> {
    let cached = this.cache.get(model);
    if (cached === undefined) {
      cached = this.queue.then(() => this.render(model));
      this.queue = cached.catch(() => undefined);
      this.cache.set(model, cached);
      cached.catch(() => this.cache.delete(model));
    }
    return cached;
  }

  private async render(path: string): Promise<string> {
    const { scene: model } = await this.assets.model(`${FOLDER}${path}`);
    let renderer = this.renderer;
    if (renderer === null) {
      renderer = new WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
      renderer.setSize(128, 128);
      renderer.outputColorSpace = SRGBColorSpace;
      this.renderer = renderer;
    }
    model.rotation.y = -0.5;
    this.scene.add(model);
    const bounds = new Box3().setFromObject(model);
    const size = bounds.getSize(new Vector3()).length() || 1;
    const center = bounds.getCenter(new Vector3());
    this.camera.position.copy(center).add(new Vector3(0, size * 0.35, size * 1.7));
    this.camera.lookAt(center);
    renderer.render(this.scene, this.camera);
    this.scene.remove(model);
    return renderer.domElement.toDataURL('image/png');
  }
}

/**
 * The dock under the 3D view: the terrain Layers (pick one to paint it, import texture sets) and
 * the Foliage types (pick the models the model brush places, import models).
 */
export class CatalogDock {
  readonly element: HTMLElement;
  private tab: 'layers' | 'foliage' = 'layers';
  private readonly grid = h('div', { class: 'catalog-grid' });
  private readonly tabButtons = new Map<string, HTMLButtonElement>();
  private readonly tools = h('div', { class: 'catalog-tools' });
  private readonly footer = h('footer', { class: 'dock-footer' });
  private readonly thumbnails: Thumbnails;
  private readonly modelPicker = h('input', { attrs: { type: 'file', multiple: '', accept: '.glb,.gltf,.bin,.png,.jpg,.jpeg,.webp' } });
  private readonly texturePicker = h('input', { attrs: { type: 'file', multiple: '', accept: '.png,.jpg,.jpeg,.webp' } });

  constructor(
    private readonly store: WorldStore,
    private readonly assets: Assets,
    private readonly say: (text: string, bad?: boolean) => void,
  ) {
    this.thumbnails = new Thumbnails(assets);
    this.modelPicker.hidden = true;
    this.texturePicker.hidden = true;
    this.modelPicker.addEventListener('change', () => void this.importModels([...(this.modelPicker.files ?? [])]).finally(() => (this.modelPicker.value = '')));
    this.texturePicker.addEventListener('change', () => void this.importTextures([...(this.texturePicker.files ?? [])]).finally(() => (this.texturePicker.value = '')));
    const tab = (id: 'layers' | 'foliage', label: string, iconName: IconName): HTMLButtonElement => {
      const button = h('button', { class: 'catalog-tab', on: { click: () => this.show(id) } }, icon(iconName, 14), h('span', { text: label }));
      this.tabButtons.set(id, button);
      return button;
    };
    this.element = dockPanel({
      title: 'Landscape',
      icon: 'layers',
      class: 'catalog',
      body: h('div', { class: 'catalog-body' }, h('div', { class: 'catalog-bar' }, tab('layers', 'Layers', 'paint'), tab('foliage', 'Foliage', 'tree'), this.tools), this.grid, this.modelPicker, this.texturePicker),
      footer: this.footer,
    });
    store.subscribe((source, change) => {
      if (source === 'stroke') return;
      if (source === 'edit' && !change.json && change.scatter === null) return;
      this.render();
    });
    this.render();
  }

  show(tab: 'layers' | 'foliage'): void {
    this.tab = tab;
    this.render();
  }

  importModelsDialog(): void {
    this.modelPicker.click();
  }

  importTexturesDialog(): void {
    this.texturePicker.click();
  }

  private render(): void {
    for (const [id, button] of this.tabButtons) button.classList.toggle('active', id === this.tab);
    if (this.tab === 'layers') this.renderLayers();
    else this.renderFoliage();
  }

  private editButton(title: string, onClick: () => void): HTMLElement {
    return h('button', {
      class: 'card-edit',
      text: '⚙',
      title,
      on: {
        click: (event) => {
          event.stopPropagation();
          onClick();
        },
      },
    });
  }

  private renderLayers(): void {
    const { store } = this;
    this.tools.replaceChildren(
      h('button', { title: 'A plain layer (a color)', on: { click: () => this.addPlainLayer() } }, icon('plus', 14), h('span', { text: 'New layer' })),
      h('button', { title: 'Pick the images of a PBR texture set (color, normal, roughness, AO or ORM)', on: { click: () => this.texturePicker.click() } }, icon('image', 14), h('span', { text: 'Import texture set…' })),
    );
    const layers = store.world.terrain.layers;
    this.footer.textContent = `${layers.length} of 9 layers · click to paint with it · ⚙ edits it (tiling, maps, auto-paint rules)`;
    if (layers.length === 0) {
      this.grid.replaceChildren(h('p', { class: 'hint pad', text: 'No layers yet. Import a texture set (grass, rock, sand…): the maps are recognized by their file names. The first layer covers the terrain.' }));
      return;
    }
    this.grid.replaceChildren(
      ...layers.map((layer, index) => {
        const active = PAINT_TOOLS.includes(store.tool) && store.tool === 'paint' && store.layer === index;
        const badges = (
          [
            ['normalMap', 'N'],
            ['roughnessMap', 'R'],
            ['aoMap', 'AO'],
            ['ormMap', 'ORM'],
          ] as const
        )
          .filter(([key]) => layer[key] !== undefined)
          .map(([, text]) => h('span', { class: 'badge', text }));
        if (layer.auto !== undefined) badges.push(h('span', { class: 'badge auto', text: 'auto' }));
        const swatch = h('div', { class: 'swatch' }, h('div', { class: 'badges' }, ...badges));
        swatch.style.backgroundColor = layer.color;
        if (layer.map !== undefined) swatch.style.backgroundImage = `url("${fileUrl(layer.map, store.filesVersion)}")`;
        return h(
          'div',
          {
            class: `card${active ? ' active' : ''}`,
            title: `${layer.name} (${layer.id}): click to paint it${index === 0 ? '. The first layer is the base of auto paint.' : ''}`,
            on: {
              click: () => {
                store.layer = index;
                store.setTool('paint');
              },
            },
          },
          swatch,
          h('span', { class: 'card-name', text: `${index + 1}. ${layer.name}` }),
          h('span', { class: 'card-kind', text: `tiles every ${layer.size} m` }),
          this.editButton('Edit the layer', () => store.select({ kind: 'layer', index })),
        );
      }),
    );
  }

  private renderFoliage(): void {
    const { store } = this;
    this.tools.replaceChildren(h('button', { title: 'Copy models (glb / gltf with its files) and make each a foliage type', on: { click: () => this.modelPicker.click() } }, icon('plus', 14), h('span', { text: 'Import models…' })));
    const types = store.world.foliage;
    const total = store.scatter.reduce((sum, list) => sum + list.length / 4, 0);
    this.footer.textContent = `${types.length} types · ${total.toLocaleString('en')} instances · click picks the type the brush places (Ctrl+click: several) · ⚙ edits it`;
    if (types.length === 0) {
      this.grid.replaceChildren(h('p', { class: 'hint pad', text: 'No foliage yet. Import your models (grass, flowers, bushes, trees, rocks: glTF / GLB), then paint them on the terrain with the model brush.' }));
      return;
    }
    this.grid.replaceChildren(
      ...types.map((type, index) => {
        const active = store.activeFoliage.has(type.id);
        const picture = h('div', { class: 'thumb' }, icon('tree', 28));
        void this.thumbnails.picture(type.model).then(
          (url) => picture.replaceChildren(h('img', { attrs: { src: url, alt: '' } })),
          () => picture.classList.add('broken'),
        );
        const count = (store.scatter[index]?.length ?? 0) / 4;
        return h(
          'div',
          {
            class: `card${active ? ' active' : ''}`,
            title: `${type.name}: ${count} instances, ${type.density}/m², ${type.spacing} m apart. Click: brush this type; Ctrl+click: add it to the brush.`,
            on: {
              click: (event) => {
                if (event.ctrlKey || event.metaKey || event.shiftKey) {
                  if (active) store.activeFoliage.delete(type.id);
                  else store.activeFoliage.add(type.id);
                } else {
                  store.activeFoliage.clear();
                  store.activeFoliage.add(type.id);
                }
                if (!FOLIAGE_TOOLS.includes(store.tool)) store.setTool('foliage');
                else store.touch();
                this.render();
              },
            },
          },
          picture,
          h('span', { class: 'card-name', text: type.name }),
          h('span', { class: 'card-kind', text: `${count.toLocaleString('en')} placed` }),
          this.editButton('Edit the foliage type', () => store.select({ kind: 'foliage', index })),
        );
      }),
    );
  }

  private addPlainLayer(): void {
    const { store } = this;
    const layers = store.world.terrain.layers;
    if (layers.length >= 9) {
      this.say('A terrain has at most 9 layers.', true);
      return;
    }
    const id = store.uniqueId('layer', layers.map((layer) => layer.id));
    const hue = Math.floor(Math.random() * 360);
    const index = addLayer(store, newLayer(id, `Layer ${layers.length + 1}`, { color: hslHex(hue, 30, 45) }));
    store.select({ kind: 'layer', index });
    store.setTool('paint');
  }

  private async upload(files: readonly File[]): Promise<string[]> {
    const names: string[] = [];
    for (const file of files) {
      const name = await uploadFile(FILES_API, file, this.say);
      if (name !== null) names.push(name);
    }
    this.store.files = await request<string[]>(FILES_API);
    this.store.filesVersion++;
    this.store.catalogChanged();
    return names;
  }

  /** Copies texture images into the folder and makes a layer of them. */
  private async importTextures(files: readonly File[]): Promise<void> {
    const { store } = this;
    if (store.world.terrain.layers.length >= 9) {
      this.say('A terrain has at most 9 layers.', true);
      return;
    }
    const names = (await this.upload(files)).filter((name) => IMAGE.test(name));
    if (names.length === 0) return;
    const maps: Partial<TerrainLayer> = {};
    const unknown: string[] = [];
    for (const name of names) {
      const slot = mapSlotOf(name);
      const key = slot === null ? 'map' : slot;
      if ((key === 'map' || key === 'normalMap' || key === 'roughnessMap' || key === 'aoMap' || key === 'ormMap') && maps[key] === undefined) {
        maps[key] = name;
        if (key === 'normalMap' && isDirectXNormal(name)) maps.normalScale = -1;
      } else {
        unknown.push(name);
      }
    }
    const id = store.uniqueId(textureSetId(names, 'layer'), store.world.terrain.layers.map((layer) => layer.id));
    const label = id.replace(/-/g, ' ').replace(/^./, (letter) => letter.toUpperCase());
    const index = addLayer(store, newLayer(id, label, maps));
    store.select({ kind: 'layer', index });
    store.setTool('paint');
    this.show('layers');
    const used = Object.keys(maps).filter((key) => key !== 'normalScale');
    this.say(`Layer "${label}" with ${used.join(', ')}.${unknown.length > 0 ? ` Not used: ${unknown.join(', ')}.` : ''} Set "Tiles every" to the texture's size in meters.`);
  }

  /** Copies models into the folder and makes each a foliage type, with settings guessed from it. */
  private async importModels(files: readonly File[]): Promise<void> {
    const { store } = this;
    const names = await this.upload(files);
    for (const file of names.filter((name) => MODEL.test(name))) {
      try {
        const { scene } = await this.assets.model(`${FOLDER}${file}`);
        const size = new Box3().setFromObject(scene).getSize(new Vector3());
        const base = file.replace(MODEL, '');
        const id = store.uniqueId(base, store.world.foliage.map((type) => type.id));
        const label = id.replace(/-/g, ' ').replace(/^./, (letter) => letter.toUpperCase());
        const index = addFoliage(store, newFoliage(id, label, file, guessFoliage(base, size)));
        store.select({ kind: 'foliage', index });
        this.say(`Foliage "${label}" (${size.y.toFixed(1)} m tall). Paint it with the model brush; check its density and spacing in Details.`);
      } catch (error) {
        this.say(`Could not load ${file}: ${error instanceof Error ? error.message : String(error)}`, true);
      }
    }
    if (!FOLIAGE_TOOLS.includes(store.tool)) store.setTool('foliage');
    this.show('foliage');
  }
}

function hslHex(hue: number, saturation: number, lightness: number): string {
  const s = saturation / 100;
  const l = lightness / 100;
  const k = (n: number): number => (n + hue / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number): number => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return `#${[f(0), f(8), f(4)].map((value) => Math.round(value * 255).toString(16).padStart(2, '0')).join('')}`;
}
