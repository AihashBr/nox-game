import {
  ACESFilmicToneMapping,
  Box3,
  BoxGeometry,
  BufferGeometry,
  CircleGeometry,
  Color,
  DirectionalLight,
  EdgesGeometry,
  Float32BufferAttribute,
  Fog,
  Group,
  HemisphereLight,
  LineBasicMaterial,
  LineSegments,
  MathUtils,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  MOUSE,
  Object3D,
  OrthographicCamera,
  PCFShadowMap,
  PerspectiveCamera,
  Plane,
  PlaneGeometry,
  Raycaster,
  RingGeometry,
  Scene,
  SphereGeometry,
  SRGBColorSpace,
  Timer,
  Vector2,
  Vector3,
  WebGLRenderer,
  type Material,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { Furniture, Opening, Roof } from '@nox/formats';
import { Assets, BuildingKit, buildingPartOf, type BuildingModel, type BuildingPart, type FurnitureFile } from '@nox/framework';
import { levelBounds, levelRise, stairsFootprint, wallLength, wallRightNormal } from '@nox/framework/internal';
import {
  areaAt,
  constrainAngle,
  distance,
  insidePolygon,
  nearestEnd,
  nearestWall,
  newWallId,
  openingFits,
  polygonArea,
  projectOnWall,
  round,
  snapToGrid,
  syncRooms,
  wallExists,
  type Point,
} from './plan';
import { sameSelection, type BuildingStore, type Selection } from './store';

export const FOLDER = '/src/game/buildings/';

type PartSelection = Exclude<Selection, { kind: 'material' } | { kind: 'item' }>;

/** A draggable point shown for the selection (wall ends, roof corners, stairs start). */
interface Handle {
  readonly point: Point;
  move(point: Point): void;
}

/** What the left button is doing. */
type Drag =
  | { kind: 'rect'; start: Point; end: Point; floorOnly: boolean }
  | { kind: 'furniture'; level: number; index: number; offset: Point }
  | { kind: 'opening'; level: number; wall: number; index: number; grab: number }
  | { kind: 'handle'; handle: Handle }
  | { kind: 'look'; x: number; y: number };

const HIGHLIGHT = new LineBasicMaterial({ color: 0xffb340, depthTest: false, transparent: true });
const HOVER = new LineBasicMaterial({ color: 0x5ab0ff, depthTest: false, transparent: true, opacity: 0.8 });
const ERASE = new LineBasicMaterial({ color: 0xff4040, depthTest: false, transparent: true });
const PREVIEW = new MeshBasicMaterial({ color: 0x3d8bff, transparent: true, opacity: 0.45, depthWrite: false });
const PREVIEW_BAD = new MeshBasicMaterial({ color: 0xff4040, transparent: true, opacity: 0.45, depthWrite: false });
const HANDLE = new MeshBasicMaterial({ color: 0xffb340, depthTest: false });

/** Sky colors by sun height: night, sunrise, day. */
const SKY = { night: new Color(0x0b1224), dawn: new Color(0xe9a174), day: new Color(0x9cc6ec) };

/**
 * The 3D view of the building editor: the building rebuilt from the file on every change, the
 * tools (draw walls and rooms, place doors, windows, furniture, stairs and roofs, paint, erase),
 * the selection with its handles, a cutaway view of the walls, levels, a top view, a walk-through
 * camera and the time of day.
 */
export class Viewport {
  readonly element = document.createElement('div');
  /** Messages for the status bar. */
  onMessage: (text: string, bad?: boolean) => void = () => {};
  /** Where the cursor is on the plan (for the status bar). */
  onCursor: (text: string) => void = () => {};
  /** The camera, time or a mode changed (the toolbar refreshes). */
  onViewChange: () => void = () => {};

  readonly assets = new Assets();
  private readonly kit = new BuildingKit(this.assets);
  private readonly renderer = new WebGLRenderer({ antialias: true });
  private readonly scene = new Scene();
  private readonly perspective = new PerspectiveCamera(50, 1, 0.05, 500);
  private readonly top = new OrthographicCamera(-10, 10, 10, -10, 0.1, 500);
  private camera: PerspectiveCamera | OrthographicCamera = this.perspective;
  private readonly orbit: OrbitControls;
  private readonly sun = new DirectionalLight(0xffffff, 2);
  private readonly hemisphere = new HemisphereLight(0xdfeeff, 0x4a5a3a, 1);
  private readonly ground: Mesh;
  private readonly grid = new Group();
  private readonly overlay = new Group();
  private readonly highlight = new Group();
  private readonly handles = new Group();
  private readonly cursor: Mesh;
  private readonly label = document.createElement('div');
  private readonly raycaster = new Raycaster();
  private readonly timer = new Timer();
  private model: BuildingModel | null = null;
  private stale = true;
  private drag: Drag | null = null;
  private chain: { first: Point; last: Point } | null = null;
  private hoverPoint: Point | null = null;
  private hoverPart: BuildingPart | null = null;
  private readonly pointer = new Vector2();
  private readonly ghosts = new Map<string, Group>();
  private ghost: Group | null = null;
  private shift = false;
  private alt = false;
  private gridShown = true;
  private hourValue = 15;
  private walkState: { yaw: number; pitch: number; keys: Set<string> } | null = null;

  constructor(private readonly store: BuildingStore) {
    this.element.className = 'viewport';
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.element.append(this.renderer.domElement);
    this.label.className = 'measure';
    this.label.hidden = true;
    this.element.append(this.label);
    this.kit.onError = (message) => this.onMessage(message, true);

    this.scene.fog = new Fog(0x9cc6ec, 60, 220);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.02;
    const shadow = this.sun.shadow.camera;
    shadow.left = -25;
    shadow.right = 25;
    shadow.top = 25;
    shadow.bottom = -25;
    shadow.far = 120;
    this.scene.add(this.sun, this.sun.target, this.hemisphere);

    this.ground = new Mesh(new CircleGeometry(160, 48), new MeshStandardMaterial({ color: 0x6f8a4e, roughness: 1 }));
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.position.y = -0.001;
    this.ground.receiveShadow = true;
    this.cursor = new Mesh(new RingGeometry(0.07, 0.11, 24), new MeshBasicMaterial({ color: 0xffffff, depthTest: false, transparent: true }));
    this.cursor.rotation.x = -Math.PI / 2;
    this.cursor.renderOrder = 10;
    this.overlay.add(this.cursor, this.highlight, this.handles);
    this.scene.add(this.ground, this.grid, this.overlay);

    this.perspective.position.set(9, 10, 13);
    this.top.position.set(0, 60, 0);
    this.top.up.set(0, 0, -1);
    // Registered before the orbit controls, so a tool can take the left button first.
    const canvas = this.renderer.domElement;
    canvas.addEventListener('pointerdown', (event) => this.onPointerDown(event));
    canvas.addEventListener('pointermove', (event) => this.onPointerMove(event));
    canvas.addEventListener('pointerup', (event) => this.onPointerUp(event));
    canvas.addEventListener('dblclick', () => this.endChain());
    canvas.addEventListener('pointerleave', () => {
      this.hoverPoint = null;
      this.hoverPart = null;
      this.refreshOverlay();
    });
    canvas.addEventListener('contextmenu', (event) => event.preventDefault());
    this.orbit = new OrbitControls(this.camera, canvas);
    this.orbit.enableDamping = true;
    this.orbit.maxPolarAngle = Math.PI / 2 - 0.02;
    this.orbit.target.set(0, 0, 0);
    window.addEventListener('keydown', (event) => this.onKey(event, true));
    window.addEventListener('keyup', (event) => this.onKey(event, false));

    store.subscribe((source) => {
      if (source === 'edit' || source === 'load' || source === 'catalog') this.stale = true;
      if (source === 'load') {
        this.chain = null;
        this.frameBuilding();
      }
      if (source === 'selection' && store.tool !== 'wall') this.chain = null;
      this.updateMouseButtons();
      this.refreshOverlay();
    });
    this.updateMouseButtons();
    this.setHour(this.hourValue);
    new ResizeObserver(() => this.resize()).observe(this.element);
    this.renderer.setAnimationLoop((time) => this.frame(time));
    this.frameBuilding();
  }

  // --- View --------------------------------------------------------------------------------------

  get isTopView(): boolean {
    return this.camera === this.top;
  }

  get hour(): number {
    return this.hourValue;
  }

  get walking(): boolean {
    return this.walkState !== null;
  }

  get gridVisible(): boolean {
    return this.gridShown;
  }

  /** Sun, sky and lamps for a time of day (0–24). */
  setHour(hour: number): void {
    this.hourValue = ((hour % 24) + 24) % 24;
    const angle = ((this.hourValue - 6) / 12) * Math.PI;
    const height = Math.sin(angle);
    this.sun.position.set(-Math.cos(angle) * 30, Math.max(height, 0.05) * 40, 18);
    this.sun.intensity = Math.max(height, 0) * 2.6;
    const daylight = MathUtils.smoothstep(height, -0.15, 0.35);
    const warm = 1 - Math.min(Math.abs(height) / 0.35, 1);
    const sky = SKY.night.clone().lerp(SKY.day, daylight).lerp(SKY.dawn, warm * 0.6);
    this.sun.color.setRGB(1, 0.85 + 0.15 * (1 - warm), 0.7 + 0.3 * (1 - warm));
    this.scene.background = sky;
    if (this.scene.fog instanceof Fog) this.scene.fog.color.copy(sky);
    this.hemisphere.intensity = 0.25 + daylight * 0.9;
    this.hemisphere.color.copy(sky).lerp(new Color(0xffffff), 0.5);
    this.syncLamps();
    this.onViewChange();
  }

  /** Switches between the 3D view and the top (plan) view. */
  toggleTopView(): void {
    if (this.walking) this.toggleWalk();
    const target = this.orbit.target.clone();
    this.camera = this.isTopView ? this.perspective : this.top;
    this.orbit.object = this.camera;
    this.orbit.enableRotate = !this.isTopView;
    if (this.isTopView) {
      this.top.position.set(target.x, target.y + 60, target.z);
      this.top.zoom = 1;
      this.top.updateProjectionMatrix();
    }
    this.orbit.update();
    this.resize();
    this.onViewChange();
  }

  toggleGrid(): void {
    this.gridShown = !this.gridShown;
    this.refreshOverlay();
    this.onViewChange();
  }

  /** Frames the current level's walls (or the origin when empty). */
  frameBuilding(): void {
    const bounds = levelBounds(this.store.currentLevel);
    const [x0, z0, x1, z1] = bounds ?? [-4, -4, 4, 4];
    const center = new Vector3((x0 + x1) / 2, this.planeY(), (z0 + z1) / 2);
    const size = Math.max(x1 - x0, z1 - z0, 6);
    this.orbit.target.copy(center);
    if (this.isTopView) {
      this.top.position.set(center.x, center.y + 60, center.z);
      this.top.zoom = 18 / size;
      this.top.updateProjectionMatrix();
    } else {
      this.perspective.position.copy(center).add(new Vector3(size * 0.75, size * 0.95, size * 1.1));
    }
    this.orbit.update();
  }

  /** Walk through the building (WASD / arrows, drag to look, Esc to leave). */
  toggleWalk(): void {
    if (this.walkState !== null) {
      this.walkState = null;
      this.camera = this.perspective;
      this.orbit.object = this.perspective;
      this.orbit.enabled = true;
      this.perspective.position.copy(this.orbit.target).add(new Vector3(8, 9, 12));
      this.orbit.update();
      this.onMessage('Back to the editing view.');
    } else {
      if (this.isTopView) this.toggleTopView();
      const target = this.orbit.target;
      this.orbit.enabled = false;
      this.perspective.position.set(target.x, this.planeY() + 1.65, target.z);
      this.walkState = { yaw: 0, pitch: 0, keys: new Set() };
      this.onMessage('Walking: W A S D or arrows to move, drag to look around, Shift to hurry, Esc to stop.');
    }
    this.refreshOverlay();
    this.onViewChange();
  }

  /** Lamps glow more at night. */
  private syncLamps(): void {
    const night = 1 - MathUtils.smoothstep(Math.sin(((this.hourValue - 6) / 12) * Math.PI), -0.1, 0.3);
    for (const light of this.model?.lights ?? []) {
      const base: unknown = light.userData['baseIntensity'];
      if (typeof base !== 'number') light.userData['baseIntensity'] = light.intensity;
      light.intensity = (typeof base === 'number' ? base : light.intensity) * (0.25 + 0.75 * night);
    }
  }

  // --- Building ---------------------------------------------------------------------------------

  /** A catalog item as the kit needs it. */
  furnitureFile(name: string): FurnitureFile | undefined {
    const data = this.store.catalog.get(name);
    return data === undefined ? undefined : { name, data, folder: FOLDER };
  }

  private rebuild(): void {
    this.stale = false;
    const previous = this.model;
    try {
      const model = this.kit.build(this.store.building, FOLDER, (name) => this.furnitureFile(name));
      this.scene.add(model.root);
      this.model = model;
      void model.ready.then(() => {
        if (this.model === model) this.refreshOverlay();
      });
    } catch (error: unknown) {
      this.onMessage(`Could not build: ${error instanceof Error ? error.message : String(error)}`, true);
      this.model = null;
    }
    if (previous !== null) {
      this.scene.remove(previous.root);
      previous.dispose();
    }
    this.kit.prune();
    this.syncLamps();
    this.refreshOverlay();
  }

  /** Height of the current level's floor in the scene. */
  private planeY(): number {
    return this.store.building.foundation + this.store.currentLevel.elevation;
  }

  /** Shows the levels up to the current one, roofs as the wall view says, and cuts walls away. */
  private applyVisibility(): void {
    const model = this.model;
    if (model === null) return;
    const current = this.store.level;
    const walking = this.walking;
    const tool = this.store.tool;
    model.levels.forEach((level, index) => {
      level.group.visible = walking || index <= current;
      for (const roof of level.roofs) {
        roof.visible = this.store.showRoofs && (walking || tool === 'roof' || index < current || this.store.wallView === 'up');
      }
    });
    const level = model.levels[current];
    const data = this.store.currentLevel;
    if (level === undefined) return;
    const bounds = levelBounds(data);
    const center: Point = bounds === null ? [0, 0] : [(bounds[0] + bounds[2]) / 2, (bounds[1] + bounds[3]) / 2];
    const eye: Point = [this.camera.position.x, this.camera.position.z];
    level.walls.forEach((group, index) => {
      const wall = data.walls[index];
      if (wall === undefined) return;
      const height = wall.height ?? data.height;
      let cut = false;
      if (!walking && this.store.wallView === 'down') cut = true;
      else if (!walking && this.store.wallView === 'cutaway' && !this.isTopView) {
        const middle: Point = [(wall.start[0] + wall.end[0]) / 2, (wall.start[1] + wall.end[1]) / 2];
        const [nx, nz] = wallRightNormal(wall);
        // A wall with a room on one side only is an outer wall: it is cut when the camera is
        // outside. Inner walls (rooms on both sides) and free walls use the level's centre.
        const reach = wall.thickness / 2 + 0.2;
        const roomOn = (side: number): boolean =>
          data.rooms.some((room) => insidePolygon([middle[0] + nx * reach * side, middle[1] + nz * reach * side], room.points));
        const right = roomOn(1);
        const left = roomOn(-1);
        const toEyeRight = (eye[0] - middle[0]) * nx + (eye[1] - middle[1]) * nz;
        if (right !== left) {
          cut = right ? toEyeRight < 0 : toEyeRight > 0;
        } else {
          const outward = (middle[0] - center[0]) * nx + (middle[1] - center[1]) * nz >= 0 ? 1 : -1;
          const towardsEye = (middle[0] - center[0]) * (eye[0] - center[0]) + (middle[1] - center[1]) * (eye[1] - center[1]);
          cut = toEyeRight * outward > 0 && towardsEye > 0;
        }
      } else if (this.isTopView && this.store.wallView !== 'up') {
        cut = true;
      }
      group.scale.y = cut ? Math.min(0.22 / height, 1) : 1;
    });
  }

  // --- Frame ------------------------------------------------------------------------------------

  private resize(): void {
    const width = Math.max(this.element.clientWidth, 1);
    const height = Math.max(this.element.clientHeight, 1);
    this.renderer.setSize(width, height);
    this.perspective.aspect = width / height;
    this.perspective.updateProjectionMatrix();
    const half = 10;
    this.top.left = (-half * width) / height;
    this.top.right = (half * width) / height;
    this.top.top = half;
    this.top.bottom = -half;
    this.top.updateProjectionMatrix();
  }

  private frame(time: number): void {
    this.timer.update(time);
    const dt = Math.min(this.timer.getDelta(), 0.1);
    if (this.stale) this.rebuild();
    if (this.walkState !== null) this.walk(dt);
    else this.orbit.update();
    // The sun follows the view so shadows stay sharp around what you look at.
    const focus = this.walkState !== null ? this.camera.position : this.orbit.target;
    this.sun.target.position.set(focus.x, 0, focus.z);
    const angle = ((this.hourValue - 6) / 12) * Math.PI;
    this.sun.position.set(focus.x - Math.cos(angle) * 30, Math.max(Math.sin(angle), 0.05) * 40, focus.z + 18);
    this.applyVisibility();
    this.renderer.render(this.scene, this.camera);
  }

  private walk(dt: number): void {
    const state = this.walkState;
    if (state === null) return;
    const speed = (state.keys.has('ShiftLeft') || state.keys.has('ShiftRight') ? 4 : 1.8) * dt;
    const forward = new Vector3(-Math.sin(state.yaw), 0, -Math.cos(state.yaw));
    const right = new Vector3(Math.cos(state.yaw), 0, -Math.sin(state.yaw));
    const move = new Vector3();
    if (state.keys.has('KeyW') || state.keys.has('ArrowUp')) move.add(forward);
    if (state.keys.has('KeyS') || state.keys.has('ArrowDown')) move.sub(forward);
    if (state.keys.has('KeyD') || state.keys.has('ArrowRight')) move.add(right);
    if (state.keys.has('KeyA') || state.keys.has('ArrowLeft')) move.sub(right);
    if (move.lengthSq() > 0) this.perspective.position.addScaledVector(move.normalize(), speed);
    this.perspective.position.y = this.planeY() + 1.65;
    this.perspective.rotation.set(state.pitch, state.yaw, 0, 'YXZ');
  }

  // --- Picking ------------------------------------------------------------------------------------

  private setPointer(event: PointerEvent | MouseEvent): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
  }

  /** The point under the cursor on the current level's floor plane. */
  private planPoint(): Point | null {
    const hit = this.raycaster.ray.intersectPlane(new Plane(new Vector3(0, 1, 0), -this.planeY()), new Vector3());
    return hit === null ? null : [hit.x, hit.z];
  }

  /** The visible part of the building under the cursor, with the hit. */
  private pick(): { part: BuildingPart; point: Vector3; normal: Vector3; object: Object3D } | null {
    if (this.model === null) return null;
    for (const hit of this.raycaster.intersectObject(this.model.root, true)) {
      if (!shown(hit.object)) continue;
      const part = buildingPartOf(hit.object);
      if (part === null) continue;
      const normal = hit.face?.normal.clone().transformDirection(hit.object.matrixWorld) ?? new Vector3(0, 1, 0);
      return { part, point: hit.point, normal, object: hit.object };
    }
    return null;
  }

  private pickHandle(): Handle | null {
    for (const hit of this.raycaster.intersectObjects(this.handles.children, false)) {
      const handle: unknown = hit.object.userData['handle'];
      if (typeof handle === 'object' && handle !== null && 'move' in handle) return handle as Handle;
    }
    return null;
  }

  /** The cursor point, snapped to wall ends then to the grid (Alt: no snapping). */
  private snapped(point: Point): Point {
    if (this.alt) return [round(point[0]), round(point[1])];
    const end = nearestEnd(this.store.currentLevel.walls, point, Math.max(this.store.building.gridSize, 0.2));
    return end ?? snapToGrid(point, this.store.building.gridSize);
  }

  // --- Pointer ------------------------------------------------------------------------------------

  private updateMouseButtons(): void {
    // Left: the tool (or orbit with the select tool on empty space). Right: orbit. Middle: pan.
    this.orbit.mouseButtons = { LEFT: this.store.tool === 'select' ? MOUSE.ROTATE : null, MIDDLE: MOUSE.PAN, RIGHT: MOUSE.ROTATE };
  }

  private onPointerDown(event: PointerEvent): void {
    this.shift = event.shiftKey;
    this.alt = event.altKey;
    if (event.button !== 0) return;
    this.setPointer(event);
    if (this.walkState !== null) {
      this.drag = { kind: 'look', x: event.clientX, y: event.clientY };
      this.renderer.domElement.setPointerCapture(event.pointerId);
      return;
    }
    const point = this.planPoint();
    const { tool } = this.store;
    const take = (): void => {
      this.orbit.enabled = false;
      this.renderer.domElement.setPointerCapture(event.pointerId);
    };

    if (tool === 'select') {
      const handle = this.pickHandle();
      if (handle !== null) {
        this.drag = { kind: 'handle', handle };
        take();
        return;
      }
      const hit = this.pick();
      const selection = hit === null ? null : toSelection(hit.part);
      if (selection === null) {
        if (hit === null && this.store.selection !== null && this.store.selection.kind !== 'material' && this.store.selection.kind !== 'item') this.pendingDeselect = true;
        return;
      }
      if (!sameSelection(selection, this.store.selection)) this.store.select(selection);
      if (point === null) return;
      if (selection.kind === 'furniture') {
        const item = this.store.building.floors[selection.level]?.furniture[selection.index];
        if (item === undefined) return;
        this.drag = { kind: 'furniture', level: selection.level, index: selection.index, offset: [item.position[0] - point[0], item.position[2] - point[1]] };
        take();
      } else if (selection.kind === 'opening') {
        const wall = this.store.building.floors[selection.level]?.walls[selection.wall];
        const hole = wall?.openings[selection.index];
        if (wall === undefined || hole === undefined) return;
        this.drag = { kind: 'opening', level: selection.level, wall: selection.wall, index: selection.index, grab: hole.offset - projectOnWall(wall, point).along };
        take();
      }
      return;
    }

    take();
    if (point === null) return;
    switch (tool) {
      case 'wall':
        this.wallClick(this.snapped(point));
        break;
      case 'room':
      case 'roof': {
        const start = this.snapped(point);
        this.drag = { kind: 'rect', start, end: start, floorOnly: event.shiftKey };
        break;
      }
      case 'door':
      case 'window':
        this.placeOpening(tool, point);
        break;
      case 'paint':
        this.paintAt(event.shiftKey, event.altKey);
        break;
      case 'furniture':
        this.placeFurniture(point);
        break;
      case 'stairs':
        this.placeStairs(this.snapped(point));
        break;
      case 'erase': {
        const hit = this.pick();
        const selection = hit === null ? null : toSelection(hit.part);
        if (selection !== null && selection.kind !== 'material' && selection.kind !== 'item') {
          this.store.remove(selection);
          this.afterWallChange(selection.level);
          this.onMessage(`Removed the ${selection.kind}.`);
        }
        break;
      }
    }
  }

  private pendingDeselect = false;

  private onPointerMove(event: PointerEvent): void {
    this.shift = event.shiftKey;
    this.alt = event.altKey;
    this.setPointer(event);
    const drag = this.drag;
    if (drag?.kind === 'look' && this.walkState !== null) {
      this.walkState.yaw -= (event.clientX - drag.x) * 0.004;
      this.walkState.pitch = MathUtils.clamp(this.walkState.pitch - (event.clientY - drag.y) * 0.004, -1.4, 1.4);
      drag.x = event.clientX;
      drag.y = event.clientY;
      return;
    }
    if (event.buttons !== 0 && drag === null) this.pendingDeselect = false;
    const point = this.planPoint();
    this.hoverPoint = point;
    const tool = this.store.tool;
    this.hoverPart = tool === 'select' || tool === 'paint' || tool === 'erase' ? (this.pick()?.part ?? null) : null;
    if (point !== null) this.onCursor(`x ${point[0].toFixed(2)}  z ${point[1].toFixed(2)} m`);

    if (drag !== null && point !== null) {
      if (drag.kind === 'rect') drag.end = this.snapped(point);
      else if (drag.kind === 'handle') drag.handle.move(this.snapped(point));
      else if (drag.kind === 'furniture') this.moveFurniture(drag, point);
      else if (drag.kind === 'opening') this.moveOpening(drag, point);
    }
    this.refreshOverlay();
  }

  private onPointerUp(event: PointerEvent): void {
    if (event.button !== 0) return;
    const drag = this.drag;
    this.drag = null;
    this.orbit.enabled = this.walkState === null;
    if (this.renderer.domElement.hasPointerCapture(event.pointerId)) this.renderer.domElement.releasePointerCapture(event.pointerId);
    this.store.endMerge();
    if (this.pendingDeselect) {
      this.pendingDeselect = false;
      this.store.select(null);
    }
    if (drag?.kind === 'rect') {
      if (this.store.tool === 'room') this.finishRoom(drag);
      else this.finishRoof(drag);
    }
    if (drag?.kind === 'handle') this.afterWallChange(this.store.level);
    this.refreshOverlay();
  }

  private onKey(event: KeyboardEvent, down: boolean): void {
    const target = event.target;
    if (target instanceof HTMLInputElement || target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement) return;
    this.shift = event.shiftKey;
    this.alt = event.altKey;
    const walk = this.walkState;
    if (walk !== null) {
      if (down && event.code === 'Escape') {
        this.toggleWalk();
        return;
      }
      if (down) walk.keys.add(event.code);
      else walk.keys.delete(event.code);
      event.preventDefault();
      return;
    }
    if (!down) return;
    if (event.code === 'Escape' && this.chain !== null) {
      this.endChain();
      event.stopImmediatePropagation();
    }
    if (event.code === 'Comma' || event.code === 'Period') this.rotate(event.code === 'Period' ? 1 : -1);
  }

  /** `,` and `.`: turn the furniture or stairs being placed, or the selected furniture. */
  rotate(direction: number): void {
    const { store } = this;
    const step = this.shift ? 15 : 45;
    if (store.tool === 'furniture') {
      store.itemRotation = (store.itemRotation + direction * step + 360) % 360;
      store.touch();
    } else if (store.tool === 'stairs') {
      store.stairsRotation = (store.stairsRotation + direction * 90 + 360) % 360;
      store.touch();
    } else if (store.selection?.kind === 'furniture') {
      const { level, index } = store.selection;
      store.commit(() => {
        const item = store.building.floors[level]?.furniture[index];
        if (item !== undefined) item.rotation = (((item.rotation + direction * step) % 360) + 360) % 360;
      }, 'rotate');
    }
  }

  // --- Tools ------------------------------------------------------------------------------------

  private wallClick(point: Point): void {
    const chain = this.chain;
    if (chain === null) {
      this.chain = { first: point, last: point };
      this.onMessage('Click to add walls, double-click or Esc to stop. Shift: 45° steps. Alt: no snapping.');
      return;
    }
    const end = this.shift ? constrainAngle(chain.last, point, this.store.building.gridSize) : point;
    if (distance(end, chain.last) < 0.05) {
      this.endChain();
      return;
    }
    const level = this.store.currentLevel;
    const { building } = this.store;
    if (!wallExists(level.walls, chain.last, end)) {
      this.store.commit(() => {
        level.walls.push({ id: newWallId(building.floors), start: chain.last, end, thickness: 0.2, openings: [] });
        syncRooms(level, () => newWallId(building.floors, 'r'));
      });
    }
    if (distance(end, chain.first) < 0.05 && distance(chain.first, chain.last) > 0.05) {
      this.endChain();
      this.onMessage('Closed: the area became a room.');
      return;
    }
    chain.last = end;
  }

  private endChain(): void {
    if (this.chain === null) return;
    this.chain = null;
    this.refreshOverlay();
  }

  /** After walls change, rooms follow them. */
  private afterWallChange(levelIndex: number): void {
    const level = this.store.building.floors[levelIndex];
    if (level === undefined) return;
    const copy = structuredClone(level);
    if (syncRooms(copy, () => newWallId(this.store.building.floors, 'r'))) {
      this.store.commit(() => {
        level.rooms = copy.rooms;
      }, 'walls');
    }
  }

  private finishRoom(drag: Extract<Drag, { kind: 'rect' }>): void {
    const [x0, x1] = [Math.min(drag.start[0], drag.end[0]), Math.max(drag.start[0], drag.end[0])];
    const [z0, z1] = [Math.min(drag.start[1], drag.end[1]), Math.max(drag.start[1], drag.end[1])];
    const { building } = this.store;
    const level = this.store.currentLevel;
    if (x1 - x0 < 0.3 || z1 - z0 < 0.3) {
      // A click: make a room of the enclosed area there.
      const area = this.hoverPoint === null ? null : areaAt(level.walls, this.hoverPoint);
      if (area === null) this.onMessage('Drag a rectangle to build a room (Shift: only a floor, no walls), or click inside closed walls.', true);
      else this.afterWallChange(this.store.level);
      return;
    }
    const corners: Point[] = [
      [x0, z0],
      [x1, z0],
      [x1, z1],
      [x0, z1],
    ];
    this.store.commit(() => {
      if (drag.floorOnly) {
        level.rooms.push({ id: newWallId(building.floors, 'r'), name: '', points: corners, ...(level.floorMaterial === undefined ? {} : { floor: level.floorMaterial }) });
        return;
      }
      corners.forEach((corner, index) => {
        const next = corners[(index + 1) % 4] ?? corner;
        if (!wallExists(level.walls, corner, next)) level.walls.push({ id: newWallId(building.floors), start: corner, end: next, thickness: 0.2, openings: [] });
      });
      syncRooms(level, () => newWallId(building.floors, 'r'));
    });
    this.onMessage(`${drag.floorOnly ? 'Floor' : 'Room'} of ${round((x1 - x0) * (z1 - z0))} m².`);
  }

  private finishRoof(drag: Extract<Drag, { kind: 'rect' }>): void {
    let [x0, x1] = [Math.min(drag.start[0], drag.end[0]), Math.max(drag.start[0], drag.end[0])];
    let [z0, z1] = [Math.min(drag.start[1], drag.end[1]), Math.max(drag.start[1], drag.end[1])];
    const level = this.store.currentLevel;
    if (x1 - x0 < 0.5 || z1 - z0 < 0.5) {
      const bounds = levelBounds(level);
      if (bounds === null) {
        this.onMessage('Drag a rectangle to cover with a roof, or click to cover the whole level.', true);
        return;
      }
      const half = Math.max(...level.walls.map((wall) => wall.thickness), 0.2) / 2;
      [x0, z0, x1, z1] = [bounds[0] - half, bounds[1] - half, bounds[2] + half, bounds[3] + half];
    }
    const other = this.store.building.floors.flatMap((item) => item.roofs).at(-1);
    const roof: Roof = {
      type: other?.type ?? 'gable',
      min: [round(x0), round(z0)],
      max: [round(x1), round(z1)],
      pitch: other?.pitch ?? 30,
      overhang: other?.overhang ?? 0.4,
      ridge: x1 - x0 >= z1 - z0 ? 'x' : 'z',
      ...(other?.material === undefined ? {} : { material: other.material }),
      ...(other?.gable === undefined ? {} : { gable: other.gable }),
    };
    this.store.commit(() => level.roofs.push(roof));
    this.store.showRoofs = true;
    this.store.select({ kind: 'roof', level: this.store.level, index: level.roofs.length - 1 });
    this.onMessage('Roof added: set its shape, slope and material in Details.');
  }

  /** A new door or window centered under the cursor on the nearest wall. */
  private openingAt(type: 'door' | 'window', point: Point): { wall: number; opening: Opening; fits: boolean } | null {
    const level = this.store.currentLevel;
    const index = nearestWall(level.walls, point, 0.8);
    const wall = level.walls[index];
    if (wall === undefined) return null;
    const height = wall.height ?? level.height;
    const width = type === 'door' ? 0.9 : 1.2;
    const tall = type === 'door' ? Math.min(2.1, height - 0.1) : Math.min(1.2, height - 1.2);
    const sill = type === 'door' ? 0 : Math.min(0.9, height - tall - 0.2);
    const grid = this.alt ? 0.01 : Math.min(this.store.building.gridSize, 0.25) / 2;
    const offset = round(Math.round(projectOnWall(wall, point).along / grid) * grid);
    const opening: Opening = { type, offset, width, height: tall, sill, openable: true, flip: false, hingeAtEnd: false, panes: type === 'door' ? [1, 1] : [2, 1] };
    return { wall: index, opening, fits: openingFits(wall, offset, width) && tall > 0.3 };
  }

  private placeOpening(type: 'door' | 'window', point: Point): void {
    const found = this.openingAt(type, point);
    if (found === null) {
      this.onMessage(`Point at a wall to add a ${type}.`, true);
      return;
    }
    if (!found.fits) {
      this.onMessage(`The ${type} does not fit there (wall end or another opening).`, true);
      return;
    }
    const levelIndex = this.store.level;
    const wall = this.store.currentLevel.walls[found.wall];
    if (wall === undefined) return;
    this.store.commit(() => wall.openings.push(found.opening));
    this.store.select({ kind: 'opening', level: levelIndex, wall: found.wall, index: wall.openings.length - 1 });
  }

  private moveOpening(drag: Extract<Drag, { kind: 'opening' }>, point: Point): void {
    const wall = this.store.building.floors[drag.level]?.walls[drag.wall];
    const hole = wall?.openings[drag.index];
    if (wall === undefined || hole === undefined) return;
    const grid = this.alt ? 0.01 : Math.min(this.store.building.gridSize, 0.25) / 2;
    const offset = round(Math.round((projectOnWall(wall, point).along + drag.grab) / grid) * grid);
    if (offset === hole.offset || !openingFits(wall, offset, hole.width, drag.index)) return;
    this.store.commit(() => (hole.offset = offset), 'move-opening');
  }

  /** Where the furniture tool would put the active item (wall items stick to walls). */
  private furnitureAt(point: Point, data: Furniture, rotation: number): { position: [number, number, number]; rotation: number } {
    const level = this.store.currentLevel;
    const [px, pz] = this.alt ? point : snapToGrid(point, Math.min(this.store.building.gridSize, 0.25) / 2);
    if (data.placement === 'wall') {
      const index = nearestWall(level.walls, point, 1.2);
      const wall = level.walls[index];
      if (wall !== undefined) {
        const { along, across } = projectOnWall(wall, point);
        const side = across >= 0 ? 1 : -1;
        const [nx, nz] = wallRightNormal(wall).map((value) => value * side) as [number, number];
        const reach = wall.thickness / 2 + data.footprint[1] / 2 + 0.005;
        const length = wallLength(wall);
        const t = Math.min(Math.max(along, data.footprint[0] / 2), length - data.footprint[0] / 2);
        const x = wall.start[0] + ((wall.end[0] - wall.start[0]) / length) * t + nx * reach;
        const z = wall.start[1] + ((wall.end[1] - wall.start[1]) / length) * t + nz * reach;
        return { position: [round(x), 1.3, round(z)], rotation: round(MathUtils.radToDeg(Math.atan2(nx, nz))) };
      }
    }
    let y = 0;
    if (data.placement === 'ceiling') y = level.height - data.height - 0.01;
    if (data.placement === 'surface') {
      const hit = this.pick();
      if (hit !== null && hit.part.kind === 'furniture' && hit.normal.y > 0.7) y = round(hit.point.y - this.planeY());
      else y = 0.75;
    }
    return { position: [round(px), y, round(pz)], rotation };
  }

  private placeFurniture(point: Point): void {
    const name = this.store.item;
    const data = name === null ? undefined : this.store.catalog.get(name);
    if (name === null || data === undefined) {
      this.onMessage('Pick an item in the Catalog first.', true);
      return;
    }
    const placed = this.furnitureAt(point, data, this.store.itemRotation);
    const level = this.store.currentLevel;
    this.store.commit(() => level.furniture.push({ item: name, position: placed.position, rotation: placed.rotation }));
    if (!this.shift) {
      this.store.setTool('select');
      this.store.select({ kind: 'furniture', level: this.store.level, index: level.furniture.length - 1 });
    }
    this.onMessage(`Placed ${data.name}.${this.shift ? ' Keep placing (Shift).' : ' Hold Shift to place several.'}`);
  }

  private moveFurniture(drag: Extract<Drag, { kind: 'furniture' }>, point: Point): void {
    const item = this.store.building.floors[drag.level]?.furniture[drag.index];
    if (item === undefined) return;
    const data = this.store.catalog.get(item.item);
    const target: Point = [point[0] + drag.offset[0], point[1] + drag.offset[1]];
    const placed = data === undefined ? { position: [target[0], item.position[1], target[1]] as [number, number, number], rotation: item.rotation } : this.furnitureAt(target, data, item.rotation);
    if (data !== undefined && data.placement === 'wall' && placed.position[1] === 1.3) placed.position[1] = item.position[1];
    if (data?.placement === 'floor') placed.position[1] = item.position[1];
    if (JSON.stringify(placed.position) === JSON.stringify(item.position) && placed.rotation === item.rotation) return;
    this.store.commit(() => {
      item.position = placed.position;
      item.rotation = placed.rotation;
    }, 'move-furniture');
  }

  private placeStairs(point: Point): void {
    const level = this.store.currentLevel;
    const rise = levelRise(this.store.building, this.store.level);
    const steps = Math.max(2, Math.round(rise / 0.18));
    const length = round(steps * 0.27);
    this.store.commit(() => level.stairs.push({ start: point, direction: this.store.stairsRotation, width: 1, length }));
    this.store.select({ kind: 'stairs', level: this.store.level, index: level.stairs.length - 1 });
    if (this.store.building.floors[this.store.level + 1] === undefined) this.onMessage('Stairs lead to the level above: add one with Level ▸ Add Level Above.');
    else this.onMessage('Stairs added; the floor above gets an opening over them.');
  }

  /** The paint tool: applies the active material to what is under the cursor. */
  private paintAt(wholeRoom: boolean, pickMaterial: boolean): void {
    const hit = this.pick();
    if (hit === null) return;
    const { part } = hit;
    const level = this.store.building.floors[part.level];
    if (level === undefined) return;
    const wallSide = (): { wall: number; side: 'left' | 'right' } | null => {
      if (part.kind !== 'wall') return null;
      const wall = level.walls[part.index];
      if (wall === undefined) return null;
      const [nx, nz] = wallRightNormal(wall);
      const dot = hit.normal.x * nx + hit.normal.z * nz;
      if (Math.abs(dot) < 0.5) return null;
      return { wall: part.index, side: dot > 0 ? 'right' : 'left' };
    };

    if (pickMaterial) {
      const side = wallSide();
      const wall = side === null ? undefined : level.walls[side.wall];
      const id =
        side !== null && wall !== undefined ? wall[side.side]
        : part.kind === 'room' ? (level.rooms[part.index]?.floor ?? level.floorMaterial)
        : part.kind === 'ceiling' ? (level.rooms[part.index]?.ceiling ?? level.ceilingMaterial)
        : part.kind === 'roof' ? level.roofs[part.index]?.material
        : part.kind === 'stairs' ? level.stairs[part.index]?.material
        : undefined;
      if (id === undefined) this.onMessage('That surface uses a built-in material.');
      else {
        this.store.paint = id;
        this.store.touch();
        this.onMessage(`Picked "${id}".`);
      }
      return;
    }

    const paint = this.store.paint;
    if (paint === null || !Object.hasOwn(this.store.building.materials, paint)) {
      this.onMessage('Pick a material in the Materials tab first (Alt+click a surface to pick its material).', true);
      return;
    }
    this.store.commit(() => {
      switch (part.kind) {
        case 'wall': {
          const side = wallSide();
          const wall = side === null ? undefined : level.walls[side.wall];
          if (side === null || wall === undefined) return;
          if (!wholeRoom) {
            wall[side.side] = paint;
            return;
          }
          // Every wall face around the same room.
          const [nx, nz] = wallRightNormal(wall);
          const sign = side.side === 'right' ? 1 : -1;
          const probe: Point = [hit.point.x + nx * sign * 0.3, hit.point.z + nz * sign * 0.3];
          const area = areaAt(level.walls, probe);
          if (area === null) {
            wall[side.side] = paint;
            return;
          }
          for (const other of level.walls) {
            const [ox, oz] = wallRightNormal(other);
            const middle: Point = [(other.start[0] + other.end[0]) / 2, (other.start[1] + other.end[1]) / 2];
            const reach = other.thickness / 2 + 0.05;
            if (insidePolygon([middle[0] + ox * reach, middle[1] + oz * reach], area)) other.right = paint;
            if (insidePolygon([middle[0] - ox * reach, middle[1] - oz * reach], area)) other.left = paint;
          }
          return;
        }
        case 'room': {
          const room = level.rooms[part.index];
          if (room === undefined) return;
          if (wholeRoom) for (const other of level.rooms) other.floor = paint;
          else room.floor = paint;
          return;
        }
        case 'ceiling': {
          const room = level.rooms[part.index];
          if (room !== undefined) room.ceiling = paint;
          return;
        }
        case 'roof': {
          const roof = level.roofs[part.index];
          if (roof === undefined) return;
          if (wholeRoom) roof.gable = paint;
          else roof.material = paint;
          return;
        }
        case 'stairs': {
          const stairs = level.stairs[part.index];
          if (stairs !== undefined) stairs.material = paint;
          return;
        }
        case 'opening': {
          const hole = level.walls[part.wall]?.openings[part.index];
          if (hole !== undefined) hole.frame = paint;
          return;
        }
        case 'furniture':
          return;
      }
    });
  }

  // --- Overlays -----------------------------------------------------------------------------------

  /** Redraws the cursor, previews, highlight, handles and the floating measurement. */
  private refreshOverlay(): void {
    this.overlay.visible = this.walkState === null;
    clear(this.highlight);
    clear(this.handles);
    this.label.hidden = true;
    this.cursor.visible = false;
    if (this.ghost !== null) this.ghost.visible = false;
    this.drawGrid();
    if (this.walkState !== null) return;

    const y = this.planeY();
    const { tool } = this.store;
    const point = this.hoverPoint;
    const level = this.store.currentLevel;

    const selection = this.store.selection;
    if (selection !== null && selection.kind !== 'material' && selection.kind !== 'item') this.outline(selection, HIGHLIGHT);
    if (this.hoverPart !== null && (tool === 'select' || tool === 'paint' || tool === 'erase')) {
      const hovered = toSelection(this.hoverPart);
      if (hovered !== null && hovered.kind !== 'material' && hovered.kind !== 'item' && !sameSelection(hovered, selection)) this.outline(hovered, tool === 'erase' ? ERASE : HOVER);
    }
    if (tool === 'select') this.drawHandles();

    if (point === null) return;
    const snapped = this.snapped(point);
    const drag = this.drag;
    switch (tool) {
      case 'wall': {
        this.showCursor(snapped, y);
        const chain = this.chain;
        if (chain !== null) {
          const end = this.shift ? constrainAngle(chain.last, snapped, this.store.building.gridSize) : snapped;
          this.showCursor(end, y);
          this.previewWall(chain.last, end, y, level.height);
          this.showLabel(`${distance(chain.last, end).toFixed(2)} m`, new Vector3((chain.last[0] + end[0]) / 2, y + level.height + 0.2, (chain.last[1] + end[1]) / 2));
        }
        break;
      }
      case 'room':
      case 'roof':
        this.showCursor(snapped, y);
        if (drag?.kind === 'rect') {
          const [x0, x1] = [Math.min(drag.start[0], drag.end[0]), Math.max(drag.start[0], drag.end[0])];
          const [z0, z1] = [Math.min(drag.start[1], drag.end[1]), Math.max(drag.start[1], drag.end[1])];
          const corners: Point[] = [
            [x0, z0],
            [x1, z0],
            [x1, z1],
            [x0, z1],
          ];
          const top = tool === 'roof' ? y + level.height : y;
          if (tool === 'room' && !drag.floorOnly) corners.forEach((corner, index) => this.previewWall(corner, corners[(index + 1) % 4] ?? corner, y, level.height));
          const area = new Mesh(new PlaneGeometry(Math.max(x1 - x0, 0.01), Math.max(z1 - z0, 0.01)), PREVIEW);
          area.rotation.x = -Math.PI / 2;
          area.position.set((x0 + x1) / 2, top + 0.02, (z0 + z1) / 2);
          this.highlight.add(area);
          this.showLabel(`${(x1 - x0).toFixed(2)} × ${(z1 - z0).toFixed(2)} m · ${polygonArea(corners).toFixed(1)} m²`, new Vector3((x0 + x1) / 2, top + 0.4, (z0 + z1) / 2));
        }
        break;
      case 'door':
      case 'window': {
        const found = this.openingAt(tool, point);
        const wall = found === null ? undefined : level.walls[found.wall];
        if (found === null || wall === undefined) break;
        const box = new Mesh(new BoxGeometry(found.opening.width, found.opening.height, wall.thickness + 0.06), found.fits ? PREVIEW : PREVIEW_BAD);
        const [dx, dz] = [(wall.end[0] - wall.start[0]) / wallLength(wall), (wall.end[1] - wall.start[1]) / wallLength(wall)];
        box.position.set(wall.start[0] + dx * found.opening.offset, y + found.opening.sill + found.opening.height / 2, wall.start[1] + dz * found.opening.offset);
        box.rotation.y = Math.atan2(-dz, dx);
        this.highlight.add(box);
        this.showLabel(`${tool} ${found.opening.width} × ${found.opening.height} m`, box.position.clone().setY(box.position.y + found.opening.height / 2 + 0.3));
        break;
      }
      case 'furniture':
        this.previewFurniture(point);
        break;
      case 'stairs': {
        const footprint = stairsFootprint({ start: snapped, direction: this.store.stairsRotation, width: 1, length: 3.4 });
        this.highlight.add(outlineLoop(footprint, y + 0.03, HIGHLIGHT));
        const [a, b] = [footprint[0], footprint[1]];
        const [c, d] = [footprint[2], footprint[3]];
        if (a !== undefined && b !== undefined && c !== undefined && d !== undefined) {
          // An arrow up the stairs.
          const base: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
          const tip: Point = [(c[0] + d[0]) / 2, (c[1] + d[1]) / 2];
          this.highlight.add(outlineLoop([base, tip], y + 0.03, HIGHLIGHT, false));
        }
        this.showCursor(snapped, y);
        break;
      }
      case 'paint':
      case 'erase':
      case 'select':
        break;
    }
  }

  private showCursor(point: Point, y: number): void {
    this.cursor.visible = true;
    this.cursor.position.set(point[0], y + 0.02, point[1]);
  }

  private showLabel(text: string, at: Vector3): void {
    const projected = at.clone().project(this.camera);
    if (projected.z > 1) return;
    this.label.hidden = false;
    this.label.textContent = text;
    this.label.style.left = `${((projected.x + 1) / 2) * this.element.clientWidth}px`;
    this.label.style.top = `${((1 - projected.y) / 2) * this.element.clientHeight}px`;
  }

  private previewWall(a: Point, b: Point, y: number, height: number): void {
    const length = distance(a, b);
    if (length < 0.01) return;
    const mesh = new Mesh(new BoxGeometry(length, height, 0.2), PREVIEW);
    mesh.position.set((a[0] + b[0]) / 2, y + height / 2, (a[1] + b[1]) / 2);
    mesh.rotation.y = Math.atan2(-(b[1] - a[1]), b[0] - a[0]);
    this.highlight.add(mesh);
  }

  private previewFurniture(point: Point): void {
    const name = this.store.item;
    const data = name === null ? undefined : this.store.catalog.get(name);
    if (name === null || data === undefined) return;
    const placed = this.furnitureAt(point, data, this.store.itemRotation);
    const ghost = this.ghostOf(name, data);
    ghost.visible = true;
    ghost.position.set(placed.position[0], this.planeY() + placed.position[1], placed.position[2]);
    ghost.rotation.y = MathUtils.degToRad(placed.rotation);
    this.ghost = ghost;
    this.showLabel(`${data.name} · ${placed.rotation}°  ( , . to turn)`, ghost.position.clone().setY(ghost.position.y + data.height + 0.3));
  }

  /** A see-through copy of a catalog item, with its footprint. */
  private ghostOf(name: string, data: Furniture): Group {
    const key = `${name}|${JSON.stringify(data)}`;
    let ghost = this.ghosts.get(key);
    if (ghost !== undefined) return ghost;
    ghost = new Group();
    const [width, depth] = data.footprint;
    const box = new LineSegments(new EdgesGeometry(new BoxGeometry(width, data.height, depth)), HOVER);
    box.position.y = data.height / 2;
    const front = new Mesh(new BoxGeometry(width * 0.6, 0.02, 0.06), PREVIEW);
    front.position.set(0, 0.01, depth / 2 + 0.05);
    ghost.add(box, front);
    const holder = ghost;
    void this.assets.model(`${FOLDER}${data.model}`).then(
      ({ scene }) => {
        scene.traverse((child) => {
          if (!(child instanceof Mesh)) return;
          const see = (material: Material): Material => {
            const copy = material.clone();
            copy.transparent = true;
            copy.opacity = 0.55;
            copy.depthWrite = false;
            return copy;
          };
          const current: Material | Material[] = child.material;
          child.material = Array.isArray(current) ? current.map(see) : see(current);
        });
        const inner = new Group();
        inner.position.fromArray(data.modelOffset);
        inner.rotation.set(...(data.modelRotation.map((value) => MathUtils.degToRad(value)) as [number, number, number]));
        inner.scale.setScalar(data.scale);
        inner.add(scene);
        holder.add(inner);
      },
      () => this.onMessage(`Could not load ${data.model}.`, true),
    );
    for (const old of this.ghosts.values()) this.overlay.remove(old);
    this.ghosts.clear();
    this.ghosts.set(key, ghost);
    this.overlay.add(ghost);
    return ghost;
  }

  /** Draws the outline of a part (box in its own space, polygon for rooms). */
  private outline(selection: PartSelection, material: LineBasicMaterial): void {
    const model = this.model;
    if (model === null) return;
    const levelModel = model.levels[selection.level];
    const level = this.store.building.floors[selection.level];
    if (levelModel === undefined || level === undefined || !levelModel.group.visible) return;
    if (selection.kind === 'room') {
      const room = level.rooms[selection.index];
      if (room !== undefined) this.highlight.add(outlineLoop(room.points, this.store.building.foundation + level.elevation + 0.04, material));
      return;
    }
    let object: Object3D | undefined;
    if (selection.kind === 'wall') object = levelModel.walls[selection.index];
    else if (selection.kind === 'furniture') object = levelModel.furniture[selection.index];
    else if (selection.kind === 'stairs') object = levelModel.stairs[selection.index];
    else if (selection.kind === 'roof') object = levelModel.roofs[selection.index];
    else {
      levelModel.walls[selection.wall]?.traverse((child) => {
        const part = child.userData['part'] as BuildingPart | undefined;
        if (object === undefined && part?.kind === 'opening' && part.index === selection.index && child.children.length > 0) object = child;
      });
      if (object === undefined) {
        const wall = level.walls[selection.wall];
        const hole = wall?.openings[selection.index];
        const group = levelModel.walls[selection.wall];
        if (wall === undefined || hole === undefined || group === undefined) return;
        const box = new LineSegments(new EdgesGeometry(new BoxGeometry(hole.width, hole.height, wall.thickness + 0.04)), material);
        box.position.set(hole.offset, hole.sill + hole.height / 2, 0);
        group.updateMatrixWorld(true);
        box.applyMatrix4(group.matrixWorld);
        box.renderOrder = 10;
        this.highlight.add(box);
        return;
      }
    }
    if (object === undefined || !shown(object)) return;
    let bounds = localBox(object);
    if (bounds.isEmpty() && selection.kind === 'furniture') {
      const data = this.store.catalog.get(level.furniture[selection.index]?.item ?? '');
      const [w, d] = data?.footprint ?? [0.5, 0.5];
      bounds = new Box3(new Vector3(-w / 2, 0, -d / 2), new Vector3(w / 2, data?.height ?? 0.5, d / 2));
    }
    if (bounds.isEmpty()) return;
    const size = bounds.getSize(new Vector3());
    const box = new LineSegments(new EdgesGeometry(new BoxGeometry(size.x + 0.02, size.y + 0.02, size.z + 0.02)), material);
    box.position.copy(bounds.getCenter(new Vector3()));
    object.updateMatrixWorld(true);
    box.applyMatrix4(object.matrixWorld);
    box.renderOrder = 10;
    this.highlight.add(box);
  }

  /** Draggable points of the selection. */
  private drawHandles(): void {
    const selection = this.store.selection;
    if (selection === null || !('level' in selection)) return;
    const level = this.store.building.floors[selection.level];
    if (level === undefined) return;
    const y = this.store.building.foundation + level.elevation;
    const handles: Handle[] = [];
    const commit = (change: () => void): void => this.store.commit(change, 'handle');
    if (selection.kind === 'wall') {
      const wall = level.walls[selection.index];
      if (wall === undefined) return;
      for (const key of ['start', 'end'] as const) {
        const original: Point = [wall[key][0], wall[key][1]];
        handles.push({
          point: original,
          move: (point) => {
            const at: Point = [wall[key][0], wall[key][1]];
            if (distance(point, at) < 1e-4) return;
            // Ends of other walls at the same corner move along.
            commit(() => {
              for (const other of level.walls) {
                if (other !== wall && distance(other.start, at) < 0.02) other.start = point;
                if (other !== wall && distance(other.end, at) < 0.02) other.end = point;
              }
              wall[key] = point;
              const length = wallLength(wall);
              wall.openings = wall.openings.filter((hole) => hole.offset + hole.width / 2 <= length);
            });
          },
        });
      }
    } else if (selection.kind === 'roof') {
      const roof = level.roofs[selection.index];
      if (roof === undefined) return;
      const yRoof = y + level.height;
      handles.push(
        { point: [roof.min[0], roof.min[1]], move: (point) => point[0] < roof.max[0] - 0.5 && point[1] < roof.max[1] - 0.5 && commit(() => (roof.min = point)) },
        { point: [roof.max[0], roof.max[1]], move: (point) => point[0] > roof.min[0] + 0.5 && point[1] > roof.min[1] + 0.5 && commit(() => (roof.max = point)) },
      );
      for (const handle of handles) this.addHandle(handle, yRoof);
      return;
    } else if (selection.kind === 'stairs') {
      const stairs = level.stairs[selection.index];
      if (stairs === undefined) return;
      handles.push({ point: [stairs.start[0], stairs.start[1]], move: (point) => commit(() => (stairs.start = point)) });
    }
    for (const handle of handles) this.addHandle(handle, y);
  }

  private addHandle(handle: Handle, y: number): void {
    const mesh = new Mesh(new SphereGeometry(0.12, 16, 12), HANDLE);
    mesh.position.set(handle.point[0], y + 0.05, handle.point[1]);
    mesh.renderOrder = 11;
    mesh.userData['handle'] = handle;
    this.handles.add(mesh);
  }

  private drawGrid(): void {
    clear(this.grid);
    this.grid.visible = this.gridShown && this.walkState === null;
    if (!this.grid.visible) return;
    const y = this.planeY() + 0.006;
    const step = this.store.building.gridSize;
    const size = 30;
    const fine: number[] = [];
    const coarse: number[] = [];
    for (let v = -size; v <= size + 1e-6; v += step) {
      const list = Math.abs(v - Math.round(v)) < 1e-6 ? coarse : fine;
      list.push(-size, y, v, size, y, v, v, y, -size, v, y, size);
    }
    const lines = (positions: number[], color: number, opacity: number): LineSegments => {
      const geometry = new BufferGeometry();
      geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
      return new LineSegments(geometry, new LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false }));
    };
    this.grid.add(lines(fine, 0xffffff, 0.07), lines(coarse, 0xffffff, 0.2));
  }
}

function toSelection(part: BuildingPart): Selection | null {
  if (part.kind === 'ceiling') return { kind: 'room', level: part.level, index: part.index };
  return part;
}

/** Whether an object and all its parents are visible. */
function shown(object: Object3D): boolean {
  for (let node: Object3D | null = object; node !== null; node = node.parent) if (!node.visible) return false;
  return true;
}

function clear(group: Group): void {
  for (const child of [...group.children]) {
    group.remove(child);
    child.traverse((node) => {
      if (node instanceof Mesh || node instanceof LineSegments) node.geometry.dispose();
    });
  }
}

/** Bounds of an object's meshes in the object's own space. */
function localBox(object: Object3D): Box3 {
  object.updateMatrixWorld(true);
  const inverse = new Matrix4().copy(object.matrixWorld).invert();
  const result = new Box3();
  const box = new Box3();
  object.traverse((child) => {
    if (!(child instanceof Mesh) || !shown(child)) return;
    child.geometry.computeBoundingBox();
    const bounds = child.geometry.boundingBox;
    if (bounds === null) return;
    box.copy(bounds).applyMatrix4(new Matrix4().multiplyMatrices(inverse, child.matrixWorld));
    result.union(box);
  });
  return result;
}

/** A closed (or open) line through plan points at a height, drawn on top. */
function outlineLoop(points: readonly (readonly [number, number])[], y: number, material: LineBasicMaterial, closed = true): LineSegments {
  const positions: number[] = [];
  const count = closed ? points.length : points.length - 1;
  for (let i = 0; i < count; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    if (a === undefined || b === undefined) continue;
    positions.push(a[0], y, a[1], b[0], y, b[1]);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  const lines = new LineSegments(geometry, material);
  lines.renderOrder = 10;
  return lines;
}
