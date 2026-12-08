import { furnitureCategories, material as materialSchema, type Building, type Furniture, type FurnitureCategory, type Material } from '@nox/formats';
import { dockPanel, h, icon, request, uploadFile, type IconName } from '@nox/editor-kit';
import type { Assets } from '@nox/framework';
import {
  AmbientLight,
  Box3,
  DirectionalLight,
  Group,
  MathUtils,
  Object3D,
  PerspectiveCamera,
  Scene,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
} from 'three';
import { materialFromTextures, materialIdFrom, round } from './plan';
import { newFurniture, type BuildingStore } from './store';
import { FOLDER } from './viewport';

export const FILES_API = '/__nox/building-files';
export const FURNITURE_API = '/__nox/furniture';
const MODEL = /\.(glb|gltf)$/i;
const IMAGE = /\.(png|jpe?g|webp)$/i;
const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Guesses a catalog category (and placement) from a model's file name. */
export function guessCategory(name: string): { category: FurnitureCategory; placement: Furniture['placement'] } {
  const words: [RegExp, FurnitureCategory, Furniture['placement']?][] = [
    [/sofa|couch|chair|armchair|stool|bench|seat/, 'seating'],
    [/table|desk|counter|nightstand/, 'surfaces'],
    [/bed|crib|bunk/, 'beds'],
    [/ceiling|chandelier|pendant/, 'lighting', 'ceiling'],
    [/lamp|light|sconce/, 'lighting'],
    [/fridge|stove|oven|sink|cooker|kitchen|dishwasher/, 'kitchen'],
    [/toilet|bath|shower|basin|tub/, 'bathroom'],
    [/tv|television|computer|monitor|speaker|radio|console/, 'electronics'],
    [/shelf|shelves|wardrobe|cabinet|dresser|drawer|bookcase|closet/, 'storage'],
    [/plant|tree|flower|cactus|bush|pot/, 'plants'],
    [/painting|picture|frame|mirror|clock|poster/, 'decor', 'wall'],
    [/rug|carpet|vase|statue|decor|curtain/, 'decor'],
    [/grill|barbecue|fence|swing|parasol|outdoor/, 'outdoor'],
  ];
  const lower = name.toLowerCase();
  for (const [pattern, category, placement] of words) if (pattern.test(lower)) return { category, placement: placement ?? 'floor' };
  return { category: 'misc', placement: 'floor' };
}

const CATEGORY_ICONS: Readonly<Record<FurnitureCategory, IconName>> = {
  seating: 'sofa',
  surfaces: 'cube',
  beds: 'sofa',
  storage: 'drawer',
  kitchen: 'cube',
  bathroom: 'cube',
  lighting: 'sun',
  electronics: 'camera',
  decor: 'image',
  plants: 'scene',
  outdoor: 'home',
  misc: 'cube',
};

/** Renders small pictures of catalog items with a second, tiny renderer. */
class Thumbnails {
  private renderer: WebGLRenderer | null = null;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(30, 1, 0.01, 100);
  private readonly cache = new Map<string, string>();
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly assets: Assets) {
    const sun = new DirectionalLight(0xffffff, 2.2);
    sun.position.set(2, 4, 3);
    this.scene.add(new AmbientLight(0xffffff, 1.1), sun);
  }

  /** A data URL of the item's picture (rendered once per file contents). */
  picture(data: Furniture): Promise<string> {
    const key = JSON.stringify([data.model, data.modelOffset, data.modelRotation, data.scale]);
    const cached = this.cache.get(key);
    if (cached !== undefined) return Promise.resolve(cached);
    const job = this.queue.then(() => this.render(data));
    this.queue = job.then(
      () => undefined,
      () => undefined,
    );
    return job.then((url) => {
      this.cache.set(key, url);
      return url;
    });
  }

  private async render(data: Furniture): Promise<string> {
    const { scene: model } = await this.assets.model(`${FOLDER}${data.model}`);
    let renderer = this.renderer;
    if (renderer === null) {
      renderer = new WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
      renderer.setSize(128, 128);
      renderer.outputColorSpace = SRGBColorSpace;
      this.renderer = renderer;
    }
    const holder = new Group();
    const inner = new Object3D();
    inner.position.fromArray(data.modelOffset);
    inner.rotation.set(...(data.modelRotation.map((value) => MathUtils.degToRad(value)) as [number, number, number]));
    inner.scale.setScalar(data.scale);
    inner.add(model);
    holder.add(inner);
    holder.rotation.y = MathUtils.degToRad(-30);
    this.scene.add(holder);
    const bounds = new Box3().setFromObject(holder);
    const size = bounds.getSize(new Vector3()).length() || 1;
    const center = bounds.getCenter(new Vector3());
    this.camera.position.copy(center).add(new Vector3(0, size * 0.45, size * 1.75));
    this.camera.lookAt(center);
    renderer.render(this.scene, this.camera);
    this.scene.remove(holder);
    return renderer.domElement.toDataURL('image/png');
  }
}

/**
 * The dock under the 3D view: the furniture Catalog (pick an item to place it, import models)
 * and the Materials of the building (pick one to paint with, import texture sets).
 */
export class CatalogDock {
  readonly element: HTMLElement;
  private tab: 'catalog' | 'materials' = 'catalog';
  private readonly grid = h('div', { class: 'catalog-grid' });
  private readonly search = h('input', { class: 'catalog-search', attrs: { type: 'search', placeholder: 'Search…' } });
  private readonly category = h('select', { class: 'catalog-category', title: 'Category' });
  private readonly tabButtons = new Map<string, HTMLButtonElement>();
  private readonly tools = h('div', { class: 'catalog-tools' });
  private readonly footer = h('footer', { class: 'dock-footer' });
  private readonly thumbnails: Thumbnails;
  private readonly modelPicker = h('input', { attrs: { type: 'file', multiple: '', accept: '.glb,.gltf,.bin,.png,.jpg,.jpeg,.webp' } });
  private readonly texturePicker = h('input', { attrs: { type: 'file', multiple: '', accept: '.png,.jpg,.jpeg,.webp' } });
  /** Materials of the other buildings in the folder, to copy from. */
  private library: [string, Material][] = [];

  constructor(
    private readonly store: BuildingStore,
    private readonly assets: Assets,
    private readonly say: (text: string, bad?: boolean) => void,
  ) {
    this.thumbnails = new Thumbnails(assets);
    this.category.append(h('option', { text: 'All categories', attrs: { value: '' } }), ...furnitureCategories.map((name) => h('option', { text: name, attrs: { value: name } })));
    this.search.addEventListener('input', () => this.render());
    this.category.addEventListener('change', () => this.render());
    this.modelPicker.hidden = true;
    this.texturePicker.hidden = true;
    this.modelPicker.addEventListener('change', () => void this.importModels([...(this.modelPicker.files ?? [])]).finally(() => (this.modelPicker.value = '')));
    this.texturePicker.addEventListener('change', () => void this.importTextures([...(this.texturePicker.files ?? [])]).finally(() => (this.texturePicker.value = '')));

    const tab = (id: 'catalog' | 'materials', label: string, iconName: IconName): HTMLButtonElement => {
      const button = h('button', { class: 'catalog-tab', on: { click: () => this.show(id) } }, icon(iconName, 14), h('span', { text: label }));
      this.tabButtons.set(id, button);
      return button;
    };
    this.element = dockPanel({
      title: 'Build Catalog',
      icon: 'sofa',
      class: 'catalog',
      body: h('div', { class: 'catalog-body' }, h('div', { class: 'catalog-bar' }, tab('catalog', 'Furniture', 'sofa'), tab('materials', 'Materials', 'paint'), this.tools), this.grid, this.modelPicker, this.texturePicker),
      footer: this.footer,
    });
    store.subscribe((source) => {
      if (source !== 'edit' || this.tab === 'materials') this.render();
    });
    this.render();
  }

  show(tab: 'catalog' | 'materials'): void {
    this.tab = tab;
    this.render();
  }

  /** Loads the materials of the other buildings, offered to copy. */
  async loadLibrary(): Promise<void> {
    const names = await request<string[]>('/__nox/buildings');
    const others = names.filter((name) => name !== this.store.fileName);
    const buildings = await Promise.all(others.map((name) => request<{ value: Building }>(`/__nox/buildings/${encodeURIComponent(name)}`).then((result) => result.value, () => null)));
    const seen = new Set<string>();
    this.library = [];
    for (const building of buildings) {
      for (const [id, item] of Object.entries(building?.materials ?? {})) {
        const key = `${id}|${JSON.stringify(item)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        this.library.push([id, item]);
      }
    }
    this.render();
  }

  private render(): void {
    for (const [id, button] of this.tabButtons) button.classList.toggle('active', id === this.tab);
    if (this.tab === 'catalog') this.renderCatalog();
    else this.renderMaterials();
  }

  private renderCatalog(): void {
    const { store } = this;
    this.tools.replaceChildren(
      this.category,
      this.search,
      h('button', { title: 'Copy models (glb / gltf with its files) into the catalog', on: { click: () => this.modelPicker.click() } }, icon('plus', 14), h('span', { text: 'Import furniture…' })),
    );
    const text = this.search.value.trim().toLowerCase();
    const category = this.category.value;
    const items = [...store.catalog.entries()]
      .filter(([name, data]) => (category === '' || data.category === category) && (text === '' || name.includes(text) || data.name.toLowerCase().includes(text)))
      .sort(([a], [b]) => a.localeCompare(b));
    this.footer.textContent = `${items.length} of ${store.catalog.size} items · click to place (, . to turn, Shift to keep placing) · ⚙ edits the item`;
    if (store.catalog.size === 0) {
      this.grid.replaceChildren(h('p', { class: 'hint pad', text: 'No furniture yet. Import glTF/GLB models: each becomes a catalog item (name.furniture.json) you can place in any building.' }));
      return;
    }
    this.grid.replaceChildren(
      ...items.map(([name, data]) => {
        const picture = h('div', { class: 'thumb' }, icon(CATEGORY_ICONS[data.category], 28));
        void this.thumbnails.picture(data).then(
          (url) => picture.replaceChildren(h('img', { attrs: { src: url, alt: '' } })),
          () => picture.classList.add('broken'),
        );
        const active = store.tool === 'furniture' && store.item === name;
        const card = h(
          'div',
          {
            class: `card${active ? ' active' : ''}`,
            title: `${data.name} — ${data.category}, ${data.placement}${data.light === undefined ? '' : ', lamp'}\n${data.description}`,
            on: {
              click: () => {
                store.item = name;
                store.setTool('furniture');
              },
            },
          },
          picture,
          h('span', { class: 'card-name', text: data.name }),
          h('span', { class: 'card-kind', text: `${data.category}${data.light === undefined ? '' : ' · lamp'}` }),
        );
        card.append(
          h('button', {
            class: 'card-edit',
            text: '⚙',
            title: 'Edit the catalog item',
            on: {
              click: (event) => {
                event.stopPropagation();
                store.select({ kind: 'item', name });
              },
            },
          }),
        );
        return card;
      }),
    );
  }

  private renderMaterials(): void {
    const { store } = this;
    this.tools.replaceChildren(
      h('button', { title: 'A plain material (a color)', on: { click: () => this.addMaterial() } }, icon('plus', 14), h('span', { text: 'New material' })),
      h('button', { title: 'Pick the images of a PBR texture set (color, normal, roughness, metalness, AO, height, emissive…)', on: { click: () => this.texturePicker.click() } }, icon('image', 14), h('span', { text: 'Import texture set…' })),
    );
    const materials = Object.entries(store.building.materials);
    this.footer.textContent = `${materials.length} materials · click to paint with it (Shift+click: the whole room; Alt+click: pick) · ⚙ edits it`;
    const card = (id: string, item: Material, own: boolean): HTMLElement => {
      const active = own && store.tool === 'paint' && store.paint === id;
      const badges = (
        [
          ['normalMap', 'N'],
          ['roughnessMap', 'R'],
          ['metalnessMap', 'M'],
          ['aoMap', 'AO'],
          ['ormMap', 'ORM'],
          ['bumpMap', 'H'],
          ['emissiveMap', 'E'],
        ] as const
      )
        .filter(([key]) => item[key] !== undefined)
        .map(([, text]) => h('span', { class: 'badge', text }));
      const swatch = h('div', { class: 'swatch' }, h('div', { class: 'badges' }, ...badges));
      swatch.style.backgroundColor = item.color;
      if (item.map !== undefined) swatch.style.backgroundImage = `url("${FOLDER}${item.map}")`;
      const result = h(
        'div',
        {
          class: `card material-card${active ? ' active' : ''}`,
          title: own ? `${item.label ?? id}: click to paint with it` : `${item.label ?? id} (from another building): click to copy it into this one`,
          on: {
            click: () => {
              let target = id;
              if (!own) {
                target = Object.hasOwn(store.building.materials, id) ? this.uniqueMaterialId(id) : id;
                store.commit(() => (store.building.materials[target] = structuredClone(item)));
                this.say(`Copied the material "${target}" into this building.`);
              }
              store.paint = target;
              store.setTool('paint');
            },
          },
        },
        swatch,
        h('span', { class: 'card-name', text: item.label ?? id }),
        h('span', { class: 'card-kind', text: own ? id : 'other building' }),
      );
      if (own) {
        result.append(
          h('button', {
            class: 'card-edit',
            text: '⚙',
            title: 'Edit the material',
            on: {
              click: (event) => {
                event.stopPropagation();
                store.select({ kind: 'material', id });
              },
            },
          }),
        );
      }
      return result;
    };
    const own = new Set(materials.map(([id, item]) => `${id}|${JSON.stringify(item)}`));
    const others = this.library.filter(([id, item]) => !own.has(`${id}|${JSON.stringify(item)}`));
    this.grid.replaceChildren(
      ...(materials.length === 0 ? [h('p', { class: 'hint pad', text: 'No materials yet: add one, or import a texture set (the maps are recognized by their file names).' })] : []),
      ...materials.map(([id, item]) => card(id, item, true)),
      ...(others.length === 0 ? [] : [h('div', { class: 'catalog-divider', text: 'From other buildings' }), ...others.map(([id, item]) => card(id, item, false))]),
    );
  }

  private uniqueMaterialId(base: string): string {
    if (!Object.hasOwn(this.store.building.materials, base)) return base;
    for (let i = 2; ; i++) if (!Object.hasOwn(this.store.building.materials, `${base}-${i}`)) return `${base}-${i}`;
  }

  private addMaterial(): void {
    const id = this.uniqueMaterialId('paint');
    const hue = Math.floor(Math.random() * 360);
    this.store.commit(() => (this.store.building.materials[id] = materialSchema.parse({ label: 'New paint', color: hslHex(hue, 35, 70), roughness: 0.85 })));
    this.store.paint = id;
    this.store.select({ kind: 'material', id });
  }

  private async upload(files: readonly File[]): Promise<string[]> {
    const names: string[] = [];
    for (const file of files) {
      const name = await uploadFile(FILES_API, file, this.say);
      if (name !== null) names.push(name);
    }
    this.store.files = await request<string[]>(FILES_API);
    return names;
  }

  /** Copies texture images into the folder and makes one material of them. */
  private async importTextures(files: readonly File[]): Promise<void> {
    const names = (await this.upload(files)).filter((name) => IMAGE.test(name));
    if (names.length === 0) return;
    const { material, unknown } = materialFromTextures(names);
    const id = this.uniqueMaterialId(materialIdFrom(names));
    const label = id.replace(/-/g, ' ').replace(/^./, (letter) => letter.toUpperCase());
    this.store.commit(() => (this.store.building.materials[id] = materialSchema.parse({ label, ...material })));
    this.store.paint = id;
    this.store.select({ kind: 'material', id });
    this.show('materials');
    const maps = Object.keys(material).filter((key) => key.endsWith('Map') || key === 'map');
    this.say(`Material "${id}" with ${maps.length} map${maps.length === 1 ? '' : 's'} (${maps.join(', ')}).${unknown.length > 0 ? ` Not used: ${unknown.join(', ')}.` : ''} Set "repeat" to the texture's size in meters.`);
  }

  /** Copies models into the folder and adds each as a catalog item, measured and centered. */
  private async importModels(files: readonly File[]): Promise<void> {
    const names = await this.upload(files);
    for (const file of names.filter((name) => MODEL.test(name))) {
      let name = file
        .replace(MODEL, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
      if (!NAME.test(name)) name = 'item';
      if (this.store.catalog.has(name)) for (let i = 2; ; i++) if (!this.store.catalog.has(`${name}-${i}`)) {
        name = `${name}-${i}`;
        break;
      }
      try {
        const { scene } = await this.assets.model(`${FOLDER}${file}`);
        const bounds = new Box3().setFromObject(scene);
        const size = bounds.getSize(new Vector3());
        const center = bounds.getCenter(new Vector3());
        const data = newFurniture(name.replace(/-/g, ' ').replace(/^./, (letter) => letter.toUpperCase()), file);
        const guess = guessCategory(name);
        data.category = guess.category;
        data.placement = guess.placement;
        data.footprint = [Math.max(round(size.x), 0.05), Math.max(round(size.z), 0.05)];
        data.height = Math.max(round(size.y), 0.05);
        data.modelOffset = [round(-center.x), round(-bounds.min.y), round(-center.z)];
        if (guess.category === 'lighting') data.light = { color: '#ffd9a0', intensity: 4, distance: 6, offset: [0, guess.placement === 'ceiling' ? 0 : round(size.y * 0.85), 0], shadows: false };
        await this.saveItem(name, data);
        this.store.item = name;
        this.store.select({ kind: 'item', name });
        this.say(`Catalog item "${name}" (${data.category}, ${data.footprint[0]} × ${data.footprint[1]} m, ${data.height} m tall). Check its category and placement in Details.`);
      } catch (error) {
        this.say(`Could not load ${file}: ${error instanceof Error ? error.message : String(error)}`, true);
      }
    }
    this.show('catalog');
  }

  /** Saves a catalog item file and updates the catalog. */
  async saveItem(name: string, data: Furniture): Promise<void> {
    await request(`${FURNITURE_API}/${encodeURIComponent(name)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    this.store.catalog.set(name, data);
    this.store.catalogChanged();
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
