import {
  ACESFilmicToneMapping,
  Color,
  GridHelper,
  HemisphereLight,
  MathUtils,
  Object3D,
  PerspectiveCamera,
  Plane,
  NoToneMapping,
  Raycaster,
  Timer,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import type { SceneObject, Vec3 } from '@nox/formats';
import { Assets, Building, BuildingKit, Landscape, loadLandscape, Sky, SkySystem, Vehicle, type GameObject, type LandscapeModel, type Registry } from '@nox/framework';
import { World, loadVehicleModel } from '@nox/framework/internal';
import { round } from './dom';
import type { EditorStore } from './store';

export type GizmoMode = 'translate' | 'rotate' | 'scale';

const SNAP = { translate: 0.25, rotate: MathUtils.degToRad(15), scale: 0.1 } as const;

/** The 3D view: renders the real game objects, picks them and moves them with a gizmo. */
export class Viewport {
  readonly element: HTMLDivElement;
  readonly camera = new PerspectiveCamera(60, 1, 0.1, 5000);

  private readonly renderer = new WebGLRenderer({ antialias: true });
  private readonly world: World;
  private readonly orbit: OrbitControls;
  private readonly gizmo: TransformControls;
  private readonly helpers = new Object3D();
  private readonly instances = new Map<SceneObject, GameObject>();
  private readonly raycaster = new Raycaster();
  private readonly pointerDown = new Vector2();
  private snapping = false;
  private dragging = false;

  /** Loads the models of vehicle previews. */
  private readonly assets = new Assets();

  constructor(
    private readonly store: EditorStore,
    private readonly registry: Registry,
  ) {
    this.world = new World(registry, null);
    this.element = document.createElement('div');
    this.element.className = 'viewport';
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.element.append(this.renderer.domElement);

    // Editor-only helpers, kept out of the saved scene.
    this.helpers.name = '__editor__';
    const grid = new GridHelper(200, 200, 0x555555, 0x333333);
    grid.position.y = 0.005; // just above y = 0 to avoid flickering with floors
    this.helpers.add(grid);
    this.helpers.add(new HemisphereLight(0xffffff, 0x444444, 0.4));

    this.orbit = new OrbitControls(this.camera, this.renderer.domElement);
    this.orbit.enableDamping = true;

    this.gizmo = new TransformControls(this.camera, this.renderer.domElement);
    this.gizmo.addEventListener('dragging-changed', (event) => this.onDragChanged(event.value === true));
    this.gizmo.addEventListener('objectChange', () => this.onGizmoMoved());
    this.helpers.add(this.gizmo.getHelper());

    this.renderer.domElement.addEventListener('pointerdown', (event) => this.pointerDown.set(event.clientX, event.clientY));
    this.renderer.domElement.addEventListener('pointerup', (event) => this.onPointerUp(event));

    new ResizeObserver(() => this.resize()).observe(this.element);
    this.renderer.setAnimationLoop((time) => {
      this.timer.update(time);
      const dt = Math.min(this.timer.getDelta(), 0.1);
      this.orbit.update();
      this.updatePreviews(dt);
      this.renderer.render(this.world.scene, this.camera);
    });

    store.subscribe((change) => {
      if (change.kind === 'scene') this.rebuildAll();
      else if (change.kind === 'object') this.rebuild(change.object);
      else if (change.kind === 'selection') this.attachGizmo();
    });
  }

  /** Shows the scene from its saved camera. */
  resetCamera(): void {
    const { camera } = this.store.scene;
    this.camera.position.fromArray(camera.position);
    this.camera.fov = camera.fov;
    this.orbit.target.fromArray(camera.lookAt);
    this.camera.updateProjectionMatrix();
  }

  /** The current view, to use as the scene camera. */
  currentView(): { position: Vec3; lookAt: Vec3 } {
    const position = this.camera.position;
    const target = this.orbit.target;
    return {
      position: [round(position.x), round(position.y), round(position.z)],
      lookAt: [round(target.x), round(target.y), round(target.z)],
    };
  }

  setMode(mode: GizmoMode): void {
    this.gizmo.setMode(mode);
  }

  get mode(): GizmoMode {
    return this.gizmo.mode;
  }

  toggleSnapping(): boolean {
    this.snapping = !this.snapping;
    this.gizmo.setTranslationSnap(this.snapping ? SNAP.translate : null);
    this.gizmo.setRotationSnap(this.snapping ? SNAP.rotate : null);
    this.gizmo.setScaleSnap(this.snapping ? SNAP.scale : null);
    return this.snapping;
  }

  /** Point on the ground (y = 0) at the center of the view, where new objects are placed. */
  groundPointAtCenter(): Vec3 {
    return this.groundPoint(new Vector2(0, 0));
  }

  /** Point on the ground (y = 0) under a screen position, e.g. where an object type is dropped. */
  groundPointAt(clientX: number, clientY: number): Vec3 {
    const rect = this.renderer.domElement.getBoundingClientRect();
    return this.groundPoint(
      new Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1),
    );
  }

  get snapped(): boolean {
    return this.snapping;
  }

  private groundPoint(screen: Vector2): Vec3 {
    this.raycaster.setFromCamera(screen, this.camera);
    const point = new Vector3();
    const hit = this.raycaster.ray.intersectPlane(new Plane(new Vector3(0, 1, 0), 0), point);
    if (hit === null) point.copy(this.orbit.target);
    return [round(point.x), 0, round(point.z)];
  }

  /** Moves the camera to look at the selected object. */
  focusSelection(): void {
    const node = this.selectedNode();
    if (node === null) return;
    const target = node.getWorldPosition(new Vector3());
    const offset = this.camera.position.clone().sub(this.orbit.target);
    this.orbit.target.copy(target);
    this.camera.position.copy(target).add(offset.setLength(Math.min(offset.length(), 12)));
  }

  private rebuildAll(): void {
    for (const instance of this.instances.values()) this.world.destroyNow(instance);
    this.instances.clear();
    this.world.scene.remove(this.helpers);
    this.world.clear();
    this.world.scene.add(this.helpers);
    this.world.scene.background = new Color(this.store.scene.background);
    const errors: string[] = [];
    for (const object of this.store.scene.objects) {
      const error = this.create(object);
      if (error !== null) errors.push(error);
    }
    if (errors.length > 0) this.store.setStatus(errors.join(' | '));
    this.attachGizmo();
  }

  private rebuild(object: SceneObject): void {
    const previous = this.instances.get(object);
    if (previous !== undefined) this.world.destroyNow(previous);
    this.instances.delete(object);
    const error = this.create(object);
    this.store.setStatus(error ?? '');
    this.attachGizmo();
  }

  /** Renders one scene entry. Returns an error message instead of throwing. */
  private create(object: SceneObject): string | null {
    try {
      const instance = this.world.create(this.world.blueprintOf(object));
      this.instances.set(object, instance);
      this.previewVehicle(instance);
      this.previewBuilding(instance);
      this.previewLandscape(instance);
      this.previewSky(instance);
      return null;
    } catch (error: unknown) {
      return error instanceof Error ? error.message : String(error);
    }
  }

  /** Components do not run in the editor: show the model of a `vehicle` component anyway. */
  private previewVehicle(instance: GameObject): void {
    const vehicle = instance.components.find((component): component is Vehicle => component instanceof Vehicle);
    if (vehicle === undefined || vehicle.properties.file === '') return;
    let file: ReturnType<Registry['vehicle']>;
    try {
      file = this.registry.vehicle(vehicle.properties.file);
    } catch (error: unknown) {
      this.store.setStatus(error instanceof Error ? error.message : String(error));
      return;
    }
    this.assets.setFiles(this.registry.files);
    loadVehicleModel(this.assets, file, instance.node, () => instance.isDestroyed).catch((error: unknown) => {
      this.store.setStatus(`Vehicle "${file.name}": ${error instanceof Error ? error.message : String(error)}`);
    });
  }

  /** Components do not run in the editor: build the house of a `building` component anyway. */
  private previewBuilding(instance: GameObject): void {
    const building = instance.components.find((component): component is Building => component instanceof Building);
    if (building === undefined || building.properties.file === '') return;
    try {
      const file = this.registry.building(building.properties.file);
      this.assets.setFiles(this.registry.files);
      this.buildingKit ??= new BuildingKit(this.assets);
      const model = this.buildingKit.build(file.data, file.folder, (name) => this.registry.furniture(name));
      instance.node.add(model.root);
    } catch (error: unknown) {
      this.store.setStatus(error instanceof Error ? error.message : String(error));
    }
  }

  private buildingKit: BuildingKit | null = null;

  /** Terrains and skies shown for `landscape` and `sky` components, updated every frame. */
  private readonly previews: { instance: GameObject; update(dt: number): void; dispose(): void }[] = [];
  private readonly timer = new Timer();
  private skyHorizon: Color | null = null;

  private updatePreviews(dt: number): void {
    for (let index = this.previews.length - 1; index >= 0; index--) {
      const preview = this.previews[index];
      if (preview === undefined) continue;
      if (preview.instance.isDestroyed) {
        preview.dispose();
        this.previews.splice(index, 1);
      } else {
        preview.update(dt);
      }
    }
  }

  /** Components do not run in the editor: load the terrain of a `landscape` component anyway. */
  private previewLandscape(instance: GameObject): void {
    const landscape = instance.components.find((component): component is Landscape => component instanceof Landscape);
    if (landscape === undefined || landscape.properties.file === '') return;
    let file: ReturnType<Registry['world']>;
    try {
      file = this.registry.world(landscape.properties.file);
    } catch (error: unknown) {
      this.store.setStatus(error instanceof Error ? error.message : String(error));
      return;
    }
    this.assets.setFiles(this.registry.files);
    let model: LandscapeModel | null = null;
    let gone = false;
    this.previews.push({
      instance,
      update: (dt) => model?.update(dt, this.camera, this.skyHorizon ?? undefined),
      dispose: () => {
        gone = true;
        model?.root.removeFromParent();
        model?.dispose();
      },
    });
    loadLandscape(file.data, file.folder, this.assets, (message) => this.store.setStatus(message))
      .then((loaded) => {
        if (gone) {
          loaded.dispose();
          return;
        }
        model = loaded;
        instance.node.add(loaded.root);
      })
      .catch((error: unknown) => this.store.setStatus(`World "${file.name}": ${error instanceof Error ? error.message : String(error)}`));
  }

  /** Components do not run in the editor: show the sky (and its sun) of a `sky` component anyway. */
  private previewSky(instance: GameObject): void {
    const sky = instance.components.find((component): component is Sky => component instanceof Sky);
    if (sky === undefined || sky.properties.file === '') return;
    let system: SkySystem;
    try {
      system = new SkySystem(this.registry.world(sky.properties.file).data, { lights: sky.properties.lights });
    } catch (error: unknown) {
      this.store.setStatus(error instanceof Error ? error.message : String(error));
      return;
    }
    system.fixed = true;
    this.world.scene.add(system.root);
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = system.exposure;
    this.skyHorizon = system.horizon;
    this.previews.push({
      instance,
      update: (dt) => system.update(dt, this.camera),
      dispose: () => {
        system.root.removeFromParent();
        system.dispose();
        if (this.skyHorizon === system.horizon) this.skyHorizon = null;
        this.renderer.toneMapping = NoToneMapping;
        this.renderer.toneMappingExposure = 1;
      },
    });
  }

  private selectedNode(): Object3D | null {
    const { selected } = this.store;
    if (selected === null) return null;
    return this.instances.get(selected)?.node ?? null;
  }

  private attachGizmo(): void {
    const node = this.selectedNode();
    if (node === null) this.gizmo.detach();
    else this.gizmo.attach(node);
  }

  private onDragChanged(dragging: boolean): void {
    this.orbit.enabled = !dragging;
    this.dragging = dragging;
    if (dragging) this.store.checkpoint();
  }

  private onGizmoMoved(): void {
    const { selected } = this.store;
    const node = this.selectedNode();
    if (selected === null || node === null) return;
    selected.position = [round(node.position.x), round(node.position.y), round(node.position.z)];
    selected.rotation = [
      round(MathUtils.radToDeg(node.rotation.x)),
      round(MathUtils.radToDeg(node.rotation.y)),
      round(MathUtils.radToDeg(node.rotation.z)),
    ];
    selected.scale = [round(node.scale.x), round(node.scale.y), round(node.scale.z)];
    this.store.emit({ kind: 'transform', object: selected });
  }

  private onPointerUp(event: PointerEvent): void {
    // A click, not the end of a camera drag or gizmo drag.
    if (this.dragging || this.pointerDown.distanceTo(new Vector2(event.clientX, event.clientY)) > 4) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const pointer = new Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(pointer, this.camera);

    const roots = new Map<Object3D, SceneObject>();
    for (const [object, instance] of this.instances) roots.set(instance.node, object);
    const hits = this.raycaster.intersectObjects([...roots.keys()], true);

    for (const hit of hits) {
      let node: Object3D | null = hit.object;
      while (node !== null && !roots.has(node)) node = node.parent;
      if (node === null) continue;
      this.store.select(roots.get(node) ?? null);
      return;
    }
    this.store.select(null);
  }

  private resize(): void {
    const width = Math.max(1, this.element.clientWidth);
    const height = Math.max(1, this.element.clientHeight);
    this.renderer.setSize(width, height);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }
}
