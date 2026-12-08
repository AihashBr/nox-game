import { animationKey, animationSlots, stanceName, weaponStances, type Animation, type AnimationRef, type AnimationSlot, type Attachment, type Character } from '@nox/formats';
import { ask, Fields, h } from '@nox/editor-kit';
import { defaultNpc, newAnimation, parseTargetId, sameRef, type CharacterStore } from './store';

/** What the panel needs from the 3D view. */
export interface Preview {
  clipsOf(file: string): Promise<string[]>;
  /** Opens an animation in the timeline, playing or not (null: back to the T-pose). */
  openAnimation(ref: AnimationRef | null, play: boolean): void;
}

const ITEM_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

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
  private bones: readonly string[] = [];

  constructor(
    private readonly store: CharacterStore,
    files: { upload(file: File): Promise<string | null> },
    private readonly preview: Preview,
    private readonly say: (text: string, bad?: boolean) => void,
  ) {
    this.f = new Fields({
      commit: (change) => store.commit(change, 'panel'),
      select: (id) => store.select(parseTargetId(id)),
      upload: (file) => files.upload(file),
    });
    this.element.className = 'panel';
    for (const id of ['models', 'animations', 'bones']) {
      const list = document.createElement('datalist');
      list.id = `list-${id}`;
      this.lists.set(id, list);
    }
    store.subscribe((source) => {
      if (source === 'load') this.render();
      else this.f.syncAll();
      this.showIssues();
      this.markActive();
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

  /** Bones of the loaded model, to suggest where items can be attached. */
  setBones(names: readonly string[]): void {
    this.bones = names;
    this.lists.get('bones')?.replaceChildren(...names.map((name) => h('option', { attrs: { value: name } })));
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
      this.stancesSection(),
      this.attachmentsSection(),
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
      h('div', { class: 'hint pad', text: 'Not done yet: test mode (walking the character around in the editor).' }),
      this.issuesBox,
    );
    this.showIssues();
    this.markActive();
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
      h('div', { class: 'hint', text: 'The unarmed set. Import only the animation file for each slot (no model needed): it plays on the T-pose model above. Play previews it; Keys opens it in the timeline to adjust the model, the items and the bones.' }),
      ...animationSlots.map((slot) => this.slot({ set: null, name: slot }, () => character.animations[slot], (value) => {
        if (value === undefined) delete character.animations[slot];
        else character.animations[slot] = value;
      })),
      ...custom.map((name) => this.slot({ set: null, name }, () => character.customAnimations[name], (value) => {
        if (value === undefined) delete character.customAnimations[name];
        else character.customAnimations[name] = value;
      })),
      h('button', { text: '+ Custom animation', on: { click: () => void this.addCustom() } }),
    ]);
  }

  private async addCustom(): Promise<void> {
    const name = await ask('Name of the custom animation, e.g. "wave"', true);
    if (name === null || name === '') return;
    if (this.store.character.customAnimations[name] !== undefined || (animationSlots as readonly string[]).includes(name) || name.includes('/')) {
      this.say(`There is already an animation called "${name}".`, true);
      return;
    }
    this.store.commit(() => (this.store.character.customAnimations[name] = newAnimation(name, 'none.glb')), 'panel');
    this.render();
  }

  private slot(ref: AnimationRef, get: () => Animation | undefined, set: (value: Animation | undefined) => void): HTMLElement {
    const { name } = ref;
    const key = animationKey(ref);
    const entry = get();
    const details = h(
      'details',
      { class: 'slot', attrs: { 'data-animation': key } },
      h('summary', {}, h('span', { text: name }), h('span', { class: entry === undefined ? 'empty' : 'filled', text: entry === undefined ? 'empty' : entry.file })),
    );
    const file = this.f.fileField(
      `file-${key}`,
      'Animation file',
      () => get()?.file ?? '',
      (value) => {
        if (value === '') set(undefined);
        else if (get() === undefined) set(newAnimation(name, value));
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
    details.open = this.openSlots.has(key);
    details.addEventListener('toggle', () => {
      if (details.open) this.openSlots.add(key);
      else this.openSlots.delete(key);
    });
    details.append(file);
    if (entry === undefined) return details;

    const clip = h('select', { attrs: { name: `clip-${key}` } }, h('option', { text: '(first clip)', attrs: { value: '' } }));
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
    const keys = (entry.modelKeyframes.length > 0 ? 1 : 0) + entry.boneTracks.length +
      this.store.character.attachments.filter((item) => (item.perAnimation[key]?.keyframes.length ?? 0) > 0).length;
    const play = h('button', { text: '▶ Play', title: 'Preview it on the model', on: { click: () => this.preview.openAnimation(ref, true) } });
    const edit = h('button', { class: 'primary', text: `◆ Keys${keys > 0 ? ` (${keys})` : ''}`, title: 'Open it in the timeline to set keyframes of the model, the items and the bones', on: { click: () => this.preview.openAnimation(ref, false) } });
    const stop = h('button', { text: '■ T-pose', title: 'Close the animation', on: { click: () => this.preview.openAnimation(null, false) } });
    const remove = h('button', {
      class: 'danger',
      text: 'Remove',
      on: {
        click: () => {
          if (sameRef(this.store.active, ref)) this.preview.openAnimation(null, false);
          this.store.commit(() => set(undefined), 'panel');
          this.render();
        },
      },
    });
    details.append(
      this.f.label('Clip in the file', clip),
      this.f.number(`speed-${key}`, 'Speed', () => get()?.speed ?? 1, (value) => { const current = get(); if (current !== undefined) current.speed = value; }, { min: 0.05, step: 0.1 }),
      this.f.check('Loop', () => get()?.loop ?? true, (value) => { const current = get(); if (current !== undefined) current.loop = value; }),
      this.f.check('Root motion (the clip moves the character)', () => get()?.rootMotion ?? false, (value) => { const current = get(); if (current !== undefined) current.rootMotion = value; }),
      h('div', { class: 'buttons' }, play, edit, stop, remove),
    );
    return details;
  }

  /** Highlights the slot open in the timeline. */
  private markActive(): void {
    const key = this.store.active === null ? '' : animationKey(this.store.active);
    for (const element of this.element.querySelectorAll('[data-animation]')) {
      element.classList.toggle('active', element.getAttribute('data-animation') === key);
    }
    const selected = this.store.selection?.kind === 'attachment' ? this.store.selection.id : null;
    for (const element of this.element.querySelectorAll('[data-attachment]')) {
      element.classList.toggle('selected', element.getAttribute('data-attachment') === selected);
    }
  }

  // --- Weapon animation sets --------------------------------------------------------------------

  private stancesSection(): HTMLElement {
    const { character } = this.store;
    const names = Object.keys(character.stances);
    const add = (name: string): void => {
      this.store.commit(() => (this.store.character.stances[name] = { animations: {} }), 'panel');
      this.openSlots.add(`set:${name}`);
      this.render();
    };
    const presets = weaponStances.filter((name) => !names.includes(name));
    return this.section('Weapon animation sets', names.length > 0, [
      h('div', { class: 'hint', text: 'Animations used while holding a kind of weapon (walk with a rifle, aim, shoot, reload…). An empty slot uses the unarmed animation. An item says which set it uses (Attachments › Uses set).' }),
      ...names.map((set) => this.stanceGroup(set)),
      h(
        'div',
        { class: 'buttons wrap' },
        ...presets.map((name) => h('button', { text: `+ ${name}`, title: `Add the "${name}" animation set`, on: { click: () => add(name) } })),
        h('button', {
          text: '+ Other set…',
          on: {
            click: () =>
              void (async () => {
                const name = await ask('Name of the animation set, e.g. "bow" or "two-pistols"', true);
                if (name === null || name === '') return;
                const valid = stanceName.safeParse(name);
                if (!valid.success || character.stances[name] !== undefined) {
                  this.say(valid.success ? `There is already a set called "${name}".` : 'Use lowercase letters, digits and dashes (not "unarmed").', true);
                  return;
                }
                add(name);
              })(),
          },
        }),
      ),
    ]);
  }

  private stanceGroup(set: string): HTMLElement {
    const animations = (): Partial<Record<AnimationSlot, Animation>> => this.store.character.stances[set]?.animations ?? {};
    const filled = Object.keys(animations()).length;
    const group = h(
      'details',
      { class: 'slot stance' },
      h('summary', {}, h('strong', { text: set }), h('span', { class: filled > 0 ? 'filled' : 'empty', text: `${filled} of ${animationSlots.length} slots` })),
    );
    group.open = this.openSlots.has(`set:${set}`);
    group.addEventListener('toggle', () => {
      if (group.open) this.openSlots.add(`set:${set}`);
      else this.openSlots.delete(`set:${set}`);
    });
    const users = this.store.character.attachments.filter((item) => item.stance === set).map((item) => item.id);
    group.append(
      h('div', { class: 'hint', text: users.length > 0 ? `Used while holding: ${users.join(', ')}.` : 'No item uses this set yet (Attachments › Uses set).' }),
      ...animationSlots.map((slot) =>
        this.slot({ set, name: slot }, () => animations()[slot], (value) => {
          const target = this.store.character.stances[set];
          if (target === undefined) return;
          if (value === undefined) delete target.animations[slot];
          else target.animations[slot] = value;
        }),
      ),
      h('button', {
        class: 'danger',
        text: `Remove the "${set}" set`,
        on: {
          click: () => {
            if (this.store.active?.set === set) this.preview.openAnimation(null, false);
            this.store.commit(() => {
              const { character } = this.store;
              delete character.stances[set];
              for (const item of character.attachments) {
                if (item.stance === set) delete item.stance;
                for (const key of Object.keys(item.perAnimation)) if (key.startsWith(`${set}/`)) delete item.perAnimation[key];
              }
            }, 'panel');
            this.render();
          },
        },
      }),
    );
    return group;
  }

  // --- Attachments ------------------------------------------------------------------------------

  private attachmentsSection(): HTMLElement {
    const items = this.store.character.attachments;
    return this.section('Attachments', items.length > 0, [
      h('div', { class: 'hint', text: 'Items held or worn (weapons, backpacks, hats), attached to a bone. Place them on the T-pose here; adjust them per animation in the timeline (◆ Keys on a slot).' }),
      ...items.map((item) => this.attachmentGroup(item)),
      h('button', { text: '+ Add item', on: { click: () => void this.addAttachment() } }),
    ]);
  }

  private attachmentGroup(item: Attachment): HTMLElement {
    const id = `attachment:${item.id}`;
    const sets = ['', ...Object.keys(this.store.character.stances)];
    const bone = this.f.text(`bone-${item.id}`, 'Bone', () => item.bone, (value) => (item.bone = value), 'bones');
    if (this.bones.length > 0 && !this.bones.includes(item.bone)) bone.classList.add('warn');
    return h(
      'div',
      { class: 'group', attrs: { 'data-attachment': item.id } },
      h('h4', { text: item.id }),
      this.f.fileField(`model-${item.id}`, 'Model', () => item.model, (value) => (item.model = value), 'models', /\.(glb|gltf|fbx)$/i, '.glb,.gltf,.bin,.fbx,.png,.jpg,.jpeg,.webp'),
      bone,
      this.f.vec3('Position', () => item.position, (value) => (item.position = value), id),
      this.f.vec3('Rotation (°)', () => item.rotation, (value) => (item.rotation = value), id),
      this.f.vec3('Scale', () => item.scale, (value) => (item.scale = value), id),
      this.f.check('Visible (unless an animation hides it)', () => item.visible, (value) => (item.visible = value)),
      this.f.select('Uses set', sets, () => item.stance ?? '', (value) => {
        if (value === '') delete item.stance;
        else item.stance = value;
      }, `stance-${item.id}`),
      h(
        'div',
        { class: 'buttons' },
        h('button', { text: '◎ Select', title: 'Select it in the view (W move, E rotate, R scale)', on: { click: () => this.store.select({ kind: 'attachment', id: item.id }) } }),
        h('button', {
          class: 'danger',
          text: 'Remove',
          on: {
            click: () => {
              this.store.commit(() => (this.store.character.attachments = this.store.character.attachments.filter((other) => other !== item)), 'panel');
              if (this.store.selection?.kind === 'attachment' && this.store.selection.id === item.id) this.store.select(null);
              this.render();
            },
          },
        }),
      ),
    );
  }

  private async addAttachment(): Promise<void> {
    const id = await ask('Name of the item, e.g. "rifle" or "backpack"', true);
    if (id === null || id === '') return;
    if (!ITEM_ID.test(id) || this.store.attachment(id) !== undefined) {
      this.say(ITEM_ID.test(id) ? `There is already an item called "${id}".` : 'Use lowercase letters, digits and dashes, e.g. "rifle".', true);
      return;
    }
    const hand = this.bones.find((name) => /right.?hand/i.test(name)) ?? this.bones[0] ?? 'RightHand';
    this.store.commit(() => this.store.character.attachments.push({ id, model: `${id}.glb`, bone: hand, position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], visible: true, perAnimation: {} }), 'panel');
    this.store.select({ kind: 'attachment', id });
    this.render();
    this.say(`Added "${id}" on ${hand}. Import its model, then place it with the gizmo.`);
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
