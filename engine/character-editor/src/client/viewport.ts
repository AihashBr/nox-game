import {
  AnimationClip,
  AnimationMixer,
  CapsuleGeometry,
  Clock,
  Color,
  DirectionalLight,
  GridHelper,
  Group,
  HemisphereLight,
  LoopOnce,
  LoopRepeat,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  PerspectiveCamera,
  Scene,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { round } from '@nox/editor-kit';
import type { CharacterStore } from './store';

export const FILES_URL = '/src/game/characters/';

export type Mode = 'translate' | 'rotate' | 'scale';

/** The 3D view: the T-pose model, the collision capsule, a gizmo for the model and animation preview. */
export class Viewport {
  readonly element: HTMLDivElement;
  /** Called when the model finished loading (or failed). */
  onModel: (loaded: boolean) => void = () => undefined;
  /** Called when the transform tool or snapping changes (keys or buttons), to update the buttons. */
  onToolsChange: () => void = () => undefined;

  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(50, 1, 0.05, 200);
  private readonly renderer = new WebGLRenderer({ antialias: true });
  private readonly orbit: OrbitControls;
  private readonly gizmo: TransformControls;
  private readonly proxy = new Object3D();
  private readonly modelRoot = new Group();
  private readonly capsule = new Group();
  private readonly gltf = new GLTFLoader();
  private readonly fbx = new FBXLoader();
  private readonly clock = new Clock();
  private readonly clips = new Map<string, Promise<AnimationClip[]>>();
  private mixer: AnimationMixer | null = null;
  private loadedModel = '';
  private loadToken = 0;
  private dragging = false;
  private snapping = true;

  constructor(private readonly store: CharacterStore) {
    this.element = document.createElement('div');
    this.element.className = 'viewport';
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.element.append(this.renderer.domElement);

    this.scene.background = new Color(0x262626);
    const sun = new DirectionalLight(0xffffff, 1.5);
    sun.position.set(3, 8, 5);
    this.scene.add(new HemisphereLight(0xffffff, 0x444444, 1.2), sun, new GridHelper(10, 20, 0x555555, 0x333333), this.modelRoot, this.capsule, this.proxy);

    this.camera.position.set(2.5, 1.8, 3.5);
    this.orbit = new OrbitControls(this.camera, this.renderer.domElement);
    this.orbit.target.set(0, 0.9, 0);
    this.orbit.enableDamping = true;

    this.gizmo = new TransformControls(this.camera, this.renderer.domElement);
    this.gizmo.size = 0.7;
    this.gizmo.addEventListener('dragging-changed', (event) => {
      this.dragging = event.value === true;
      this.orbit.enabled = !this.dragging;
    });
    this.gizmo.addEventListener('objectChange', () => this.onGizmoMoved());
    this.scene.add(this.gizmo.getHelper());
    window.addEventListener('keydown', (event) => this.onKey(event));

    new ResizeObserver(() => this.resize()).observe(this.element);
    this.renderer.setAnimationLoop(() => {
      this.mixer?.update(this.clock.getDelta());
      this.orbit.update();
      this.renderer.render(this.scene, this.camera);
    });

    store.subscribe((source) => {
      this.syncModel();
      this.rebuildCapsule();
      if (source !== 'viewport') this.syncGizmo();
    });
    this.syncModel();
    this.rebuildCapsule();
    this.syncGizmo();
  }

  private resize(): void {
    const width = Math.max(1, this.element.clientWidth);
    const height = Math.max(1, this.element.clientHeight);
    this.renderer.setSize(width, height);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  // --- Model ------------------------------------------------------------------

  private syncModel(): void {
    const { model, scale, modelOffset, modelRotation } = this.store.character;
    this.modelRoot.scale.setScalar(scale);
    this.modelRoot.position.fromArray(modelOffset);
    this.modelRoot.rotation.set(MathUtils.degToRad(modelRotation[0]), MathUtils.degToRad(modelRotation[1]), MathUtils.degToRad(modelRotation[2]));
    if (model === this.loadedModel) return;
    this.loadedModel = model;
    const token = ++this.loadToken;
    this.stopAnimation();
    this.load(model).then(
      ({ scene }) => {
        if (token !== this.loadToken) return;
        this.modelRoot.clear();
        this.modelRoot.add(scene);
        this.onModel(true);
      },
      () => {
        if (token !== this.loadToken) return;
        this.modelRoot.clear();
        this.onModel(false);
      },
    );
  }

  private load(file: string): Promise<{ scene: Object3D; animations: AnimationClip[] }> {
    const url = `${FILES_URL}${encodeURI(file)}`;
    if (/\.fbx$/i.test(file)) return this.fbx.loadAsync(url).then((scene) => ({ scene, animations: scene.animations }));
    return this.gltf.loadAsync(url).then(({ scene, animations }) => ({ scene, animations }));
  }

  // --- Animation preview ----------------------------------------------------------

  /** Names of the animation clips inside a file (empty when it cannot be read). */
  clipsOf(file: string): Promise<string[]> {
    return this.clipList(file).then((list) => list.map((clip) => clip.name), () => []);
  }

  private clipList(file: string): Promise<AnimationClip[]> {
    let list = this.clips.get(file);
    if (list === undefined) {
      list = this.load(file).then(({ animations }) => animations);
      this.clips.set(file, list);
      list.catch(() => this.clips.delete(file));
    }
    return list;
  }

  /** Plays a clip from an animation file on the model. Resolves with an error message, or '' when playing. */
  async play(file: string, clipName: string | undefined, speed: number, loop: boolean): Promise<string> {
    const model = this.modelRoot.children[0];
    if (model === undefined) return 'Load the character model first.';
    let list: AnimationClip[];
    try {
      list = await this.clipList(file);
    } catch {
      return `Could not read "${file}".`;
    }
    const clip = clipName === undefined || clipName === '' ? list[0] : list.find((item) => item.name === clipName);
    if (clip === undefined) return `"${file}" has no animation${clipName ? ` called "${clipName}"` : ''}.`;
    this.stopAnimation();
    this.mixer = new AnimationMixer(model);
    this.mixer.timeScale = speed;
    const action = this.mixer.clipAction(clip);
    action.setLoop(loop ? LoopRepeat : LoopOnce, Infinity);
    action.clampWhenFinished = true;
    action.play();
    this.clock.getDelta();
    return '';
  }

  stopAnimation(): void {
    this.mixer?.stopAllAction();
    this.mixer = null;
  }

  // --- Capsule ------------------------------------------------------------------------

  private rebuildCapsule(): void {
    const { height, radius } = this.store.character;
    this.capsule.clear();
    const body = new Mesh(new CapsuleGeometry(radius, Math.max(height - radius * 2, 0.01), 4, 16), new MeshBasicMaterial({ color: 0x4cc9f0, wireframe: true, transparent: true, opacity: 0.5 }));
    body.position.y = height / 2;
    this.capsule.add(body);
  }

  // --- Gizmo ----------------------------------------------------------------------------

  private syncGizmo(): void {
    if (this.dragging) return;
    if (!this.store.modelSelected) {
      this.gizmo.detach();
      return;
    }
    const { modelOffset, modelRotation, scale } = this.store.character;
    this.proxy.position.fromArray(modelOffset);
    this.proxy.rotation.set(MathUtils.degToRad(modelRotation[0]), MathUtils.degToRad(modelRotation[1]), MathUtils.degToRad(modelRotation[2]));
    this.proxy.scale.setScalar(scale);
    if (this.gizmo.object !== this.proxy) this.gizmo.attach(this.proxy);
    this.gizmo.setTranslationSnap(this.snapping ? 0.05 : null);
    this.gizmo.setRotationSnap(this.snapping ? MathUtils.degToRad(5) : null);
    this.gizmo.setScaleSnap(this.snapping ? 0.05 : null);
  }

  setMode(mode: Mode): void {
    this.gizmo.setMode(mode);
    this.onToolsChange();
  }

  get mode(): Mode {
    return this.gizmo.mode;
  }

  get snapped(): boolean {
    return this.snapping;
  }

  toggleSnapping(): void {
    this.snapping = !this.snapping;
    this.syncGizmo();
    this.onToolsChange();
  }

  /** Back to the starting view. */
  resetCamera(): void {
    this.camera.position.set(2.5, 1.8, 3.5);
    this.orbit.target.set(0, 0.9, 0);
  }

  private onGizmoMoved(): void {
    const { character } = this.store;
    this.store.commit(() => {
      if (this.gizmo.mode === 'rotate') {
        const { x, y, z } = this.proxy.rotation;
        character.modelRotation = [round(MathUtils.radToDeg(x)), round(MathUtils.radToDeg(y)), round(MathUtils.radToDeg(z))];
      } else if (this.gizmo.mode === 'scale') {
        character.scale = Math.max(0.01, round(this.proxy.scale.x));
      } else {
        const { x, y, z } = this.proxy.position;
        character.modelOffset = [round(x), round(y), round(z)];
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
    else if (event.code === 'Escape') this.store.selectModel(false);
  }
}
