import {
  ArrowHelper,
  BoxGeometry,
  CapsuleGeometry,
  CylinderGeometry,
  GridHelper,
  Group,
  HemisphereLight,
  DirectionalLight,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  PerspectiveCamera,
  Raycaster,
  Scene,
  SphereGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
  Color,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { round } from '@nox/editor-kit';
import type { Handle, VehicleStore } from './store';

export const FILES_URL = '/src/game/vehicles/';

/** The 3D view: the vehicle model, its wheels and every placeable point, with a gizmo. */
export class Viewport {
  readonly element: HTMLDivElement;
  /** Called when a model finished loading (or failed), with the mesh names found in it. */
  onModel: (meshNames: string[], loaded: boolean) => void = () => undefined;
  /** Called when the transform tool or snapping changes (keys or buttons), to update the buttons. */
  onToolsChange: () => void = () => undefined;

  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(55, 1, 0.1, 500);
  private readonly renderer = new WebGLRenderer({ antialias: true });
  private readonly orbit: OrbitControls;
  private readonly gizmo: TransformControls;
  private readonly proxy = new Object3D();
  private readonly modelRoot = new Group();
  private readonly overlay = new Group();
  private readonly raycaster = new Raycaster();
  private readonly pointerDown = new Vector2();
  private readonly loader = new GLTFLoader();
  private readonly partRoot = new Group();
  private readonly parts = new Map<string, { url: string; node: Object3D }>();
  private loadedModel = '';
  private loadToken = 0;
  private dragging = false;
  private snapping = true;

  constructor(private readonly store: VehicleStore) {
    this.element = document.createElement('div');
    this.element.className = 'viewport';
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.element.append(this.renderer.domElement);

    this.scene.background = new Color(0x262626);
    this.scene.add(new HemisphereLight(0xffffff, 0x444444, 1.2), this.modelRoot, this.partRoot, this.overlay, this.proxy);
    const sun = new DirectionalLight(0xffffff, 1.5);
    sun.position.set(5, 10, 6);
    this.scene.add(sun);
    const grid = new GridHelper(20, 40, 0x555555, 0x333333);
    this.scene.add(grid);

    this.camera.position.set(4.5, 3, 6);
    this.orbit = new OrbitControls(this.camera, this.renderer.domElement);
    this.orbit.target.set(0, 0.6, 0);
    this.orbit.enableDamping = true;

    this.gizmo = new TransformControls(this.camera, this.renderer.domElement);
    this.gizmo.size = 0.8;
    this.gizmo.addEventListener('dragging-changed', (event) => {
      this.dragging = event.value === true;
      this.orbit.enabled = !this.dragging;
    });
    this.gizmo.addEventListener('objectChange', () => this.onGizmoMoved());
    this.scene.add(this.gizmo.getHelper());

    this.renderer.domElement.addEventListener('pointerdown', (event) => this.pointerDown.set(event.clientX, event.clientY));
    this.renderer.domElement.addEventListener('pointerup', (event) => this.onPointerUp(event));
    window.addEventListener('keydown', (event) => this.onKey(event));

    new ResizeObserver(() => this.resize()).observe(this.element);
    this.renderer.setAnimationLoop(() => {
      this.orbit.update();
      this.renderer.render(this.scene, this.camera);
    });

    store.subscribe((source) => {
      this.syncModel();
      this.rebuildOverlay();
      if (source !== 'viewport') this.syncGizmo();
    });
    this.syncModel();
    this.rebuildOverlay();
  }

  private resize(): void {
    const width = Math.max(1, this.element.clientWidth);
    const height = Math.max(1, this.element.clientHeight);
    this.renderer.setSize(width, height);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  // --- Model ----------------------------------------------------------------

  private syncModel(): void {
    const { model, scale, modelOffset, modelRotation } = this.store.vehicle;
    this.modelRoot.scale.setScalar(scale);
    this.modelRoot.position.fromArray(modelOffset);
    this.modelRoot.rotation.set(
      MathUtils.degToRad(modelRotation[0]),
      MathUtils.degToRad(modelRotation[1]),
      MathUtils.degToRad(modelRotation[2]),
    );
    this.syncParts();
    if (model === this.loadedModel) return;
    this.loadedModel = model;
    const token = ++this.loadToken;
    this.loader.load(
      `${FILES_URL}${encodeURI(model)}`,
      (gltf) => {
        if (token !== this.loadToken) return;
        this.setModel(gltf.scene);
        const names: string[] = [];
        gltf.scene.traverse((node) => {
          if (node.name !== '') names.push(node.name);
        });
        this.onModel(names, true);
      },
      undefined,
      () => {
        if (token !== this.loadToken) return;
        this.setModel(this.placeholder());
        this.onModel([], false);
      },
    );
  }

  /** Separate models of wheels and doors, placed at the wheel center / door hinge. */
  private syncParts(): void {
    const { vehicle } = this.store;
    const wanted = new Map<string, { url: string; position: readonly number[] }>();
    for (const wheel of vehicle.wheels) {
      if (wheel.model !== undefined) wanted.set(`wheel:${wheel.position}`, { url: wheel.model, position: wheel.offset });
    }
    for (const door of vehicle.doors) {
      if (door.model !== undefined && vehicle.enterable) wanted.set(`door:${door.id}`, { url: door.model, position: door.hingePosition });
    }
    for (const [key, part] of this.parts) {
      if (wanted.get(key)?.url !== part.url) {
        part.node.removeFromParent();
        this.parts.delete(key);
      }
    }
    for (const [key, { url, position }] of wanted) {
      const existing = this.parts.get(key);
      if (existing !== undefined) {
        existing.node.position.fromArray(position as [number, number, number]);
        continue;
      }
      const holder = new Group();
      holder.position.fromArray(position as [number, number, number]);
      this.parts.set(key, { url, node: holder });
      this.partRoot.add(holder);
      this.loader.load(`${FILES_URL}${encodeURI(url)}`, (gltf) => holder.add(gltf.scene));
    }
  }

  private setModel(node: Object3D): void {
    this.modelRoot.clear();
    this.modelRoot.add(node);
  }

  /** A plain box shown while the vehicle has no model yet. */
  private placeholder(): Object3D {
    const body = new Mesh(new BoxGeometry(1.7, 0.6, 3.6), new MeshStandardMaterial({ color: 0x777c88, transparent: true, opacity: 0.55 }));
    body.position.y = 0.65;
    return body;
  }

  // --- Overlay: wheels and handles --------------------------------------------

  private rebuildOverlay(): void {
    this.overlay.clear();
    const { vehicle, selection } = this.store;

    for (const wheel of vehicle.wheels) {
      const geometry = new CylinderGeometry(wheel.radius, wheel.radius, wheel.width, 24);
      geometry.rotateZ(Math.PI / 2);
      const mesh = new Mesh(geometry, new MeshBasicMaterial({ color: 0x06d6a0, wireframe: true }));
      mesh.position.fromArray(wheel.offset);
      this.overlay.add(mesh);
    }

    for (const handle of this.store.handles()) {
      const selected = handle.id === selection;
      const position = handle.get();
      if (handle.kind === 'entry') {
        const ghost = new Group();
        ghost.position.fromArray(position);
        ghost.rotation.y = MathUtils.degToRad(handle.yaw?.get() ?? 0);
        const body = new Mesh(
          new CapsuleGeometry(0.3, 1.2, 4, 12),
          new MeshBasicMaterial({ color: handle.color, transparent: true, opacity: selected ? 0.7 : 0.4, depthTest: false }),
        );
        body.position.y = 0.9;
        body.renderOrder = 10;
        body.userData['handleId'] = handle.id;
        const facing = new ArrowHelper(new Vector3(0, 0, -1), new Vector3(0, 1.2, 0), 0.8, handle.color);
        ghost.add(body, facing);
        this.overlay.add(ghost);
        continue;
      }
      const marker = new Mesh(
        new SphereGeometry(selected ? 0.12 : 0.08, 16, 12),
        new MeshBasicMaterial({ color: handle.color, depthTest: false }),
      );
      marker.position.fromArray(position);
      marker.renderOrder = 10;
      marker.userData['handleId'] = handle.id;
      this.overlay.add(marker);
    }
  }

  // --- Gizmo ------------------------------------------------------------------

  private syncGizmo(): void {
    if (this.dragging) return;
    const handle = this.store.selection === null ? undefined : this.store.handle(this.store.selection);
    if (handle === undefined) {
      this.gizmo.detach();
      return;
    }
    this.proxy.position.fromArray(handle.get());
    if (handle.rotation !== undefined) {
      const [x, y, z] = handle.rotation.get();
      this.proxy.rotation.set(MathUtils.degToRad(x), MathUtils.degToRad(y), MathUtils.degToRad(z));
    } else {
      this.proxy.rotation.set(0, MathUtils.degToRad(handle.yaw?.get() ?? 0), 0);
    }
    this.proxy.scale.setScalar(handle.scale?.get() ?? 1);
    if (this.gizmo.object !== this.proxy) this.gizmo.attach(this.proxy);
    if (!this.canUse(handle, this.gizmo.mode)) this.setMode('translate');
    else this.setMode(this.gizmo.mode);
    this.applySnap();
  }

  get mode(): 'translate' | 'rotate' | 'scale' {
    return this.gizmo.mode;
  }

  get snapped(): boolean {
    return this.snapping;
  }

  /** Back to the starting view. */
  resetCamera(): void {
    this.camera.position.set(4.5, 3, 6);
    this.orbit.target.set(0, 0.6, 0);
  }

  /** Looks at the selected point. */
  focusSelection(): void {
    const handle = this.store.selection === null ? undefined : this.store.handle(this.store.selection);
    if (handle === undefined) return;
    const target = new Vector3().fromArray(handle.get());
    const offset = this.camera.position.clone().sub(this.orbit.target);
    this.orbit.target.copy(target);
    this.camera.position.copy(target).add(offset.setLength(Math.min(offset.length(), 4)));
  }

  /** Whether a tool applies to the selection (only some points can rotate or scale). */
  canUseMode(mode: 'translate' | 'rotate' | 'scale'): boolean {
    const handle = this.store.selection === null ? undefined : this.store.handle(this.store.selection);
    return mode === 'translate' || (handle !== undefined && this.canUse(handle, mode));
  }

  toggleSnapping(): void {
    this.snapping = !this.snapping;
    this.applySnap();
    this.onToolsChange();
  }

  private canUse(handle: Handle, mode: 'translate' | 'rotate' | 'scale'): boolean {
    if (mode === 'rotate') return handle.yaw !== undefined || handle.rotation !== undefined;
    if (mode === 'scale') return handle.scale !== undefined;
    return true;
  }

  setMode(mode: 'translate' | 'rotate' | 'scale'): void {
    if (!this.canUseMode(mode)) return;
    const handle = this.store.selection === null ? undefined : this.store.handle(this.store.selection);
    const yawOnly = mode === 'rotate' && handle?.rotation === undefined;
    this.gizmo.setMode(mode);
    this.gizmo.showX = !yawOnly;
    this.gizmo.showZ = !yawOnly;
    this.gizmo.showY = true;
    this.onToolsChange();
  }

  private applySnap(): void {
    this.gizmo.setTranslationSnap(this.snapping ? 0.05 : null);
    this.gizmo.setRotationSnap(this.snapping ? MathUtils.degToRad(5) : null);
    this.gizmo.setScaleSnap(this.snapping ? 0.05 : null);
  }

  private onGizmoMoved(): void {
    const handle = this.store.selection === null ? undefined : this.store.handle(this.store.selection);
    if (handle === undefined) return;
    this.store.commit(() => {
      if (this.gizmo.mode === 'rotate' && handle.rotation !== undefined) {
        const { x, y, z } = this.proxy.rotation;
        handle.rotation.set([round(MathUtils.radToDeg(x)), round(MathUtils.radToDeg(y)), round(MathUtils.radToDeg(z))]);
      } else if (this.gizmo.mode === 'rotate' && handle.yaw !== undefined) {
        handle.yaw.set(round(MathUtils.radToDeg(this.proxy.rotation.y)));
      } else if (this.gizmo.mode === 'scale' && handle.scale !== undefined) {
        handle.scale.set(Math.max(0.01, round(this.proxy.scale.x)));
      } else {
        const { x, y, z } = this.proxy.position;
        handle.set([round(x), round(y), round(z)]);
      }
    }, 'viewport');
  }

  private onKey(event: KeyboardEvent): void {
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.code === 'KeyW') this.setMode('translate');
    else if (event.code === 'KeyE') this.setMode('rotate');
    else if (event.code === 'KeyR') this.setMode('scale');
    else if (event.code === 'KeyG') this.toggleSnapping();
    else if (event.code === 'KeyF') this.focusSelection();
    else if (event.code === 'Escape') this.store.select(null);
  }

  private onPointerUp(event: PointerEvent): void {
    if (this.dragging || Math.hypot(event.clientX - this.pointerDown.x, event.clientY - this.pointerDown.y) > 4) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const hits = this.raycaster.intersectObjects(this.overlay.children, true);
    const hit = hits.find((item) => typeof item.object.userData['handleId'] === 'string');
    const id = hit?.object.userData['handleId'];
    this.store.select(typeof id === 'string' ? id : null);
  }
}
