import {
  ArrowHelper,
  Box3,
  BoxGeometry,
  BufferGeometry,
  CapsuleGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
  EdgesGeometry,
  Float32BufferAttribute,
  GridHelper,
  Group,
  HemisphereLight,
  LineBasicMaterial,
  LineDashedMaterial,
  LineLoop,
  LineSegments,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  PerspectiveCamera,
  Raycaster,
  Scene,
  SphereGeometry,
  SRGBColorSpace,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { CSS2DObject, CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { round } from '@nox/editor-kit';
import type { ColliderShapeData, Vec3 } from '@nox/formats';
import { furnitureColliders, zoneOutline } from '@nox/framework';
import type { FurnitureStore, Handle } from './store';
import { COLORS } from './store';

export const FILES_URL = '/src/game/buildings/';

type Mode = 'translate' | 'rotate' | 'scale';

/** A solid shape of a collider, centered at its origin (as Rapier builds it). */
function colliderGeometry(collider: ColliderShapeData): BufferGeometry {
  const [x, y, z] = collider.size;
  const radius = Math.max(x / 2, 0.005);
  switch (collider.shape) {
    case 'cylinder':
      return new CylinderGeometry(radius, radius, Math.max(y, 0.01), 32);
    case 'sphere':
      return new SphereGeometry(radius, 24, 16);
    case 'capsule':
      return new CapsuleGeometry(radius, Math.max(y - radius * 2, 0.01), 8, 24);
    default:
      return new BoxGeometry(Math.max(x, 0.01), Math.max(y, 0.01), Math.max(z, 0.01));
  }
}

/** The 3D view: the model, footprint, colliders, interaction zones, anchors and the gizmo. */
export class Viewport {
  readonly element: HTMLDivElement;
  /** Called when a model finished loading (or failed). */
  onModel: (loaded: boolean) => void = () => undefined;
  /** Called when the transform tool or snapping changes, to update the buttons. */
  onToolsChange: () => void = () => undefined;

  /** What to draw (toggled from the view's bar). */
  readonly show = { model: true, colliders: true, zones: true, labels: true };

  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(50, 1, 0.05, 500);
  private readonly renderer = new WebGLRenderer({ antialias: true });
  private readonly labels = new CSS2DRenderer();
  private readonly orbit: OrbitControls;
  private readonly gizmo: TransformControls;
  private readonly proxy = new Object3D();
  private readonly modelRoot = new Group();
  private readonly overlay = new Group();
  private readonly raycaster = new Raycaster();
  private readonly pointerDown = new Vector2();
  private readonly loader = new GLTFLoader();
  private loadedModel = '';
  private loadToken = 0;
  private dragging = false;
  private snapping = true;

  constructor(private readonly store: FurnitureStore) {
    this.element = document.createElement('div');
    this.element.className = 'viewport';
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.element.append(this.renderer.domElement);
    this.labels.domElement.className = 'zone-labels';
    this.element.append(this.labels.domElement);

    this.scene.background = new Color(0x262626);
    this.scene.add(new HemisphereLight(0xffffff, 0x444444, 1.4), this.modelRoot, this.overlay, this.proxy);
    const sun = new DirectionalLight(0xffffff, 1.8);
    sun.position.set(4, 8, 6);
    this.scene.add(sun);
    this.scene.add(new GridHelper(12, 48, 0x555555, 0x333333));

    this.orbit = new OrbitControls(this.camera, this.renderer.domElement);
    this.orbit.enableDamping = true;
    this.resetCamera();

    this.gizmo = new TransformControls(this.camera, this.renderer.domElement);
    this.gizmo.size = 0.8;
    this.gizmo.addEventListener('dragging-changed', (event) => {
      this.dragging = event.value === true;
      this.orbit.enabled = !this.dragging;
      if (!this.dragging) this.syncGizmo();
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
      this.labels.render(this.scene, this.camera);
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
    this.labels.setSize(width, height);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  /** Redraws after a change of {@link show}. */
  refresh(): void {
    this.modelRoot.visible = this.show.model;
    this.rebuildOverlay();
  }

  // --- Model ----------------------------------------------------------------

  private syncModel(): void {
    const { model, scale, modelOffset, modelRotation } = this.store.furniture;
    this.modelRoot.scale.setScalar(scale);
    this.modelRoot.position.fromArray(modelOffset);
    this.modelRoot.rotation.set(...(modelRotation.map((value) => MathUtils.degToRad(value)) as [number, number, number]));
    if (model === this.loadedModel) return;
    this.loadedModel = model;
    const token = ++this.loadToken;
    this.loader.load(
      `${FILES_URL}${encodeURI(model)}`,
      (gltf) => {
        if (token !== this.loadToken) return;
        this.setModel(gltf.scene);
        this.onModel(true);
      },
      undefined,
      () => {
        if (token !== this.loadToken) return;
        this.setModel(this.placeholder());
        this.onModel(false);
      },
    );
  }

  private setModel(node: Object3D): void {
    this.modelRoot.clear();
    this.modelRoot.add(node);
  }

  /** A box of the footprint shown while the item has no model. */
  private placeholder(): Object3D {
    const { footprint, height } = this.store.furniture;
    const box = new Mesh(new BoxGeometry(footprint[0], height, footprint[1]), new MeshStandardMaterial({ color: 0x777c88, transparent: true, opacity: 0.5 }));
    box.position.y = height / 2;
    box.userData['placeholder'] = true;
    return box;
  }

  /** Bounds of the model in item space (with its offset, rotation and scale), or `null` if none. */
  modelBounds(): { min: Vec3; max: Vec3 } | null {
    const node = this.modelRoot.children[0];
    if (node === undefined || node.userData['placeholder'] === true) return null;
    this.modelRoot.updateWorldMatrix(true, true);
    const box = new Box3().setFromObject(this.modelRoot, true);
    if (box.isEmpty()) return null;
    return { min: box.min.toArray(), max: box.max.toArray() };
  }

  /** Bounds of the named parts of the model (one per mesh), to fit colliders to them. */
  partBounds(): { name: string; min: Vec3; max: Vec3 }[] {
    const node = this.modelRoot.children[0];
    if (node === undefined || node.userData['placeholder'] === true) return [];
    this.modelRoot.updateWorldMatrix(true, true);
    const parts: { name: string; min: Vec3; max: Vec3 }[] = [];
    node.traverse((child) => {
      if (!(child instanceof Mesh)) return;
      const box = new Box3().setFromObject(child, true);
      if (!box.isEmpty()) parts.push({ name: child.name, min: box.min.toArray(), max: box.max.toArray() });
    });
    return parts;
  }

  // --- Overlay ------------------------------------------------------------------

  private rebuildOverlay(): void {
    for (const child of this.overlay.children) child.traverse((node) => node instanceof CSS2DObject && node.element.remove());
    this.overlay.clear();
    const { furniture: item, selection } = this.store;
    const test = this.store.test();

    // Footprint on the floor and the item's front (+Z).
    const [width, depth] = item.footprint;
    const outline = new BufferGeometry();
    outline.setAttribute('position', new Float32BufferAttribute([-width / 2, 0.005, -depth / 2, width / 2, 0.005, -depth / 2, width / 2, 0.005, depth / 2, -width / 2, 0.005, depth / 2], 3));
    this.overlay.add(new LineLoop(outline, new LineBasicMaterial({ color: 0x9aa4b2 })));
    this.overlay.add(new ArrowHelper(new Vector3(0, 0, 1), new Vector3(0, 0.01, depth / 2), 0.45, 0x9aa4b2, 0.15, 0.1));

    // Colliders (or the footprint box the game uses when there are none).
    if (this.show.colliders && item.collision) {
      const own = item.colliders.length > 0;
      furnitureColliders(item).forEach((collider, index) => {
        const id = own ? `collider:${index}` : null;
        const selected = id !== null && id === selection;
        const geometry = colliderGeometry(collider);
        const holder = new Group();
        holder.position.fromArray(collider.position);
        holder.rotation.y = MathUtils.degToRad(collider.rotation);
        if (own) {
          const fill = new Mesh(geometry, new MeshBasicMaterial({ color: COLORS.collider, transparent: true, opacity: selected ? 0.32 : 0.16, depthWrite: false }));
          fill.userData['handleId'] = id;
          holder.add(fill);
          holder.add(new LineSegments(new EdgesGeometry(geometry, 25), new LineBasicMaterial({ color: selected ? 0xffffff : COLORS.collider })));
        } else {
          const lines = new LineSegments(new EdgesGeometry(geometry), new LineDashedMaterial({ color: COLORS.collider, dashSize: 0.06, gapSize: 0.05, transparent: true, opacity: 0.6 }));
          lines.computeLineDistances();
          holder.add(lines);
        }
        this.overlay.add(holder);
      });
    }

    // Interaction zones.
    if (this.show.zones) {
      for (const zone of item.interactions) {
        const id = `zone:${zone.id}`;
        const selected = id === selection;
        const color =
          test.focused === zone.id ? 0xffd166 : test.facingAway.has(zone.id) ? 0x8899aa : test.inside.has(zone.id) ? 0x9dffc4 : zone.trigger === 'enter' ? 0x5ec8ff : COLORS.zone;
        const holder = new Group();
        holder.position.fromArray(zone.position);
        holder.rotation.y = MathUtils.degToRad(zone.rotation);
        const lines = new LineSegments(zoneOutline(zone), new LineBasicMaterial({ color: selected ? 0xffffff : color, depthTest: false, transparent: true }));
        lines.renderOrder = 5;
        const [zw, zh, zd] = zone.size;
        const solid = zone.shape === 'round' ? new CylinderGeometry(zw / 2, zw / 2, zh, 32) : new BoxGeometry(zw, zh, zd);
        solid.translate(0, zh / 2, 0);
        const fill = new Mesh(solid, new MeshBasicMaterial({ color, transparent: true, opacity: selected ? 0.18 : 0.07, depthWrite: false }));
        fill.userData['handleId'] = id;
        const floor = zone.shape === 'round' ? new CylinderGeometry(zw / 2, zw / 2, 0.01, 40) : new BoxGeometry(zw, 0.01, zd);
        const base = new Mesh(floor, new MeshBasicMaterial({ color, transparent: true, opacity: 0.3, depthWrite: false }));
        base.position.y = 0.006;
        holder.add(fill, base, lines);
        if (this.show.labels) {
          const text = `${zone.trigger === 'enter' ? '↳' : 'E'}  ${zone.label === '' ? zone.action : zone.label}`;
          const label = document.createElement('div');
          label.className = `zone-label${test.focused === zone.id ? ' focused' : ''}`;
          label.textContent = text;
          label.title = `${zone.id}: runs src/game/interactions/${zone.action}.interaction.ts`;
          const tag = new CSS2DObject(label);
          tag.position.set(0, Math.min(zh, 1.6) + 0.1, 0);
          holder.add(tag);
        }
        this.overlay.add(holder);
        const anchor = zone.anchor;
        if (anchor !== undefined) {
          const anchorId = `anchor:${zone.id}`;
          const marker = new Group();
          marker.position.fromArray(anchor.position);
          marker.rotation.y = MathUtils.degToRad(anchor.rotation);
          const dot = new Mesh(new SphereGeometry(anchorId === selection ? 0.09 : 0.06, 16, 12), new MeshBasicMaterial({ color: COLORS.anchor, depthTest: false }));
          dot.renderOrder = 10;
          dot.userData['handleId'] = anchorId;
          const arrow = new ArrowHelper(new Vector3(0, 0, 1), new Vector3(), 0.45, COLORS.anchor, 0.12, 0.08);
          const link = new BufferGeometry().setFromPoints([new Vector3(), new Vector3(zone.position[0] - anchor.position[0], -anchor.position[1], zone.position[2] - anchor.position[2]).applyAxisAngle(new Vector3(0, 1, 0), -MathUtils.degToRad(anchor.rotation))]);
          const dashed = new LineSegments(link, new LineDashedMaterial({ color: COLORS.anchor, dashSize: 0.05, gapSize: 0.04 }));
          dashed.computeLineDistances();
          marker.add(dot, arrow, dashed);
          this.overlay.add(marker);
        }
      }
    }

    // Lamp light.
    if (item.light !== undefined) {
      const bulb = new Mesh(new SphereGeometry(selection === 'light' ? 0.1 : 0.07, 16, 12), new MeshBasicMaterial({ color: item.light.color, depthTest: false }));
      bulb.position.fromArray(item.light.offset);
      bulb.renderOrder = 10;
      bulb.userData['handleId'] = 'light';
      this.overlay.add(bulb);
    }

    // The test player.
    const tester = this.store.tester;
    if (tester.enabled) {
      const ghost = new Group();
      ghost.position.fromArray(tester.position);
      ghost.rotation.y = MathUtils.degToRad(tester.yaw);
      const body = new Mesh(new CapsuleGeometry(0.25, 1.2, 4, 16), new MeshBasicMaterial({ color: COLORS.tester, transparent: true, opacity: selection === 'tester' ? 0.7 : 0.45 }));
      body.position.y = 0.85;
      body.userData['handleId'] = 'tester';
      ghost.add(body, new ArrowHelper(new Vector3(0, 0, -1), new Vector3(0, 1.5, 0), 0.7, COLORS.tester, 0.18, 0.12));
      this.overlay.add(ghost);
    }
  }

  // --- Gizmo ------------------------------------------------------------------

  private selected(): Handle | undefined {
    return this.store.selection === null ? undefined : this.store.handle(this.store.selection);
  }

  private syncGizmo(): void {
    if (this.dragging) return;
    const handle = this.selected();
    if (handle === undefined) {
      this.gizmo.detach();
      this.onToolsChange();
      return;
    }
    this.proxy.position.fromArray(handle.get());
    if (handle.rotation !== undefined) {
      this.proxy.rotation.set(...(handle.rotation.get().map((value) => MathUtils.degToRad(value)) as [number, number, number]));
    } else {
      this.proxy.rotation.set(0, MathUtils.degToRad(handle.yaw?.get() ?? 0), 0);
    }
    if (handle.size !== undefined) this.proxy.scale.fromArray(handle.size.get());
    else this.proxy.scale.setScalar(handle.scale?.get() ?? 1);
    if (this.gizmo.object !== this.proxy) this.gizmo.attach(this.proxy);
    this.setMode(this.canUse(handle, this.gizmo.mode) ? this.gizmo.mode : 'translate');
    this.applySnap();
  }

  get mode(): Mode {
    return this.gizmo.mode;
  }

  get snapped(): boolean {
    return this.snapping;
  }

  resetCamera(): void {
    const { footprint, height } = this.store.furniture;
    const reach = Math.max(footprint[0], footprint[1], height, 1.4);
    this.orbit.target.set(0, height / 2, 0);
    this.camera.position.set(reach * 1.6, height / 2 + reach * 1.1, reach * 2.2);
  }

  focusSelection(): void {
    const handle = this.selected();
    if (handle === undefined) return;
    const target = new Vector3().fromArray(handle.get());
    if (handle.size !== undefined) target.y += handle.kind === 'zone' ? handle.size.get()[1] / 2 : 0;
    const offset = this.camera.position.clone().sub(this.orbit.target);
    this.orbit.target.copy(target);
    this.camera.position.copy(target).add(offset.setLength(Math.min(offset.length(), 3.5)));
  }

  canUseMode(mode: Mode): boolean {
    const handle = this.selected();
    return mode === 'translate' || (handle !== undefined && this.canUse(handle, mode));
  }

  toggleSnapping(): void {
    this.snapping = !this.snapping;
    this.applySnap();
    this.onToolsChange();
  }

  private canUse(handle: Handle, mode: Mode): boolean {
    if (mode === 'rotate') return handle.yaw !== undefined || handle.rotation !== undefined;
    if (mode === 'scale') return handle.scale !== undefined || handle.size !== undefined;
    return true;
  }

  setMode(mode: Mode): void {
    if (!this.canUseMode(mode)) return;
    const handle = this.selected();
    const yawOnly = mode === 'rotate' && handle?.rotation === undefined;
    this.gizmo.setMode(mode);
    // Model scale is uniform; sizes of round shapes have one diameter (X drives Z).
    this.gizmo.space = mode === 'scale' || yawOnly ? 'local' : 'world';
    this.gizmo.showX = !yawOnly;
    this.gizmo.showZ = !yawOnly;
    this.gizmo.showY = true;
    this.onToolsChange();
  }

  private applySnap(): void {
    this.gizmo.setTranslationSnap(this.snapping ? 0.05 : null);
    this.gizmo.setRotationSnap(this.snapping ? MathUtils.degToRad(15) : null);
    this.gizmo.setScaleSnap(this.snapping ? 0.05 : null);
  }

  private onGizmoMoved(): void {
    const handle = this.selected();
    if (handle === undefined) return;
    const apply = (): void => {
      if (this.gizmo.mode === 'rotate' && handle.rotation !== undefined) {
        const { x, y, z } = this.proxy.rotation;
        handle.rotation.set([round(MathUtils.radToDeg(x)), round(MathUtils.radToDeg(y)), round(MathUtils.radToDeg(z))]);
      } else if (this.gizmo.mode === 'rotate' && handle.yaw !== undefined) {
        handle.yaw.set(round(MathUtils.radToDeg(this.proxy.rotation.y)));
      } else if (this.gizmo.mode === 'scale' && handle.size !== undefined) {
        handle.size.set([this.proxy.scale.x, this.proxy.scale.y, this.proxy.scale.z]);
      } else if (this.gizmo.mode === 'scale' && handle.scale !== undefined) {
        handle.scale.set(Math.max(0.01, round(this.proxy.scale.x)));
      } else {
        const { x, y, z } = this.proxy.position;
        handle.set([round(x), round(y), round(z)]);
      }
    };
    if (handle.kind === 'tester') this.store.moveTester(apply, 'viewport');
    else this.store.commit(apply, 'viewport');
  }

  private onKey(event: KeyboardEvent): void {
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement || event.target instanceof HTMLTextAreaElement) return;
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
    const hits = this.raycaster.intersectObjects([this.overlay, this.modelRoot], true);
    // Small markers first (anchors, the light), then the nearest shape, then the model.
    const ids = hits.map((hit) => {
      let node: Object3D | null = hit.object;
      while (node !== null && node !== this.modelRoot) node = node.parent;
      const id: unknown = hit.object.userData['handleId'];
      return typeof id === 'string' ? id : node === this.modelRoot ? 'model' : null;
    });
    const marker = ids.find((id) => id !== null && (id.startsWith('anchor:') || id === 'light' || id === 'tester'));
    const id = marker ?? ids.find((id) => id !== null) ?? null;
    this.store.select(id);
  }
}
