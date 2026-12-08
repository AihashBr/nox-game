import {
  AnimationClip,
  CapsuleGeometry,
  Color,
  DirectionalLight,
  Euler,
  GridHelper,
  InterpolateDiscrete,
  InterpolateSmooth,
  Group,
  HemisphereLight,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  PerspectiveCamera,
  PropertyBinding,
  Quaternion,
  Raycaster,
  Scene,
  SkeletonHelper,
  SphereGeometry,
  Timer,
  Vector2,
  Vector3,
  WebGLRenderer,
  type Interpolant,
  type KeyframeTrack,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { round } from '@nox/editor-kit';
import {
  animationKey,
  attachmentKeyframes,
  attachmentVisible,
  noOffset,
  sampleKeyframes,
  setKeyframe,
  type AnimationRef,
  type Keyframe,
  type TransformOffset,
  type Vec3,
} from '@nox/formats';
import { sameTarget, type CharacterStore, type Target } from './store';

export const FILES_URL = '/src/game/characters/';

export type Mode = 'translate' | 'rotate' | 'scale';

const SNAP = { translate: 0.01, rotate: MathUtils.degToRad(5), scale: 0.05 } as const;
const JOINT_COLOR = 0x9ad1f5;
const JOINT_SELECTED = 0xff9f1c;

interface Rest {
  position: Vector3;
  quaternion: Quaternion;
  scale: Vector3;
}

interface Held {
  file: string;
  holder: Group;
  token: number;
}

/** One track of the open clip, bound to a node of the model. */
interface Channel {
  node: Object3D;
  property: 'position' | 'quaternion' | 'scale';
  interpolant: Interpolant;
}

interface Playing {
  key: string;
  channels: Channel[];
  duration: number;
}

const toDegrees = (euler: Euler): Vec3 => [round(MathUtils.radToDeg(euler.x)), round(MathUtils.radToDeg(euler.y)), round(MathUtils.radToDeg(euler.z))];
const toEuler = ([x, y, z]: Vec3): Euler => new Euler(MathUtils.degToRad(x), MathUtils.degToRad(y), MathUtils.degToRad(z));
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [round(a[0] - b[0]), round(a[1] - b[1]), round(a[2] - b[2])];
const mul = (a: Vec3, b: Vec3): Vec3 => [a[0] * b[0], a[1] * b[1], a[2] * b[2]];
const div = (a: Vec3, b: Vec3): Vec3 => [round(a[0] / (b[0] || 1)), round(a[1] / (b[1] || 1)), round(a[2] / (b[2] || 1))];
const vec = (value: Vector3): Vec3 => [round(value.x), round(value.y), round(value.z)];

/**
 * The 3D view: the T-pose model, its skeleton, the attached items, the collision capsule and the
 * open animation. Each frame the pose is rebuilt from the file: the clip at the current time, then
 * the bone adjustments, the model offset and the items' offsets of that animation. The gizmo edits
 * the base transforms in the T-pose, and sets keyframes at the current time when an animation is open.
 */
export class Viewport {
  readonly element: HTMLDivElement;
  /** Called when the model finished loading (or failed), with the names of its bones. */
  onModel: (loaded: boolean, bones: readonly string[]) => void = () => undefined;
  /** Called when the transform tool, snapping, playback or the skeleton display changes. */
  onToolsChange: () => void = () => undefined;
  /** Called when the time or the open animation changes (every frame while playing). */
  onTime: () => void = () => undefined;
  /** Messages for the status bar. */
  onMessage: (text: string, bad: boolean) => void = () => undefined;

  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(50, 1, 0.05, 200);
  private readonly renderer = new WebGLRenderer({ antialias: true });
  private readonly orbit: OrbitControls;
  private readonly gizmo: TransformControls;
  private readonly modelRoot = new Group();
  private readonly capsule = new Group();
  private readonly joints = new Group();
  private readonly gltf = new GLTFLoader();
  private readonly fbx = new FBXLoader();
  private readonly timer = new Timer();
  private readonly clips = new Map<string, Promise<AnimationClip[]>>();
  private readonly raycaster = new Raycaster();
  private readonly pointerDown = new Vector2();
  private readonly bones = new Map<string, Object3D>();
  private readonly rest = new Map<Object3D, Rest>();
  private readonly held = new Map<string, Held>();
  /** The selected bone's pose from the clip alone, before its adjustments (to compute new ones). */
  private readonly clipPose: Rest = { position: new Vector3(), quaternion: new Quaternion(), scale: new Vector3(1, 1, 1) };
  private model: Object3D | null = null;
  private skeleton: SkeletonHelper | null = null;
  private playing: Playing | null = null;
  private loadedModel = '';
  private loadToken = 0;
  private animationToken = 0;
  private wantedAnimation = '';
  private dragging = false;
  private snapping = true;
  private currentTime = 0;
  private running = false;
  private bonesShown = true;

  constructor(private readonly store: CharacterStore) {
    this.element = document.createElement('div');
    this.element.className = 'viewport';
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.element.append(this.renderer.domElement);

    this.scene.background = new Color(0x262626);
    const sun = new DirectionalLight(0xffffff, 1.5);
    sun.position.set(3, 8, 5);
    this.scene.add(new HemisphereLight(0xffffff, 0x444444, 1.2), sun, new GridHelper(10, 20, 0x555555, 0x333333), this.modelRoot, this.capsule, this.joints);

    this.camera.position.set(2.5, 1.8, 3.5);
    this.orbit = new OrbitControls(this.camera, this.renderer.domElement);
    this.orbit.target.set(0, 0.9, 0);
    this.orbit.enableDamping = true;

    this.gizmo = new TransformControls(this.camera, this.renderer.domElement);
    this.gizmo.size = 0.7;
    this.gizmo.addEventListener('dragging-changed', (event) => {
      this.dragging = event.value === true;
      this.orbit.enabled = !this.dragging;
      if (this.dragging) this.pause();
    });
    this.gizmo.addEventListener('objectChange', () => this.onGizmoMoved());
    this.scene.add(this.gizmo.getHelper());
    window.addEventListener('keydown', (event) => this.onKey(event));
    this.renderer.domElement.addEventListener('pointerdown', (event) => this.pointerDown.set(event.clientX, event.clientY));
    this.renderer.domElement.addEventListener('pointerup', (event) => this.onPointerUp(event));

    new ResizeObserver(() => this.resize()).observe(this.element);
    this.renderer.setAnimationLoop(() => this.frame());

    store.subscribe((source) => {
      this.syncModel();
      this.syncAttachments();
      this.syncAnimation();
      this.rebuildCapsule();
      if (source !== 'viewport') this.syncGizmo();
    });
    this.syncModel();
    this.rebuildCapsule();
    this.syncGizmo();
  }

  // --- Playback ---------------------------------------------------------------------------

  /** Seconds into the open animation. */
  get time(): number {
    return this.currentTime;
  }

  /** Length of the open animation's clip (0 when none is loaded). */
  get duration(): number {
    return this.playing?.duration ?? 0;
  }

  get isPlaying(): boolean {
    return this.running;
  }

  /** Opens an animation in the timeline (null: back to the T-pose) and plays it or not. */
  openAnimation(ref: AnimationRef | null, play: boolean): void {
    this.running = play && ref !== null;
    if (!sameRefKey(this.store.active, ref)) this.currentTime = 0;
    this.store.setActive(ref);
    this.onToolsChange();
    this.onTime();
  }

  play(): void {
    if (this.store.active === null) return;
    if (this.duration > 0 && this.currentTime >= this.duration && this.store.activeAnimation?.loop === false) this.currentTime = 0;
    this.running = true;
    this.onToolsChange();
  }

  pause(): void {
    if (!this.running) return;
    this.running = false;
    this.onToolsChange();
  }

  togglePlay(): void {
    if (this.running) this.pause();
    else this.play();
  }

  /** Moves to a time (pauses playback, like dragging the playhead). */
  setTime(seconds: number): void {
    this.pause();
    this.currentTime = Math.min(Math.max(seconds, 0), this.duration);
    this.onTime();
  }

  // --- View ----------------------------------------------------------------------------------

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

  get skeletonShown(): boolean {
    return this.bonesShown;
  }

  toggleSkeleton(): void {
    this.bonesShown = !this.bonesShown;
    this.onToolsChange();
  }

  /** Back to the starting view. */
  resetCamera(): void {
    this.camera.position.set(2.5, 1.8, 3.5);
    this.orbit.target.set(0, 0.9, 0);
  }

  /** Looks at the selected item or bone. */
  focusSelection(): void {
    const node = this.selectedNode() ?? (this.store.modelSelected ? this.modelRoot : null);
    if (node === null) return;
    const target = node.getWorldPosition(new Vector3());
    const offset = this.camera.position.clone().sub(this.orbit.target);
    this.orbit.target.copy(target);
    this.camera.position.copy(target).add(offset.setLength(Math.min(offset.length(), 1.6)));
  }

  /** Bone names of the loaded model, in skeleton order. */
  get boneNames(): string[] {
    return [...this.bones.keys()];
  }

  /** Names of the animation clips inside a file (empty when it cannot be read). */
  clipsOf(file: string): Promise<string[]> {
    return this.clipList(file).then((list) => list.map((clip) => clip.name), () => []);
  }

  /** Can the gizmo work on the selection now? (Bones only while an animation is open.) */
  get gizmoAvailable(): boolean {
    return this.gizmo.object !== undefined;
  }

  // --- Frame ---------------------------------------------------------------------------------

  private frame(): void {
    this.timer.update();
    const delta = Math.min(this.timer.getDelta(), 0.1);
    const animation = this.store.activeAnimation;
    if (this.running && this.playing !== null && animation !== undefined) {
      const { duration } = this.playing;
      this.currentTime += delta * animation.speed;
      if (this.currentTime >= duration) {
        if (animation.loop && duration > 0) this.currentTime %= duration;
        else {
          this.currentTime = duration;
          this.running = false;
          this.onToolsChange();
        }
      }
      this.onTime();
    }
    this.applyPose();
    this.updateJoints();
    this.orbit.update();
    this.renderer.render(this.scene, this.camera);
  }

  /** Rebuilds the pose from the file: clip, bone adjustments, model offset, items. */
  private applyPose(): void {
    const { character, active } = this.store;
    const animation = this.store.activeAnimation;
    const time = this.currentTime;

    for (const [bone, rest] of this.rest) {
      bone.position.copy(rest.position);
      bone.quaternion.copy(rest.quaternion);
      bone.scale.copy(rest.scale);
    }
    if (this.playing !== null) {
      const at = Math.min(time, this.playing.duration);
      for (const channel of this.playing.channels) {
        const values = channel.interpolant.evaluate(at);
        channel.node[channel.property].fromArray(values);
      }
    }
    const selected = this.store.selection;
    if (selected?.kind === 'bone') {
      const bone = this.bones.get(selected.name);
      if (bone !== undefined) {
        this.clipPose.position.copy(bone.position);
        this.clipPose.quaternion.copy(bone.quaternion);
        this.clipPose.scale.copy(bone.scale);
      }
    }
    for (const track of animation?.boneTracks ?? []) {
      const bone = this.bones.get(track.bone);
      if (bone === undefined) continue;
      const offset = sampleKeyframes(track.keyframes, time);
      const has = (channel: 'position' | 'rotation' | 'scale'): boolean => track.keyframes.some((key) => key[channel] !== undefined);
      if (track.mode === 'replace') {
        if (has('position')) bone.position.fromArray(offset.position);
        if (has('rotation')) bone.quaternion.setFromEuler(toEuler(offset.rotation));
        if (has('scale')) bone.scale.fromArray(offset.scale);
      } else {
        bone.position.add(new Vector3(...offset.position));
        bone.quaternion.multiply(new Quaternion().setFromEuler(toEuler(offset.rotation)));
        bone.scale.multiply(new Vector3(...offset.scale));
      }
    }

    const model = animation === undefined ? noOffset() : sampleKeyframes(animation.modelKeyframes, time);
    this.modelRoot.position.fromArray(add(character.modelOffset, model.position));
    this.modelRoot.rotation.copy(toEuler(add(character.modelRotation, model.rotation)));
    this.modelRoot.scale.fromArray(mul([character.scale, character.scale, character.scale], model.scale));

    for (const item of character.attachments) {
      const held = this.held.get(item.id);
      if (held === undefined) continue;
      const offset: TransformOffset = active === null ? noOffset() : sampleKeyframes(attachmentKeyframes(item, active), time);
      held.holder.position.fromArray(add(item.position, offset.position));
      held.holder.rotation.copy(toEuler(add(item.rotation, offset.rotation)));
      held.holder.scale.fromArray(mul(item.scale, offset.scale));
      held.holder.visible = attachmentVisible(item, active);
    }
  }

  // --- Model and skeleton --------------------------------------------------------------------

  private resize(): void {
    const width = Math.max(1, this.element.clientWidth);
    const height = Math.max(1, this.element.clientHeight);
    this.renderer.setSize(width, height);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  private syncModel(): void {
    const { model } = this.store.character;
    if (model === this.loadedModel) return;
    this.loadedModel = model;
    const token = ++this.loadToken;
    this.load(model).then(
      ({ scene }) => {
        if (token !== this.loadToken) return;
        this.setModel(scene);
        this.onModel(true, this.boneNames);
      },
      () => {
        if (token !== this.loadToken) return;
        this.setModel(null);
        this.onModel(false, []);
      },
    );
  }

  private setModel(scene: Object3D | null): void {
    this.closeClip();
    this.wantedAnimation = '';
    for (const held of this.held.values()) held.holder.removeFromParent();
    this.modelRoot.clear();
    this.bones.clear();
    this.rest.clear();
    this.skeleton?.removeFromParent();
    this.skeleton = null;
    this.joints.clear();
    this.model = scene;
    if (scene !== null) {
      this.modelRoot.add(scene);
      scene.traverse((node) => {
        if (!('isBone' in node) || node.isBone !== true || this.bones.has(node.name)) return;
        this.bones.set(node.name, node);
        this.rest.set(node, { position: node.position.clone(), quaternion: node.quaternion.clone(), scale: node.scale.clone() });
      });
      if (this.bones.size > 0) {
        this.skeleton = new SkeletonHelper(scene);
        const material = this.skeleton.material;
        if (!Array.isArray(material)) {
          material.depthTest = false;
          material.transparent = true;
          material.opacity = 0.6;
        }
        this.skeleton.renderOrder = 998;
        this.scene.add(this.skeleton);
      }
      const ball = new SphereGeometry(0.018, 10, 8);
      for (const name of this.bones.keys()) {
        const joint = new Mesh(ball, new MeshBasicMaterial({ color: JOINT_COLOR, depthTest: false, transparent: true }));
        joint.renderOrder = 999;
        joint.userData['bone'] = name;
        this.joints.add(joint);
      }
    }
    this.syncAttachments();
    this.syncAnimation();
    this.syncGizmo();
  }

  private load(file: string): Promise<{ scene: Object3D; animations: AnimationClip[] }> {
    const url = `${FILES_URL}${encodeURI(file)}`;
    if (/\.fbx$/i.test(file)) return this.fbx.loadAsync(url).then((scene) => ({ scene, animations: scene.animations }));
    return this.gltf.loadAsync(url).then(({ scene, animations }) => ({ scene, animations }));
  }

  private updateJoints(): void {
    const show = this.bonesShown && this.bones.size > 0;
    if (this.skeleton !== null) this.skeleton.visible = show;
    this.joints.visible = show;
    if (!show) return;
    this.modelRoot.updateMatrixWorld(true);
    const selected = this.store.selection?.kind === 'bone' ? this.store.selection.name : null;
    const scale = this.camera.position.distanceTo(this.orbit.target) / 3;
    for (const joint of this.joints.children) {
      const name = String(joint.userData['bone']);
      const bone = this.bones.get(name);
      if (bone === undefined || !(joint instanceof Mesh) || !(joint.material instanceof MeshBasicMaterial)) continue;
      bone.getWorldPosition(joint.position);
      joint.scale.setScalar(Math.max(0.3, Math.min(scale, 2)) * (name === selected ? 1.6 : 1));
      joint.material.color.setHex(name === selected ? JOINT_SELECTED : JOINT_COLOR);
    }
  }

  // --- Attached items ------------------------------------------------------------------------

  private syncAttachments(): void {
    const items = this.store.character.attachments;
    for (const [id, held] of this.held) {
      if (items.some((item) => item.id === id)) continue;
      held.holder.removeFromParent();
      this.held.delete(id);
    }
    for (const item of items) {
      let held = this.held.get(item.id);
      if (held === undefined) {
        const holder = new Group();
        holder.name = `attachment:${item.id}`;
        holder.userData['attachment'] = item.id;
        held = { file: '', holder, token: 0 };
        this.held.set(item.id, held);
      }
      const parent = this.bones.get(item.bone) ?? this.modelRoot;
      if (held.holder.parent !== parent) parent.add(held.holder);
      if (held.file === item.model) continue;
      held.file = item.model;
      const token = ++held.token;
      const target = held;
      held.holder.clear();
      this.load(item.model).then(
        ({ scene }) => {
          if (token === target.token) target.holder.add(scene);
        },
        () => {
          if (token !== target.token) return;
          // A placeholder until the model exists: a small box along the item's +Z.
          const box = new Mesh(new CapsuleGeometry(0.02, 0.3, 4, 8).rotateX(Math.PI / 2).translate(0, 0, 0.15), new MeshBasicMaterial({ color: 0xff9f1c, wireframe: true }));
          target.holder.add(box);
        },
      );
    }
    if (this.store.selection?.kind === 'attachment') this.syncGizmo();
  }

  // --- Animation -------------------------------------------------------------------------------

  private clipList(file: string): Promise<AnimationClip[]> {
    let list = this.clips.get(file);
    if (list === undefined) {
      list = this.load(file).then(({ animations }) => animations);
      this.clips.set(file, list);
      list.catch(() => this.clips.delete(file));
    }
    return list;
  }

  /** Loads the clip of the open animation when it (or its file or clip name) changed. */
  private syncAnimation(): void {
    const { active } = this.store;
    const animation = this.store.activeAnimation;
    const model = this.model;
    const wanted = active === null || animation === undefined || model === null ? '' : `${animationKey(active)}|${animation.file}|${animation.clip ?? ''}`;
    if (wanted === this.wantedAnimation) return;
    this.wantedAnimation = wanted;
    const token = ++this.animationToken;
    this.closeClip();
    if (wanted === '' || animation === undefined || model === null) {
      if (active === null) {
        this.currentTime = 0;
        this.running = false;
      }
      this.onTime();
      this.onToolsChange();
      return;
    }
    this.clipList(animation.file).then(
      (list) => {
        if (token !== this.animationToken) return;
        const name = animation.clip;
        const clip = name === undefined || name === '' ? list[0] : list.find((item) => item.name === name);
        if (clip === undefined) {
          this.onMessage(`"${animation.file}" has no animation${name === undefined ? '' : ` called "${name}"`}.`, true);
          return;
        }
        this.playing = { key: wanted, channels: this.bind(clip, model), duration: clip.duration };
        this.currentTime = Math.min(this.currentTime, clip.duration);
        this.onTime();
        this.onToolsChange();
      },
      () => {
        if (token === this.animationToken) this.onMessage(`Could not read "${animation.file}".`, true);
      },
    );
  }

  /**
   * Binds the clip's tracks to the model's nodes by name (the clip comes from another file with
   * the same skeleton). Tracks of nodes the model does not have are skipped.
   */
  private bind(clip: AnimationClip, model: Object3D): Channel[] {
    const channels: Channel[] = [];
    for (const track of clip.tracks) {
      const { nodeName, propertyName } = PropertyBinding.parseTrackName(track.name);
      const node: unknown = PropertyBinding.findNode(model, nodeName);
      if (!(node instanceof Object3D)) continue;
      if (propertyName !== 'position' && propertyName !== 'quaternion' && propertyName !== 'scale') continue;
      channels.push({ node, property: propertyName, interpolant: interpolantOf(track) });
    }
    return channels;
  }

  private closeClip(): void {
    this.playing = null;
  }

  // --- Capsule -------------------------------------------------------------------------------

  private rebuildCapsule(): void {
    const { height, radius } = this.store.character;
    this.capsule.clear();
    const body = new Mesh(new CapsuleGeometry(radius, Math.max(height - radius * 2, 0.01), 4, 16), new MeshBasicMaterial({ color: 0x4cc9f0, wireframe: true, transparent: true, opacity: 0.25 }));
    body.position.y = height / 2;
    body.raycast = () => undefined;
    this.capsule.add(body);
  }

  // --- Selection and gizmo ---------------------------------------------------------------------

  /** The node the selection points to (bones only while an animation is open). */
  private selectedNode(): Object3D | null {
    const target = this.store.selection;
    if (target === null) return null;
    if (target.kind === 'model') return this.modelRoot;
    if (target.kind === 'attachment') return this.held.get(target.id)?.holder ?? null;
    return this.bones.get(target.name) ?? null;
  }

  private syncGizmo(): void {
    if (this.dragging) return;
    const target = this.store.selection;
    const node = target?.kind === 'bone' && this.store.active === null ? null : this.selectedNode();
    if (node === null || node.parent === null) this.gizmo.detach();
    else if (this.gizmo.object !== node) this.gizmo.attach(node);
    this.gizmo.setTranslationSnap(this.snapping ? SNAP.translate : null);
    this.gizmo.setRotationSnap(this.snapping ? SNAP.rotate : null);
    this.gizmo.setScaleSnap(this.snapping ? SNAP.scale : null);
    this.onToolsChange();
  }

  private onGizmoMoved(): void {
    const target = this.store.selection;
    const node = this.gizmo.object;
    if (target === null || node === undefined) return;
    const { character, active } = this.store;
    const channel = this.gizmo.mode === 'translate' ? 'position' : this.gizmo.mode === 'rotate' ? 'rotation' : 'scale';
    const position = vec(node.position);
    const rotation = toDegrees(node.rotation);
    const scale = vec(node.scale);

    if (active === null || this.store.activeAnimation === undefined) {
      this.store.commit(() => {
        if (target.kind === 'model') {
          if (channel === 'position') character.modelOffset = position;
          else if (channel === 'rotation') character.modelRotation = rotation;
          else character.scale = Math.max(0.01, scale[0]);
        } else if (target.kind === 'attachment') {
          const item = this.store.attachment(target.id);
          if (item === undefined) return;
          if (channel === 'position') item.position = position;
          else if (channel === 'rotation') item.rotation = rotation;
          else item.scale = scale;
        }
      }, 'viewport');
      return;
    }

    // An animation is open: the change becomes a keyframe at the current time.
    let key: Keyframe = { time: round(this.currentTime) };
    if (target.kind === 'model') {
      const base: Vec3 = [character.scale, character.scale, character.scale];
      key = { ...key, [channel]: channel === 'position' ? sub(position, character.modelOffset) : channel === 'rotation' ? sub(rotation, character.modelRotation) : div(scale, base) };
    } else if (target.kind === 'attachment') {
      const item = this.store.attachment(target.id);
      if (item === undefined) return;
      key = { ...key, [channel]: channel === 'position' ? sub(position, item.position) : channel === 'rotation' ? sub(rotation, item.rotation) : div(scale, item.scale) };
    } else {
      const track = this.store.activeAnimation?.boneTracks.find((item) => item.bone === target.name);
      if (track?.mode === 'replace') key = { ...key, [channel]: channel === 'position' ? position : channel === 'rotation' ? rotation : scale };
      else {
        const turn = this.clipPose.quaternion.clone().invert().multiply(node.quaternion);
        key = {
          ...key,
          [channel]: channel === 'position' ? sub(position, vec(this.clipPose.position)) : channel === 'rotation' ? toDegrees(new Euler().setFromQuaternion(turn)) : div(scale, vec(this.clipPose.scale)),
        };
      }
    }
    this.store.commit(() => this.store.setKeyframes(target, active, setKeyframe(this.store.keyframes(target, active), key)), 'viewport');
  }

  private onKey(event: KeyboardEvent): void {
    const element = event.target;
    if (element instanceof HTMLInputElement || element instanceof HTMLSelectElement || element instanceof HTMLTextAreaElement) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.code === 'KeyW') this.setMode('translate');
    else if (event.code === 'KeyE') this.setMode('rotate');
    else if (event.code === 'KeyR') this.setMode('scale');
    else if (event.code === 'KeyG') this.toggleSnapping();
    else if (event.code === 'KeyF') this.focusSelection();
    else if (event.code === 'Escape') this.store.select(null);
  }

  /** Click: a joint selects its bone, an item selects it, the body selects the model. */
  private onPointerUp(event: PointerEvent): void {
    if (this.dragging || Math.hypot(event.clientX - this.pointerDown.x, event.clientY - this.pointerDown.y) > 4) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.raycaster.setFromCamera(new Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1), this.camera);
    const pick = (): Target | null => {
      if (this.joints.visible) {
        const joint = this.raycaster.intersectObjects(this.joints.children, false)[0];
        if (joint !== undefined) return { kind: 'bone', name: String(joint.object.userData['bone']) };
      }
      const holders = [...this.held.values()].map((held) => held.holder).filter((holder) => holder.visible);
      const item = this.raycaster.intersectObjects(holders, true)[0];
      if (item !== undefined) {
        let node: Object3D | null = item.object;
        while (node !== null && node.userData['attachment'] === undefined) node = node.parent;
        if (node !== null) return { kind: 'attachment', id: String(node.userData['attachment']) };
      }
      if (this.model !== null && this.raycaster.intersectObject(this.model, true).length > 0) return { kind: 'model' };
      return null;
    };
    const target = pick();
    if (!sameTarget(target, this.store.selection)) this.store.select(target);
  }
}

function sameRefKey(a: AnimationRef | null, b: AnimationRef | null): boolean {
  if (a === null || b === null) return a === b;
  return animationKey(a) === animationKey(b);
}

/** The interpolant three.js would use for a track (quaternion tracks slerp). */
function interpolantOf(track: KeyframeTrack): Interpolant {
  const mode = track.getInterpolation();
  if (mode === InterpolateDiscrete) return track.InterpolantFactoryMethodDiscrete();
  if (mode === InterpolateSmooth) return track.InterpolantFactoryMethodSmooth();
  return track.InterpolantFactoryMethodLinear();
}
