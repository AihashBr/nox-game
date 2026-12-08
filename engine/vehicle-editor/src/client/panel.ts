import type { Vehicle } from '@nox/formats';
import { Fields, h, round } from '@nox/editor-kit';
import type { VehicleStore } from './store';
import { FILES_URL } from './viewport';

type Door = Vehicle['doors'][number];
type Seat = Vehicle['seats'][number];

const WHEEL_NAME_HINTS: Readonly<Record<string, RegExp>> = {
  'front-left': /front[\W_]*left|left[\W_]*front|(^|[\W_])f[\W_]?l($|[\W_])|(^|[\W_])lf($|[\W_])/i,
  'front-right': /front[\W_]*right|right[\W_]*front|(^|[\W_])f[\W_]?r($|[\W_])|(^|[\W_])rf($|[\W_])/i,
  'rear-left': /(rear|back)[\W_]*left|left[\W_]*(rear|back)|(^|[\W_])r[\W_]?l($|[\W_])|(^|[\W_])lr($|[\W_])/i,
  'rear-right': /(rear|back)[\W_]*right|right[\W_]*(rear|back)|(^|[\W_])r[\W_]?r($|[\W_])|(^|[\W_])rr($|[\W_])/i,
};

/** The editing forms. Every field writes straight into the store. */
export class Panel {
  readonly element = document.createElement('div');

  private readonly f: Fields;
  private readonly lists = new Map<string, HTMLDataListElement>();
  private readonly issuesBox = h('div', { class: 'issues' });
  private meshNames: string[] = [];
  private modelLoaded = false;
  private audio: HTMLAudioElement | null = null;

  constructor(
    private readonly store: VehicleStore,
    files: { upload(file: File): Promise<string | null> },
  ) {
    this.f = new Fields({
      commit: (change) => store.commit(change, 'panel'),
      select: (id) => store.select(id),
      upload: (file) => files.upload(file),
    });
    this.element.className = 'panel';
    for (const id of ['models', 'meshes', 'sounds', 'animations']) {
      const list = document.createElement('datalist');
      list.id = `list-${id}`;
      this.lists.set(id, list);
      this.element.append(list);
    }
    store.subscribe((source) => {
      if (source === 'load') this.render();
      else this.f.syncAll();
      this.showIssues();
      this.highlightSelection();
    });
    this.render();
  }

  /** Files found next to the vehicle, to suggest in the file fields. */
  setFiles(files: readonly string[]): void {
    const fill = (id: string, pattern: RegExp): void => {
      const list = this.lists.get(id);
      list?.replaceChildren(...files.filter((file) => pattern.test(file)).map((file) => h('option', { attrs: { value: file } })));
    };
    fill('models', /\.(glb|gltf)$/i);
    fill('sounds', /\.(wav|mp3|ogg)$/i);
    fill('animations', /\.(glb|gltf|fbx)$/i);
  }

  /** Mesh names of the loaded model, to suggest in the part fields. */
  setMesh(names: readonly string[], loaded: boolean): void {
    this.meshNames = [...new Set(names)];
    this.modelLoaded = loaded;
    this.lists.get('meshes')?.replaceChildren(...this.meshNames.map((name) => h('option', { attrs: { value: name } })));
    this.render();
  }

  // --- Layout -----------------------------------------------------------------

  private render(): void {
    this.f.reset();
    const { vehicle } = this.store;
    const keep = [...this.lists.values()];
    this.element.replaceChildren(
      ...keep,
      this.section('Vehicle', true, ['com', 'model'], [
        this.f.fileField('model', 'Model (glb/gltf)', () => vehicle.model, (v) => (vehicle.model = v), 'models', /\.(glb|gltf)$/i, '.glb,.gltf,.bin,.png,.jpg,.jpeg,.webp'),
        h('div', { class: 'hint', text: this.modelLoaded ? `${this.meshNames.length} parts found in the model.` : 'Model not found: showing a placeholder. Put the file in src/game/vehicles/.' }),
        this.f.vec3('Model position', () => vehicle.modelOffset, (v) => (vehicle.modelOffset = v), 'model'),
        this.f.vec3('Model rotation (°)', () => vehicle.modelRotation, (v) => (vehicle.modelRotation = v), 'model'),
        this.f.number('scale', 'Model scale', () => vehicle.scale, (v) => (vehicle.scale = v), { min: 0.01, step: 0.1 }),
        h('div', { class: 'hint', text: 'Select the model (◎) to move (W), rotate (E) and scale (R) it in the view.' }),
        this.f.number('mass', 'Mass (kg)', () => vehicle.mass, (v) => (vehicle.mass = v), { min: 1, step: 50 }),
        this.f.text('body', 'Body part (mesh)', () => vehicle.bodyNode ?? '', (v) => (vehicle.bodyNode = v === '' ? undefined : v), 'meshes'),
        this.f.vec3('Center of mass', () => vehicle.centerOfMass, (v) => (vehicle.centerOfMass = v), 'com'),
      ]),
      this.section('Wheels and suspension', false, vehicle.wheels.map((wheel) => `wheel:${wheel.position}`), [
        h('button', { text: 'Auto-detect wheel parts', title: 'Match mesh names such as "wheel_front_left"', on: { click: () => this.autoDetectWheels() } }),
        ...vehicle.wheels.map((wheel) =>
          h(
            'div',
            { class: 'group', attrs: { 'data-handles': `wheel:${wheel.position}` } },
            h('h4', { text: wheel.position }),
            this.f.fileField('wm', 'Wheel model', () => wheel.model ?? '', (v) => (wheel.model = v === '' ? undefined : v), 'models', /\.(glb|gltf)$/i, '.glb,.gltf,.bin,.png,.jpg,.jpeg,.webp'),
            this.f.text('wn', 'or part (mesh) of the vehicle', () => wheel.node ?? '', (v) => (wheel.node = v === '' ? undefined : v), 'meshes'),
            this.f.vec3('Center', () => wheel.offset, (v) => (wheel.offset = v), `wheel:${wheel.position}`),
            this.f.number('r', 'Radius', () => wheel.radius, (v) => (wheel.radius = v), { min: 0.05, step: 0.01 }),
            this.f.number('w', 'Width', () => wheel.width, (v) => (wheel.width = v), { min: 0.05, step: 0.01 }),
            this.f.check('Steering', () => wheel.steering, (v) => (wheel.steering = v)),
            this.f.check('Drive', () => wheel.drive, (v) => (wheel.drive = v)),
            this.f.check('Brake', () => wheel.brake, (v) => (wheel.brake = v)),
            this.f.check('Handbrake', () => wheel.handbrake, (v) => (wheel.handbrake = v)),
            this.f.number('rl', 'Suspension rest length', () => wheel.suspension.restLength, (v) => (wheel.suspension.restLength = v), { min: 0.01, step: 0.01 }),
            this.f.number('tr', 'Suspension travel', () => wheel.suspension.travel, (v) => (wheel.suspension.travel = v), { min: 0.01, step: 0.01 }),
            this.f.number('st', 'Stiffness', () => wheel.suspension.stiffness, (v) => (wheel.suspension.stiffness = v), { min: 0.1, step: 1 }),
            this.f.number('da', 'Damping', () => wheel.suspension.damping, (v) => (wheel.suspension.damping = v), { min: 0, step: 0.5 }),
          ),
        ),
      ]),
      this.section('Engine', false, [], [
        this.f.number('ms', 'Max speed (m/s)', () => vehicle.engine.maxSpeed, (v) => (vehicle.engine.maxSpeed = v), { min: 1, step: 1 }),
        this.f.number('rs', 'Reverse speed (m/s)', () => vehicle.engine.reverseSpeed, (v) => (vehicle.engine.reverseSpeed = v), { min: 1, step: 1 }),
        this.f.number('ac', 'Acceleration (m/s²)', () => vehicle.engine.acceleration, (v) => (vehicle.engine.acceleration = v), { min: 0.1, step: 0.5 }),
        this.f.number('bf', 'Brake force', () => vehicle.engine.brakeForce, (v) => (vehicle.engine.brakeForce = v), { min: 0.1, step: 1 }),
        this.f.number('sa', 'Steering angle (°)', () => vehicle.engine.steeringAngle, (v) => (vehicle.engine.steeringAngle = v), { min: 1, max: 80, step: 1 }),
      ]),
      this.section('Deformation', false, [], [
        this.f.number('df', 'Level (0 rigid … 1 soft)', () => vehicle.deformation, (v) => (vehicle.deformation = v), { min: 0, max: 1, step: 0.05 }),
        h('div', { class: 'hint', text: 'How much the body dents in a crash. Saved now; the game applies it once crash damage exists.' }),
      ]),
      this.section('Sound', false, [], this.soundFields()),
      this.section('Driving camera', false, [], [
        this.f.vec3('Offset', () => vehicle.camera.offset, (v) => (vehicle.camera.offset = v)),
        this.f.vec3('Look at offset', () => vehicle.camera.lookAtOffset, (v) => (vehicle.camera.lookAtOffset = v)),
        this.f.number('fov', 'Field of view', () => vehicle.camera.fov, (v) => (vehicle.camera.fov = v), { min: 10, max: 170, step: 1 }),
      ]),
      this.enterSection(),
      this.issuesBox,
    );
    this.showIssues();
  }

  private section(title: string, open: boolean, handles: readonly string[], children: (Node | string)[]): HTMLElement {
    const details = h('details', { class: 'section', attrs: { 'data-handles': handles.join(' ') } }, h('summary', { text: title }), ...children);
    details.open = open;
    return details;
  }

  // --- Sound --------------------------------------------------------------------

  private soundFields(): HTMLElement[] {
    const { sound } = this.store.vehicle;
    const throttle = h('input', { attrs: { type: 'range', min: '0', max: '1', step: '0.01', value: '0' } });
    const apply = (): void => {
      if (this.audio === null) return;
      this.audio.volume = sound.volume;
      this.audio.playbackRate = sound.idlePitch + (sound.maxPitch - sound.idlePitch) * Number(throttle.value);
    };
    throttle.addEventListener('input', apply);
    const play = h('button', { text: 'Play' });
    play.addEventListener('click', () => {
      if (this.audio !== null) {
        this.audio.pause();
        this.audio = null;
        play.textContent = 'Play';
        return;
      }
      if (sound.engine === undefined) return;
      this.audio = new Audio(`${FILES_URL}${encodeURI(sound.engine)}`);
      this.audio.loop = true;
      this.audio.preservesPitch = false;
      apply();
      void this.audio.play().catch(() => undefined);
      play.textContent = 'Stop';
    });
    return [
      this.f.fileField('se', 'Base engine sound', () => sound.engine ?? '', (v) => (sound.engine = v === '' ? undefined : v), 'sounds', /\.(wav|mp3|ogg)$/i, '.wav,.mp3,.ogg'),
      this.f.number('sv', 'Volume', () => sound.volume, (v) => (sound.volume = v), { min: 0, max: 1, step: 0.05 }),
      this.f.number('si', 'Pitch at idle', () => sound.idlePitch, (v) => (sound.idlePitch = v), { min: 0.1, step: 0.05 }),
      this.f.number('sm', 'Pitch at top speed', () => sound.maxPitch, (v) => (sound.maxPitch = v), { min: 0.1, step: 0.05 }),
      h('div', { class: 'row' }, h('span', { text: 'Preview throttle' }), throttle, play),
      h('div', { class: 'hint', text: 'The game does not play vehicle sound yet (the framework has no audio); these settings are saved for when it does.' }),
    ];
  }

  // --- Entering the vehicle -------------------------------------------------------

  private enterSection(): HTMLElement {
    const { vehicle } = this.store;
    const enterable = h('input', { attrs: { type: 'checkbox' } });
    enterable.checked = vehicle.enterable;
    enterable.addEventListener('change', () => {
      this.store.commit(() => (vehicle.enterable = enterable.checked), 'panel');
      this.render();
    });
    const toggle = h('label', { class: 'row' }, enterable, h('span', { text: 'Characters can get in' }));
    if (!vehicle.enterable) {
      return this.section('Entering the vehicle', true, [], [toggle, h('div', { class: 'hint', text: 'Turn on to add seats, doors and the entry animation.' })]);
    }
    const doorButton = (count: 2 | 4): HTMLElement => {
      const active = vehicle.doors.length === count;
      return h('button', { class: active ? 'primary' : '', text: `${count} doors`, title: `Car with ${count} doors`, on: { click: () => this.setDoorCount(count) } });
    };
    return this.section('Entering the vehicle', true, vehicle.seats.flatMap((seat) => [`seat:${seat.id}`, `exit:${seat.id}`]), [
      toggle,
      h('div', { class: 'row' }, h('span', { text: 'Quick setup' }), h('div', { class: 'buttons' }, doorButton(2), doorButton(4))),
      h('div', { class: 'hint', text: 'Creates the doors, the seats they lead to and the entry animation spots. Adjust each one below.' }),
      h('h3', { text: 'Seats' }),
      ...vehicle.seats.map((seat) => this.seatGroup(seat)),
      h('button', { text: '+ Seat', on: { click: () => this.addSeat() } }),
      h('h3', { text: 'Doors' }),
      ...vehicle.doors.map((door) => this.doorGroup(door)),
      h('button', { text: '+ Door', on: { click: () => this.addDoor() } }),
    ]);
  }

  private seatGroup(seat: Seat): HTMLElement {
    const { vehicle } = this.store;
    return h(
      'div',
      { class: 'group', attrs: { 'data-handles': `seat:${seat.id} exit:${seat.id}` } },
      h('h4', { text: `Seat ${seat.id}` }),
      this.f.check('Driver', () => seat.driver, (v) => (seat.driver = v)),
      this.f.vec3('Position', () => seat.position, (v) => (seat.position = v), `seat:${seat.id}`),
      this.f.vec3('Rotation (°)', () => seat.rotation, (v) => (seat.rotation = v)),
      this.f.vec3('Exit position', () => seat.exitPosition, (v) => (seat.exitPosition = v), `exit:${seat.id}`),
      this.f.text('pose', 'Pose (character animation slot)', () => seat.pose, (v) => (seat.pose = v)),
      h('button', {
        class: 'danger',
        text: 'Remove seat',
        on: {
          click: () => {
            this.store.commit(() => {
              vehicle.seats = vehicle.seats.filter((item) => item !== seat);
              for (const door of vehicle.doors) if (door.seat === seat.id) door.seat = undefined;
            }, 'panel');
            this.render();
          },
        },
      }),
    );
  }

  private doorGroup(door: Door): HTMLElement {
    const { vehicle } = this.store;
    const seatSelect = h('select', {}, h('option', { text: '(none)', attrs: { value: '' } }), ...vehicle.seats.map((seat) => h('option', { text: seat.id, attrs: { value: seat.id } })));
    seatSelect.value = door.seat ?? '';
    seatSelect.addEventListener('change', () => {
      this.store.commit(() => (door.seat = seatSelect.value === '' ? undefined : seatSelect.value), 'panel');
      this.render();
    });

    const entry =
      door.enterPosition === undefined
        ? h('button', { text: 'Place entry animation…', title: 'Adds the character start point near the door', on: { click: () => this.placeEntry(door) } })
        : h(
            'div',
            { class: 'group inner' },
            h('h4', { text: 'Entry animation' }),
            this.f.text('ea', 'Animation (clip or slot name)', () => door.enterAnimation, (v) => (door.enterAnimation = v)),
            this.f.fileField('eaf', 'Animation file (animation only)', () => door.enterAnimationFile ?? '', (v) => (door.enterAnimationFile = v === '' ? undefined : v), 'animations', /\.(glb|gltf|fbx)$/i, '.glb,.gltf,.bin,.fbx'),
            this.f.vec3('Character starts at', () => door.enterPosition ?? [0, 0, 0], (v) => (door.enterPosition = v), `enter:${door.id}`),
            this.f.number('er', 'Facing (°)', () => door.enterRotation, (v) => (door.enterRotation = v), { step: 5 }),
            h('div', { class: 'hint', text: 'The purple ghost is the character. Move it (W) and turn it (E) in the view. The model is the character that enters; only the animation is chosen here.' }),
            this.f.text('xa', 'Exit animation', () => door.exitAnimation, (v) => (door.exitAnimation = v)),
            this.f.fileField('xaf', 'Exit animation file (animation only)', () => door.exitAnimationFile ?? '', (v) => (door.exitAnimationFile = v === '' ? undefined : v), 'animations', /\.(glb|gltf|fbx)$/i, '.glb,.gltf,.bin,.fbx'),
          );

    return h(
      'div',
      { class: 'group', attrs: { 'data-handles': `hinge:${door.id} enter:${door.id}` } },
      h('h4', { text: `Door ${door.id}` }),
      this.f.fileField('dm', 'Door model', () => door.model ?? '', (v) => (door.model = v === '' ? undefined : v), 'models', /\.(glb|gltf)$/i, '.glb,.gltf,.bin,.png,.jpg,.jpeg,.webp'),
      this.f.text('dn', 'or part (mesh) of the vehicle', () => door.node ?? '', (v) => (door.node = v === '' ? undefined : v), 'meshes'),
      this.f.vec3('Hinge', () => door.hingePosition, (v) => (door.hingePosition = v), `hinge:${door.id}`),
      this.f.vec3('Hinge axis', () => door.hingeAxis, (v) => (door.hingeAxis = v)),
      this.f.number('oa', 'Open angle (°)', () => door.openAngle, (v) => (door.openAngle = v), { step: 5 }),
      this.f.number('ot', 'Open time (s)', () => door.openTime, (v) => (door.openTime = v), { min: 0.05, step: 0.05 }),
      h('label', { class: 'row' }, h('span', { text: 'Leads to seat' }), seatSelect),
      entry,
      h('button', {
        class: 'danger',
        text: 'Remove door',
        on: {
          click: () => {
            this.store.commit(() => (vehicle.doors = vehicle.doors.filter((item) => item !== door)), 'panel');
            this.render();
          },
        },
      }),
    );
  }

  private addSeat(): void {
    const { vehicle } = this.store;
    this.store.commit(() => {
      const index = vehicle.seats.length + 1;
      vehicle.seats.push({
        id: `seat-${index}`,
        driver: vehicle.seats.length === 0,
        position: [vehicle.seats.length === 0 ? -0.4 : 0.4, 0.6, 0],
        rotation: [0, 0, 0],
        exitPosition: [vehicle.seats.length === 0 ? -1.5 : 1.5, 0, 0],
        pose: 'drive',
      });
    }, 'panel');
    this.render();
  }

  private addDoor(): void {
    const { vehicle } = this.store;
    this.store.commit(() => {
      const left = vehicle.doors.length % 2 === 0;
      vehicle.doors.push({
        id: `door-${vehicle.doors.length + 1}`,
        hingePosition: [left ? -0.9 : 0.9, 0.7, -0.4],
        hingeAxis: [0, 1, 0],
        openAngle: 70,
        openTime: 0.4,
        seat: vehicle.seats[vehicle.doors.length]?.id ?? vehicle.seats[0]?.id,
        enterAnimation: 'enter-vehicle',
        enterRotation: 0,
        exitAnimation: 'exit-vehicle',
      });
    }, 'panel');
    this.render();
  }

  /** Puts the character start point just outside the door, facing the vehicle. */
  private placeEntry(door: Door): void {
    const [x, , z] = door.hingePosition;
    const left = x < 0;
    this.store.commit(() => {
      door.enterPosition = [round(x + (left ? -1.2 : 1.2)), 0, round(z)];
      door.enterRotation = left ? -90 : 90;
    }, 'panel');
    this.store.select(`enter:${door.id}`);
    this.render();
  }

  private autoDetectWheels(): void {
    this.store.commit(() => {
      for (const wheel of this.store.vehicle.wheels) {
        const hint = WHEEL_NAME_HINTS[wheel.position];
        const match = this.meshNames.find((name) => /wheel|tire|tyre|rim/i.test(name) && hint?.test(name));
        if (match !== undefined) wheel.node = match;
      }
    }, 'panel');
    this.render();
  }

  /** Makes the car a 2-door or 4-door: creates the doors, the seats they lead to and the entry spots. */
  private setDoorCount(count: 2 | 4): void {
    const { vehicle } = this.store;
    const specs = [
      { id: 'door-front-left', seat: 'driver', driver: true, side: -1, z: -0.4 },
      { id: 'door-front-right', seat: 'passenger', driver: false, side: 1, z: -0.4 },
      { id: 'door-rear-left', seat: 'rear-left', driver: false, side: -1, z: 0.9 },
      { id: 'door-rear-right', seat: 'rear-right', driver: false, side: 1, z: 0.9 },
    ] as const;
    this.store.commit(() => {
      specs.forEach((spec, index) => {
        const wanted = index < count;
        const door = vehicle.doors.find((item) => item.id === spec.id);
        if (!wanted) {
          vehicle.doors = vehicle.doors.filter((item) => item.id !== spec.id);
          vehicle.seats = vehicle.seats.filter((seat) => seat.id !== spec.seat || vehicle.doors.some((item) => item.seat === seat.id));
          return;
        }
        if (!vehicle.seats.some((seat) => seat.id === spec.seat)) {
          vehicle.seats.push({
            id: spec.seat,
            driver: spec.driver,
            position: [spec.side * 0.4, 0.6, spec.z],
            rotation: [0, 0, 0],
            exitPosition: [spec.side * 1.5, 0, spec.z],
            pose: 'drive',
          });
        }
        if (door !== undefined) return;
        vehicle.doors.push({
          id: spec.id,
          hingePosition: [spec.side * 0.9, 0.7, spec.z],
          hingeAxis: [0, 1, 0],
          openAngle: 70,
          openTime: 0.4,
          seat: spec.seat,
          enterAnimation: 'enter-vehicle',
          enterPosition: [spec.side * 2.1, 0, spec.z],
          enterRotation: -spec.side * 90,
          exitAnimation: 'exit-vehicle',
        });
      });
    }, 'panel');
    this.render();
  }

  /** Highlights the part of the panel that belongs to the point selected in the 3D view. */
  private highlightSelection(): void {
    const { selection } = this.store;
    let first: Element | null = null;
    for (const element of this.element.querySelectorAll('[data-handles]')) {
      const match = selection !== null && (element.getAttribute('data-handles') ?? '').split(' ').includes(selection);
      element.classList.toggle('selected', match);
      if (match && element.classList.contains('group') && first === null) first = element;
    }
    first?.scrollIntoView({ block: 'nearest' });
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
