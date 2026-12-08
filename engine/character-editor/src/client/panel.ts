import { animationSlots, type Animation, type Character } from '@nox/formats';
import { ask, Fields, h } from '@nox/editor-kit';
import { defaultNpc, type CharacterStore } from './store';

/** What the panel needs from the 3D view. */
export interface Preview {
  clipsOf(file: string): Promise<string[]>;
  play(file: string, clip: string | undefined, speed: number, loop: boolean): Promise<string>;
  stop(): void;
}

const ANIMATION_FILES = /\.(glb|gltf|fbx)$/i;
const ANIMATION_ACCEPT = '.glb,.gltf,.bin,.fbx';

/** The editing forms. Every field writes straight into the store. */
export class Panel {
  readonly element = document.createElement('div');

  private readonly f: Fields;
  private readonly lists = new Map<string, HTMLDataListElement>();
  private readonly issuesBox = h('div', { class: 'issues' });
  private modelLoaded = false;
  private readonly openSlots = new Set<string>();

  constructor(
    private readonly store: CharacterStore,
    files: { upload(file: File): Promise<string | null> },
    private readonly preview: Preview,
    private readonly say: (text: string, bad?: boolean) => void,
  ) {
    this.f = new Fields({
      commit: (change) => store.commit(change, 'panel'),
      select: () => store.selectModel(true),
      upload: (file) => files.upload(file),
    });
    this.element.className = 'panel';
    for (const id of ['models', 'animations']) {
      const list = document.createElement('datalist');
      list.id = `list-${id}`;
      this.lists.set(id, list);
    }
    store.subscribe((source) => {
      if (source === 'load') this.render();
      else this.f.syncAll();
      this.showIssues();
    });
    this.render();
  }

  /** Files found next to the character, to suggest in the file fields. */
  setFiles(files: readonly string[]): void {
    const fill = (id: string, pattern: RegExp): void => {
      this.lists.get(id)?.replaceChildren(...files.filter((file) => pattern.test(file)).map((file) => h('option', { attrs: { value: file } })));
    };
    fill('models', /\.(glb|gltf|fbx)$/i);
    fill('animations', ANIMATION_FILES);
  }

  setModelLoaded(loaded: boolean): void {
    this.modelLoaded = loaded;
    this.render();
  }

  // --- Layout -----------------------------------------------------------------

  private render(): void {
    this.f.reset();
    const { character } = this.store;
    this.element.replaceChildren(
      ...this.lists.values(),
      this.section('Character', true, [
        this.f.select('Role', ['player', 'npc'], () => character.role, (value) => this.setRole(value === 'npc' ? 'npc' : 'player'), 'role'),
        this.f.fileField('model', 'Model (in T-pose)', () => character.model, (value) => (character.model = value), 'models', /\.(glb|gltf|fbx)$/i, '.glb,.gltf,.bin,.fbx,.png,.jpg,.jpeg,.webp'),
        h('div', { class: 'hint', text: this.modelLoaded ? 'Model loaded.' : 'Model not found: import a rigged model in T-pose. Animations come from separate files, below.' }),
        this.f.vec3('Model position', () => character.modelOffset, (value) => (character.modelOffset = value), 'model'),
        this.f.vec3('Model rotation (°)', () => character.modelRotation, (value) => (character.modelRotation = value), 'model'),
        this.f.number('scale', 'Model scale', () => character.scale, (value) => (character.scale = value), { min: 0.01, step: 0.05 }),
        h('div', { class: 'hint', text: 'Press ◎ to move (W), rotate (E) and scale (R) the model in the view. The blue capsule is the collision shape.' }),
        this.f.number('height', 'Capsule height (m)', () => character.height, (value) => (character.height = value), { min: 0.1, step: 0.05 }),
        this.f.number('radius', 'Capsule radius (m)', () => character.radius, (value) => (character.radius = value), { min: 0.05, step: 0.05 }),
      ]),
      this.animationsSection(),
      this.section('Movement', false, [
        this.f.number('walk', 'Walk speed (m/s)', () => character.movement.walkSpeed, (value) => (character.movement.walkSpeed = value), { min: 0, step: 0.5 }),
        this.f.number('run', 'Run speed (m/s)', () => character.movement.runSpeed, (value) => (character.movement.runSpeed = value), { min: 0, step: 0.5 }),
        this.f.number('crouch', 'Crouch speed (m/s)', () => character.movement.crouchSpeed, (value) => (character.movement.crouchSpeed = value), { min: 0, step: 0.5 }),
        this.f.number('turn', 'Turn speed (°/s)', () => character.movement.turnSpeed, (value) => (character.movement.turnSpeed = value), { min: 0, step: 30 }),
        this.f.number('jump', 'Jump height (m)', () => character.movement.jumpHeight, (value) => (character.movement.jumpHeight = value), { min: 0, step: 0.1 }),
        this.f.number('accel', 'Acceleration', () => character.movement.acceleration, (value) => (character.movement.acceleration = value), { min: 0, step: 1 }),
        this.f.check('Can run', () => character.movement.canRun, (value) => (character.movement.canRun = value)),
        this.f.check('Can crouch', () => character.movement.canCrouch, (value) => (character.movement.canCrouch = value)),
        this.f.check('Can jump', () => character.movement.canJump, (value) => (character.movement.canJump = value)),
      ]),
      this.section('Camera', false, [
        this.f.select('Mode', ['third-person', 'first-person', 'top-down', 'none'], () => character.camera.mode, (value) => {
          if (value === 'third-person' || value === 'first-person' || value === 'top-down' || value === 'none') character.camera.mode = value;
        }, 'cammode'),
        this.f.vec3('Offset', () => character.camera.offset, (value) => (character.camera.offset = value)),
        this.f.vec3('Look at offset', () => character.camera.lookAtOffset, (value) => (character.camera.lookAtOffset = value)),
        this.f.number('fov', 'Field of view', () => character.camera.fov, (value) => (character.camera.fov = value), { min: 10, max: 170, step: 1 }),
        this.f.check('Pull in front of walls', () => character.camera.collision, (value) => (character.camera.collision = value)),
      ]),
      ...(character.role === 'npc' && character.npc !== undefined ? [this.npcSection(character.npc)] : []),
      h('div', { class: 'hint pad', text: 'Not done yet: attachments (weapons, backpacks), bone adjustments and test mode.' }),
      this.issuesBox,
    );
    this.showIssues();
  }

  private section(title: string, open: boolean, children: (Node | string)[]): HTMLElement {
    const details = h('details', { class: 'section' }, h('summary', { text: title }), ...children);
    details.open = open;
    return details;
  }

  private setRole(role: 'player' | 'npc'): void {
    const { character } = this.store;
    character.role = role;
    if (role === 'npc' && character.npc === undefined) character.npc = defaultNpc();
    queueMicrotask(() => this.render());
  }

  // --- Animations ---------------------------------------------------------------------

  private animationsSection(): HTMLElement {
    const { character } = this.store;
    const custom = Object.keys(character.customAnimations);
    return this.section('Animations', true, [
      h('div', { class: 'hint', text: 'Import only the animation file for each slot (no model needed). The model is the T-pose above; the animation plays on it. Use Play to preview.' }),
      ...animationSlots.map((slot) => this.slot(slot, () => character.animations[slot], (value) => {
        if (value === undefined) delete character.animations[slot];
        else character.animations[slot] = value;
      })),
      ...custom.map((name) => this.slot(name, () => character.customAnimations[name], (value) => {
        if (value === undefined) delete character.customAnimations[name];
        else character.customAnimations[name] = value;
      })),
      h('button', { text: '+ Custom animation', on: { click: () => void this.addCustom() } }),
    ]);
  }

  private async addCustom(): Promise<void> {
    const name = await ask('Name of the custom animation, e.g. "wave"', true);
    if (name === null || name === '') return;
    if (this.store.character.customAnimations[name] !== undefined) {
      this.say(`There is already an animation called "${name}".`, true);
      return;
    }
    this.store.commit(() => (this.store.character.customAnimations[name] = { file: 'none.glb', speed: 1, loop: true, rootMotion: false, boneTracks: [] }), 'panel');
    this.render();
  }

  private slot(name: string, get: () => Animation | undefined, set: (value: Animation | undefined) => void): HTMLElement {
    const entry = get();
    const details = h('details', { class: 'slot' }, h('summary', {}, h('span', { text: name }), h('span', { class: entry === undefined ? 'empty' : 'filled', text: entry === undefined ? 'empty' : entry.file })));
    const file = this.f.fileField(
      `file-${name}`,
      'Animation file',
      () => get()?.file ?? '',
      (value) => {
        if (value === '') set(undefined);
        else if (get() === undefined) set({ file: value, speed: 1, loop: name !== 'jump' && name !== 'land' && name !== 'death' && name !== 'enter-vehicle' && name !== 'exit-vehicle', rootMotion: false, boneTracks: [] });
        else {
          const current = get();
          if (current !== undefined) current.file = value;
        }
      },
      'animations',
      ANIMATION_FILES,
      ANIMATION_ACCEPT,
      () => this.render(),
    );
    details.open = this.openSlots.has(name);
    details.addEventListener('toggle', () => {
      if (details.open) this.openSlots.add(name);
      else this.openSlots.delete(name);
    });
    details.append(file);
    if (entry === undefined) return details;

    const clip = h('select', { attrs: { name: `clip-${name}` } }, h('option', { text: '(first clip)', attrs: { value: '' } }));
    void this.preview.clipsOf(entry.file).then((clips) => {
      clip.replaceChildren(h('option', { text: '(first clip)', attrs: { value: '' } }), ...clips.map((item) => h('option', { text: item, attrs: { value: item } })));
      clip.value = get()?.clip ?? '';
    });
    clip.addEventListener('change', () => {
      this.store.commit(() => {
        const current = get();
        if (current !== undefined) current.clip = clip.value === '' ? undefined : clip.value;
      }, 'panel');
    });
    const status = h('span', { class: 'status' });
    const play = h('button', { text: '▶ Play', on: { click: () => void this.play(get(), status) } });
    const stop = h('button', { text: '■ Stop', on: { click: () => this.preview.stop() } });
    const remove = h('button', { class: 'danger', text: 'Remove', on: { click: () => { this.store.commit(() => set(undefined), 'panel'); this.render(); } } });
    details.append(
      this.f.label('Clip in the file', clip),
      this.f.number(`speed-${name}`, 'Speed', () => get()?.speed ?? 1, (value) => { const current = get(); if (current !== undefined) current.speed = value; }, { min: 0.05, step: 0.1 }),
      this.f.check('Loop', () => get()?.loop ?? true, (value) => { const current = get(); if (current !== undefined) current.loop = value; }),
      this.f.check('Root motion (the clip moves the character)', () => get()?.rootMotion ?? false, (value) => { const current = get(); if (current !== undefined) current.rootMotion = value; }),
      h('div', { class: 'buttons' }, play, stop, remove),
      status,
    );
    return details;
  }

  private async play(animation: Animation | undefined, status: HTMLElement): Promise<void> {
    if (animation === undefined) return;
    const problem = await this.preview.play(animation.file, animation.clip, animation.speed, animation.loop);
    status.textContent = problem;
    status.className = problem === '' ? 'status' : 'status bad';
  }

  // --- NPC ------------------------------------------------------------------------------------

  private npcSection(npc: NonNullable<Character["npc"]>): HTMLElement {
    return this.section('NPC', true, [
      this.f.select('Default behavior', ['idle', 'route', 'follow-target', 'wander'], () => npc.mode, (value) => {
        if (value === 'idle' || value === 'route' || value === 'follow-target' || value === 'wander') npc.mode = value;
      }, 'npcmode'),
      this.f.text('route', 'Route (object name)', () => npc.route ?? '', (value) => (npc.route = value === '' ? undefined : value)),
      this.f.text('target', 'Follow target (object name)', () => npc.target ?? '', (value) => (npc.target = value === '' ? undefined : value)),
      this.f.number('followd', 'Follow distance (m)', () => npc.followDistance, (value) => (npc.followDistance = value), { min: 0, step: 0.5 }),
      this.f.number('wander', 'Wander radius (m)', () => npc.wanderRadius, (value) => (npc.wanderRadius = value), { min: 0, step: 1 }),
      this.f.number('detect', 'Detection radius (m, 0 = never)', () => npc.detectionRadius, (value) => (npc.detectionRadius = value), { min: 0, step: 1 }),
      this.f.select('When it notices the player', ['ignore', 'follow', 'flee', 'attack'], () => npc.onDetect, (value) => {
        if (value === 'ignore' || value === 'follow' || value === 'flee' || value === 'attack') npc.onDetect = value;
      }, 'ondetect'),
      this.f.check('Return to route', () => npc.returnToRoute, (value) => (npc.returnToRoute = value)),
      this.f.check('Hostile', () => npc.hostile, (value) => (npc.hostile = value)),
    ]);
  }

  private showIssues(): void {
    const issues = this.store.issues();
    this.issuesBox.replaceChildren(
      ...(issues.length === 0
        ? [h('div', { class: 'ok', text: '✔ Valid' })]
        : [h('div', { class: 'bad', text: `${issues.length} problem${issues.length === 1 ? '' : 's'} to fix before saving:` }), ...issues.map((issue) => h('div', { class: 'issue', text: `${issue.path}: ${issue.message}` }))]),
    );
  }
}
