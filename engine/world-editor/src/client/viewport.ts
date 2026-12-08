import {
  ACESFilmicToneMapping,
  Box3,
  Color,
  MOUSE,
  Mesh,
  PCFShadowMap,
  PerspectiveCamera,
  Raycaster,
  Scene,
  SRGBColorSpace,
  Timer,
  Vector2,
  Vector3,
  WebGLRenderer,
  type Object3D,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Assets, SkySystem, WaterSurface } from '@nox/framework';
import {
  FoliageRenderer,
  loadLayerTextures,
  terrainGeometry,
  terrainMaterial,
  updateTerrainGeometry,
  type LayerTextures,
  type TerrainMaterial,
} from '@nox/framework/internal';
import {
  autoPaint,
  countInside,
  paintLayer,
  randomGenerator,
  scatterAdd,
  scatterErase,
  scatterOne,
  sculpt,
  type Brush,
  type GridRect,
  type ScatterContext,
} from './brush';
import { fileUrl, FOLDER } from './io';
import { FOLIAGE_TOOLS, PAINT_TOOLS, SCULPT_TOOLS, type Change, type WorldStore } from './store';

/** Colors of the brush ring. */
const RING = {
  raise: new Color('#4fc3ff'),
  lower: new Color('#ff9a3c'),
  shape: new Color('#b9e3ff'),
  paint: new Color('#7cff8a'),
  foliage: new Color('#ffe04f'),
  erase: new Color('#ff5a5a'),
};

/** The 3D view: the terrain with its brushes, foliage, water and the sky with the time of day. */
export class Viewport {
  readonly element = document.createElement('div');
  /** Messages for the status bar. */
  onMessage: (text: string, bad?: boolean) => void = () => {};
  /** What is under the cursor (for the status bar). */
  onCursor: (text: string) => void = () => {};
  /** The time, play state or a view option changed (the toolbar refreshes). */
  onViewChange: () => void = () => {};

  readonly assets = new Assets();
  private readonly renderer = new WebGLRenderer({ antialias: true });
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(55, 1, 0.5, 40000);
  private readonly orbit: OrbitControls;
  private readonly timer = new Timer();
  private readonly raycaster = new Raycaster();
  private readonly pointer = new Vector2();
  private readonly sky: SkySystem;
  private readonly terrain: Mesh;
  private terrainMaterial: TerrainMaterial | null = null;
  private textures: LayerTextures | null = null;
  private texturesKey = '';
  private texturesLoading = 0;
  private foliage: FoliageRenderer;
  private foliageField: unknown;
  private readonly foliageKeys: string[] = [];
  private readonly foliageVersions: number[] = [];
  private readonly pendingFoliage = new Set<number>();
  private lastFoliageBuild = 0;
  private readonly models = new Map<string, Promise<Object3D | null>>();
  private water: WaterSurface;
  private waterSize: number;
  private heightRange: [number, number] | null = null;
  private lastTime = '';

  /** Local point under the cursor, or null. */
  private cursor: Vector3 | null = null;
  private painting = false;
  private flattenTarget = 0;
  private shift = false;
  private readonly keys = new Set<string>();
  private readonly random = randomGenerator(Date.now() % 100000);
  private playing = false;
  private fogShown = false;
  /** Whether the water's copy of the ground heights is out of date. */
  private waterGround: 'stale' | 'fresh' = 'stale';
  private waterGroundTime = 0;
  private foliageShown = true;

  constructor(private readonly store: WorldStore) {
    this.element.className = 'viewport';
    const renderer = this.renderer;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFShadowMap;
    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.outputColorSpace = SRGBColorSpace;
    this.element.append(renderer.domElement);

    const { world } = store;
    this.sky = new SkySystem(world, { lights: true, shadows: true });
    this.sky.fixed = true;
    this.lastTime = JSON.stringify(world.time);
    this.scene.add(this.sky.root);
    this.scene.fog = null;

    this.terrain = new Mesh(terrainGeometry(store.field));
    this.terrain.name = 'terrain';
    this.terrain.receiveShadow = true;
    this.scene.add(this.terrain);
    this.foliage = new FoliageRenderer(store.field);
    this.foliageField = store.field;
    this.scene.add(this.foliage.root);
    this.water = new WaterSurface(world.water, world.terrain.size);
    this.water.setSky(this.sky);
    this.waterSize = world.terrain.size;
    this.scene.add(this.water.mesh);

    const canvas = renderer.domElement;
    // Registered before the orbit controls, so a brush can take the left button first.
    canvas.addEventListener('pointerdown', (event) => this.onPointerDown(event));
    canvas.addEventListener('pointermove', (event) => this.onPointerMove(event));
    canvas.addEventListener('pointerup', (event) => this.onPointerUp(event));
    canvas.addEventListener('pointercancel', (event) => this.onPointerUp(event));
    canvas.addEventListener('pointerleave', () => {
      if (!this.painting) this.cursor = null;
    });
    canvas.addEventListener('contextmenu', (event) => event.preventDefault());
    this.orbit = new OrbitControls(this.camera, canvas);
    this.orbit.enableDamping = true;
    this.orbit.maxPolarAngle = Math.PI / 2 + 0.25;
    this.orbit.zoomToCursor = true;
    window.addEventListener('keydown', (event) => this.onKey(event, true));
    window.addEventListener('keyup', (event) => this.onKey(event, false));
    window.addEventListener('blur', () => this.keys.clear());

    store.subscribe((source, change) => this.onChange(source, change));
    this.updateMouseButtons();
    this.onChange('load', { json: true, heights: 'all', splats: 'replaced', scatter: 'all' });
    new ResizeObserver(() => this.resize()).observe(this.element);
    this.renderer.setAnimationLoop((time) => this.frame(time));
  }

  // --- View --------------------------------------------------------------------------------------

  get hour(): number {
    return this.sky.hour;
  }

  /** Whether the day/night cycle runs in the view. */
  get cyclePlaying(): boolean {
    return this.playing;
  }

  get fogVisible(): boolean {
    return this.fogShown;
  }

  get foliageVisible(): boolean {
    return this.foliageShown;
  }

  /** Shows a time of day (the file's start hour is in Time of Day). */
  setHour(hour: number): void {
    this.sky.hour = ((hour % 24) + 24) % 24;
    this.sky.update(0, this.camera);
    this.onViewChange();
  }

  /** Runs or stops the day/night cycle in the view (at the file's day length, `speed` times faster). */
  togglePlay(speed = 1): void {
    this.playing = !this.playing;
    this.sky.fixed = !this.playing;
    this.sky.timeScale = speed;
    this.onViewChange();
  }

  setCycleSpeed(speed: number): void {
    this.sky.timeScale = speed;
  }

  toggleFog(): void {
    this.fogShown = !this.fogShown;
    this.scene.fog = this.fogShown ? this.sky.fog : null;
    this.onViewChange();
  }

  toggleFoliage(): void {
    this.foliageShown = !this.foliageShown;
    this.foliage.root.visible = this.foliageShown;
    this.onViewChange();
  }

  /** Looks at the whole terrain from above one side. */
  frameWorld(): void {
    const size = this.store.field.size;
    const center = new Vector3(0, this.store.field.heightAt(0, 0), 0);
    this.orbit.target.copy(center);
    this.camera.position.copy(center).add(new Vector3(0, size * 0.32, size * 0.55));
    this.orbit.update();
  }

  /** Looks at a point from close by. */
  focus(x: number, z: number, distance = 40): void {
    const y = this.store.field.heightAt(x, z);
    const offset = this.camera.position.clone().sub(this.orbit.target).setLength(distance);
    this.orbit.target.set(x, y, z);
    this.camera.position.copy(this.orbit.target).add(offset);
    this.orbit.update();
  }

  /** The point at the center of the view on the terrain. */
  viewCenter(): Vector3 {
    return this.orbit.target.clone();
  }

  // --- Changes ----------------------------------------------------------------------------------

  private onChange(source: string, change: Change): void {
    const { store } = this;
    if (source === 'selection') {
      this.updateMouseButtons();
      return;
    }
    if (source === 'catalog') {
      this.refreshTextures();
      return;
    }
    const { world } = store;
    if (change.heights !== null) {
      this.heightRange = null;
      this.waterGround = 'stale';
      if (change.heights === 'all') {
        const old = this.terrain.geometry;
        this.terrain.geometry = terrainGeometry(store.field);
        old.dispose();
      } else {
        const rect = change.heights;
        updateTerrainGeometry(this.terrain.geometry, store.field, { col0: rect.c0, row0: rect.r0, col1: rect.c1, row1: rect.r1 });
      }
    }
    if (this.foliageField !== store.field) {
      // A new heightfield (resolution, size or another file): new foliage renderer.
      this.foliage.dispose();
      this.foliage.root.removeFromParent();
      this.foliage = new FoliageRenderer(store.field);
      this.foliage.root.visible = this.foliageShown;
      this.foliageField = store.field;
      this.scene.add(this.foliage.root);
      this.foliageKeys.length = 0;
    }
    if (change.json) {
      if (world.terrain.size !== this.waterSize) {
        this.water.mesh.removeFromParent();
        this.water.dispose();
        this.water = new WaterSurface(world.water, world.terrain.size);
        this.water.setSky(this.sky);
        this.waterSize = world.terrain.size;
        this.scene.add(this.water.mesh);
        this.waterGround = 'stale';
      }
      this.water.setData(world.water);
      const time = JSON.stringify(world.time);
      const timeChanged = time !== this.lastTime;
      const hourChanged = source === 'load' || (JSON.parse(this.lastTime) as { hour?: number }).hour !== world.time.hour;
      this.lastTime = time;
      this.sky.setData(world, !hourChanged);
      this.sky.fixed = !this.playing;
      if (timeChanged || source === 'load') this.onViewChange();
      this.terrain.castShadow = world.terrain.castShadows;
      this.terrainMaterial?.setLayers(world.terrain.layers);
      this.refreshTextures();
    }
    if (change.splats === 'replaced') this.buildMaterial();
    if (change.json || change.scatter !== null) {
      this.foliage.setTypeCount(world.foliage.length);
      this.foliageKeys.length = Math.min(this.foliageKeys.length, world.foliage.length);
      world.foliage.forEach((type, index) => {
        const key = JSON.stringify(type);
        const listChanged = change.scatter === 'all' || (change.scatter !== null && change.scatter.includes(index));
        if (key !== this.foliageKeys[index] || listChanged) {
          this.foliageKeys[index] = key;
          this.pendingFoliage.add(index);
        }
      });
    }
    if (source === 'load') this.frameWorld();
  }

  /** Reloads the layer textures when their files or the texture size changed. */
  private refreshTextures(): void {
    const { terrain } = this.store.world;
    const key = JSON.stringify([terrain.textureSize, this.store.filesVersion, terrain.layers.map((layer) => [layer.map, layer.normalMap, layer.roughnessMap, layer.aoMap, layer.ormMap])]);
    if (key === this.texturesKey) return;
    this.texturesKey = key;
    const loading = ++this.texturesLoading;
    const version = this.store.filesVersion;
    void loadLayerTextures(terrain.layers, terrain.textureSize, (path) => fileUrl(path, version), (message) => this.onMessage(message, true)).then((textures) => {
      if (loading !== this.texturesLoading) {
        textures.dispose();
        return;
      }
      const old = this.textures;
      this.textures = textures;
      this.buildMaterial();
      old?.dispose();
    });
  }

  /** A new terrain material (other splat maps, textures or number of layers). */
  private buildMaterial(): void {
    const textures = this.textures;
    if (textures === null) return;
    const old = this.terrainMaterial;
    const material = terrainMaterial(this.store.world.terrain, this.store.splats, textures);
    if (old !== null) {
      material.uniforms.brushCenter.value.copy(old.uniforms.brushCenter.value);
      material.uniforms.brushRadius.value = old.uniforms.brushRadius.value;
    }
    this.terrainMaterial = material;
    this.terrain.material = material.material;
    old?.material.dispose();
  }

  private loadModel(path: string): Promise<Object3D | null> {
    let model = this.models.get(path);
    if (model === undefined) {
      model = this.assets.model(`${FOLDER}${path}`).then(
        (result) => result.scene,
        (error: unknown) => {
          this.models.delete(path);
          this.onMessage(`Could not load ${path}: ${error instanceof Error ? error.message : String(error)}`, true);
          return null;
        },
      );
      this.models.set(path, model);
    }
    return model;
  }

  /** Places the instances of the types waiting for it (not too often during a stroke). */
  private buildFoliage(now: number): void {
    if (this.pendingFoliage.size === 0) return;
    if (this.painting && now - this.lastFoliageBuild < 140) return;
    this.lastFoliageBuild = now;
    const { world } = this.store;
    for (const index of this.pendingFoliage) {
      const type = world.foliage[index];
      if (type === undefined) continue;
      const version = (this.foliageVersions[index] ?? 0) + 1;
      this.foliageVersions[index] = version;
      const foliage = this.foliage;
      void this.loadModel(type.model).then((model) => {
        if (this.foliageVersions[index] !== version || this.foliage !== foliage) return;
        const current = this.store.world.foliage[index];
        if (current === undefined) return;
        foliage.setType(index, current, model, this.store.scatter[index] ?? new Float32Array(0));
      });
    }
    this.pendingFoliage.clear();
  }

  // --- Picking ----------------------------------------------------------------------------------

  private range(): [number, number] {
    this.heightRange ??= this.store.field.range();
    return this.heightRange;
  }

  /** The terrain point under a screen position (ray marched over the heights), or null. */
  private pick(clientX: number, clientY: number): Vector3 | null {
    const bounds = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(((clientX - bounds.left) / bounds.width) * 2 - 1, -((clientY - bounds.top) / bounds.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const { ray } = this.raycaster;
    const field = this.store.field;
    const half = field.size / 2;
    const [low, high] = this.range();
    const box = new Box3(new Vector3(-half, low - 1, -half), new Vector3(half, high + 1, half));
    const entry = ray.intersectBox(box, new Vector3());
    if (entry === null) return null;
    const start = entry.distanceTo(ray.origin);
    const length = field.size * 1.5 + (high - low);
    const step = Math.max(field.spacing * 0.5, length / 3000);
    const point = new Vector3();
    const above = (t: number): number => {
      ray.at(t, point);
      return point.y - field.heightAt(point.x, point.z);
    };
    let previous = start;
    if (above(start) < 0) return entry;
    for (let t = start + step; t < start + length; t += step) {
      ray.at(t, point);
      if (Math.abs(point.x) > half + step || Math.abs(point.z) > half + step) break;
      if (above(t) <= 0) {
        let a = previous;
        let b = t;
        for (let i = 0; i < 12; i++) {
          const middle = (a + b) / 2;
          if (above(middle) > 0) a = middle;
          else b = middle;
        }
        ray.at(b, point);
        if (Math.abs(point.x) > half || Math.abs(point.z) > half) return null;
        point.y = field.heightAt(point.x, point.z);
        return point;
      }
      previous = t;
    }
    return null;
  }

  // --- Input ------------------------------------------------------------------------------------

  private updateMouseButtons(): void {
    // Left: the brush (orbit with Navigate). Right: orbit. Middle: pan.
    this.orbit.mouseButtons = { LEFT: this.store.tool === 'navigate' ? MOUSE.ROTATE : null, MIDDLE: MOUSE.PAN, RIGHT: MOUSE.ROTATE };
  }

  private brushTool(): boolean {
    return this.store.tool !== 'navigate';
  }

  private onPointerDown(event: PointerEvent): void {
    this.shift = event.shiftKey;
    if (event.button !== 0 || !this.brushTool()) return;
    const point = this.pick(event.clientX, event.clientY);
    if (point === null) return;
    const { store } = this;
    const tool = store.tool;
    if (PAINT_TOOLS.includes(tool) && store.world.terrain.layers.length === 0) {
      this.onMessage('Add a layer first (Layers tab, under the view).', true);
      return;
    }
    if (FOLIAGE_TOOLS.includes(tool) && store.activeTypes().length === 0) {
      this.onMessage(store.world.foliage.length === 0 ? 'Import a model in the Foliage tab first (under the view).' : 'Pick a foliage type in the Foliage tab first.', true);
      return;
    }
    event.preventDefault();
    this.renderer.domElement.setPointerCapture(event.pointerId);
    this.cursor = point;
    this.painting = true;
    this.flattenTarget = point.y;
    store.beginStroke(SCULPT_TOOLS.includes(tool) ? 'heights' : PAINT_TOOLS.includes(tool) ? 'splats' : 'scatter');
    if (tool === 'place') {
      this.placeOne(point);
      return;
    }
    this.applyBrush(1 / 30);
  }

  private onPointerMove(event: PointerEvent): void {
    this.shift = event.shiftKey;
    if (!this.brushTool() && !this.painting) {
      this.cursor = null;
      this.describeCursor(this.pick(event.clientX, event.clientY));
      return;
    }
    this.cursor = this.pick(event.clientX, event.clientY) ?? (this.painting ? this.cursor : null);
    this.describeCursor(this.cursor);
  }

  private onPointerUp(event: PointerEvent): void {
    if (!this.painting) return;
    this.painting = false;
    if (this.renderer.domElement.hasPointerCapture(event.pointerId)) this.renderer.domElement.releasePointerCapture(event.pointerId);
    this.store.endStroke();
  }

  private onKey(event: KeyboardEvent, down: boolean): void {
    this.shift = event.shiftKey;
    const target = event.target;
    if (target instanceof HTMLInputElement || target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement) return;
    if (event.ctrlKey || event.metaKey || event.altKey) {
      this.keys.clear();
      return;
    }
    if (!['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight'].includes(event.code)) return;
    if (down) this.keys.add(event.code);
    else this.keys.delete(event.code);
  }

  private describeCursor(point: Vector3 | null): void {
    if (point === null) {
      this.onCursor('');
      return;
    }
    const { store } = this;
    const slope = store.field.slopeAt(point.x, point.z);
    const layers = store.world.terrain.layers;
    const layer = layers.length === 0 ? '' : ` · ${layers[store.splats.strongestAt(point.x, point.z, store.field.size, layers.length)]?.name ?? ''}`;
    let foliage = '';
    if (FOLIAGE_TOOLS.includes(store.tool)) {
      const count = store.activeTypes().reduce((sum, index) => sum + countInside(store.scatter[index] ?? new Float32Array(0), point.x, point.z, store.brush.radius), 0);
      foliage = ` · ${count} in the brush`;
    }
    this.onCursor(`x ${point.x.toFixed(1)}  z ${point.z.toFixed(1)}  height ${point.y.toFixed(2)} m  slope ${slope.toFixed(0)}°${layer}${foliage}`);
  }

  // --- Brushes ----------------------------------------------------------------------------------

  private brushAt(point: Vector3): Brush {
    const { brush } = this.store;
    return { x: point.x, z: point.z, radius: brush.radius, strength: brush.strength, falloff: brush.falloff };
  }

  private scatterContext(index: number): ScatterContext | null {
    const { store } = this;
    const type = store.world.foliage[index];
    if (type === undefined) return null;
    return { field: store.field, splats: store.splats, layerIds: store.world.terrain.layers.map((layer) => layer.id), type, random: this.random };
  }

  private placeOne(point: Vector3): void {
    const { store } = this;
    const index = store.activeTypes()[0];
    if (index === undefined) return;
    const context = this.scatterContext(index);
    if (context === null) return;
    store.scatter[index] = scatterOne(store.scatter[index] ?? new Float32Array(0), context, point.x, point.z);
    store.strokeChanged(null, [index]);
  }

  /** One step of the brush under the cursor, for `dt` seconds. */
  private applyBrush(dt: number): void {
    const point = this.cursor;
    const { store } = this;
    if (point === null || !store.stroking) return;
    const brush = this.brushAt(point);
    const tool = store.tool;
    let rect: GridRect | null;
    switch (tool) {
      case 'raise':
        rect = sculpt(store.field, brush, this.shift ? 'lower' : 'raise', dt);
        break;
      case 'smooth':
      case 'noise':
      case 'erode':
        rect = sculpt(store.field, brush, tool, dt, { seed: 7 });
        break;
      case 'flatten':
        rect = sculpt(store.field, brush, 'flatten', dt, { target: this.flattenTarget });
        break;
      case 'paint':
        rect = paintLayer(store.splats, store.field.size, store.world.terrain.layers.length, store.layer, brush, dt);
        break;
      case 'auto-paint':
        rect = autoPaint(store.field, store.splats, store.world.terrain.layers, brush, dt);
        break;
      case 'foliage':
      case 'foliage-erase': {
        const erase = tool === 'foliage-erase' || this.shift;
        const changed: number[] = [];
        for (const index of store.activeTypes()) {
          const list = store.scatter[index] ?? new Float32Array(0);
          const context = this.scatterContext(index);
          if (context === null) continue;
          const next = erase ? scatterErase(list, brush, dt, this.random) : scatterAdd(list, context, brush, dt);
          if (next !== list) {
            store.scatter[index] = next;
            changed.push(index);
          }
        }
        store.strokeChanged(null, changed);
        return;
      }
      default:
        return;
    }
    store.strokeChanged(rect);
  }

  // --- Frame ------------------------------------------------------------------------------------

  private resize(): void {
    const width = Math.max(this.element.clientWidth, 1);
    const height = Math.max(this.element.clientHeight, 1);
    this.renderer.setSize(width, height);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  /** WASD / arrows move the view over the terrain, Q / E down and up; Shift is faster. */
  private fly(dt: number): void {
    if (this.keys.size === 0) return;
    const distance = this.camera.position.distanceTo(this.orbit.target);
    const fast = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    const speed = Math.max(distance, 10) * (fast ? 2.4 : 0.9) * dt;
    const forward = this.orbit.target.clone().sub(this.camera.position).setY(0);
    if (forward.lengthSq() < 1e-6) forward.set(0, 0, -1);
    forward.normalize();
    const right = new Vector3(-forward.z, 0, forward.x);
    const move = new Vector3();
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) move.add(forward);
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) move.sub(forward);
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) move.add(right);
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) move.sub(right);
    if (this.keys.has('KeyE')) move.y += 1;
    if (this.keys.has('KeyQ')) move.y -= 1;
    if (move.lengthSq() === 0) return;
    move.normalize().multiplyScalar(speed);
    this.camera.position.add(move);
    this.orbit.target.add(move);
  }

  private frame(time: number): void {
    this.timer.update(time);
    const dt = Math.min(this.timer.getDelta(), 0.1);
    const { store } = this;
    this.fly(dt);
    this.orbit.update();
    if (this.painting && store.tool !== 'place') this.applyBrush(dt);
    this.buildFoliage(time);

    // The brush ring.
    const material = this.terrainMaterial;
    if (material !== null) {
      const show = this.brushTool() && this.cursor !== null;
      material.uniforms.brushRadius.value = show ? store.brush.radius : 0;
      material.uniforms.brushFalloff.value = store.brush.falloff;
      if (this.cursor !== null) material.uniforms.brushCenter.value.set(this.cursor.x, this.cursor.z);
      const tool = store.tool;
      const ring =
        tool === 'raise' ? (this.shift ? RING.lower : RING.raise)
        : SCULPT_TOOLS.includes(tool) ? RING.shape
        : PAINT_TOOLS.includes(tool) ? RING.paint
        : tool === 'foliage-erase' || (tool === 'foliage' && this.shift) ? RING.erase
        : RING.foliage;
      material.uniforms.brushColor.value.copy(ring);
    }

    const distance = this.camera.position.distanceTo(this.orbit.target);
    this.sky.shadowDistance = Math.min(Math.max(distance * 1.1 + 40, 60), 600);
    const hour = this.sky.hour;
    this.sky.update(dt, this.camera);
    if (this.playing && Math.floor(hour * 12) !== Math.floor(this.sky.hour * 12)) this.onViewChange();
    this.renderer.toneMappingExposure = this.sky.exposure;
    // The water's depth follows the terrain, a few times per second while sculpting.
    const now = performance.now();
    if (this.waterGround === 'stale' && now - this.waterGroundTime > 300) {
      this.water.setGround(this.store.field);
      this.waterGround = 'fresh';
      this.waterGroundTime = now;
    }
    this.water.update(dt);
    this.foliage.update(dt, this.camera.position);
    this.renderer.render(this.scene, this.camera);
  }
}
