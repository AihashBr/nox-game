import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  animationKey,
  attachmentKeyframes,
  attachmentVisible,
  compactScene,
  findAnimation,
  formats,
  jsonSchema,
  noOffset,
  parseAnimationKey,
  parseFormat,
  removeKeyframe,
  resolveAnimation,
  sampleKeyframes,
  setKeyframe,
  stringifyJson,
  type FormatName,
} from './index';

const wheels = [
  { position: 'front-left', offset: [-0.8, 0.35, -1.3], steering: true, drive: false },
  { position: 'front-right', offset: [0.8, 0.35, -1.3], steering: true, drive: false },
  { position: 'rear-left', offset: [-0.8, 0.35, 1.3], steering: false, drive: true },
  { position: 'rear-right', offset: [0.8, 0.35, 1.3], steering: false, drive: true },
];

describe('scene format', () => {
  it('fills in defaults', () => {
    const result = parseFormat('scene', { objects: [{ type: 'car' }] });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.camera).toEqual({ position: [0, 5, 10], lookAt: [0, 0, 0], fov: 60 });
    expect(result.value.objects[0]).toMatchObject({ type: 'car', properties: {}, components: [], children: [] });
  });

  it('reports readable paths, including nested children', () => {
    const result = parseFormat('scene', {
      objects: [{ type: 'car', children: [{ type: 'wheel', position: [1, 2] }] }],
      background: 'blue',
      extra: true,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const paths = result.issues.map((issue) => issue.path);
    expect(paths).toContain('objects[0].children[0].position');
    expect(paths).toContain('background');
    expect(paths).toContain('(root)'); // unknown key "extra"
  });

  it('compacts and pretty-prints like a hand-written file', () => {
    const result = parseFormat('scene', {
      objects: [{ type: 'crate', name: 'crate', rotation: [0, 0, 0], components: [{ type: 'spin' }] }],
    });
    if (!result.ok) throw new Error('unexpected');
    const text = stringifyJson(compactScene(result.value));
    expect(text).toContain('"camera": { "position": [0, 5, 10], "lookAt": [0, 0, 0], "fov": 60 }');
    expect(text).toContain('{ "type": "spin" }');
    expect(text).not.toContain('"rotation"');
    expect(text).not.toContain('"name"');
    expect(text.endsWith('}\n')).toBe(true);
    expect(JSON.parse(text)).toEqual(compactScene(result.value));
  });
});

describe('vehicle format', () => {
  const base = { format: 'nox.vehicle', version: 1, name: 'Van', model: 'van.glb', wheels };

  it('accepts a 4-wheel vehicle', () => {
    expect(parseFormat('vehicle', base).ok).toBe(true);
  });

  it('rejects duplicated wheels and enterable vehicles without a driver seat', () => {
    const result = parseFormat('vehicle', {
      ...base,
      enterable: true,
      wheels: [...wheels.slice(0, 3), { ...wheels[0] }],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.map((issue) => issue.message)).toEqual(
      expect.arrayContaining(['each wheel position must appear once', 'an enterable vehicle needs a driver seat']),
    );
  });
});

describe('vehicle entry animation', () => {
  const seats = [{ id: 'driver', driver: true, position: [-0.4, 0.5, 0], exitPosition: [-1.5, 0, 0] }];
  const door = { id: 'door-left', hingePosition: [-0.9, 0.5, -0.3], seat: 'driver' };
  const base = { format: 'nox.vehicle', version: 1, name: 'Van', model: 'van.glb', wheels };

  it('needs a start position for the enter animation when a door leads to a seat', () => {
    const result = parseFormat('vehicle', { ...base, enterable: true, seats, doors: [door] });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.map((issue) => issue.path)).toContain('doors[0].enterPosition');
  });

  it('accepts a placed entry animation and defaults its direction', () => {
    const result = parseFormat('vehicle', {
      ...base,
      enterable: true,
      seats,
      doors: [{ ...door, enterPosition: [-1.6, 0, -0.3] }],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.doors[0]?.enterRotation).toBe(0);
  });

  it('has defaults for deformation and sound, and rejects out-of-range values', () => {
    const result = parseFormat('vehicle', base);
    expect(result.ok && result.value.deformation).toBe(0.5);
    expect(result.ok && result.value.sound).toEqual({ volume: 0.8, idlePitch: 0.6, maxPitch: 2 });
    expect(parseFormat('vehicle', { ...base, deformation: 1.5 }).ok).toBe(false);
    expect(result.ok && [result.value.modelOffset, result.value.modelRotation]).toEqual([[0, 0, 0], [0, 0, 0]]);
  });

  it('does not require entry data when the vehicle is not enterable', () => {
    expect(parseFormat('vehicle', { ...base, doors: [{ id: 'door-left', hingePosition: [-0.9, 0.5, -0.3] }] }).ok).toBe(true);
  });
});

describe('part models', () => {
  const base = { format: 'nox.vehicle', version: 1, name: 'Van', model: 'body.glb', wheels };

  it('accepts a separate model per wheel and door', () => {
    const result = parseFormat('vehicle', {
      ...base,
      wheels: wheels.map((item) => ({ ...item, model: 'wheel.glb' })),
      doors: [{ id: 'door-left', hingePosition: [-0.9, 0.5, -0.3], model: 'door.glb' }],
    });
    expect(result.ok).toBe(true);
  });

  it('gives characters a model transform', () => {
    const result = parseFormat('character', {
      format: 'nox.character',
      version: 1,
      name: 'Hero',
      role: 'player',
      model: 'hero-tpose.glb',
    });
    expect(result.ok && [result.value.modelOffset, result.value.modelRotation]).toEqual([[0, 0, 0], [0, 0, 0]]);
  });
});

describe('character format', () => {
  it('requires the npc section for NPCs', () => {
    const result = parseFormat('character', { format: 'nox.character', version: 1, name: 'Guard', model: 'g.glb' });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues[0]?.path).toBe('npc');
  });

  it('accepts animation slots and per-animation attachment keyframes', () => {
    const result = parseFormat('character', {
      format: 'nox.character',
      version: 1,
      name: 'Hero',
      role: 'player',
      model: 'hero.glb',
      animations: { idle: { file: 'idle.glb' }, shoot: { file: 'shoot.glb', loop: false } },
      attachments: [
        {
          id: 'axe',
          model: 'axe.glb',
          bone: 'RightHand',
          perAnimation: { melee: { keyframes: [{ time: 0.2, rotation: [0, 0, 45] }] } },
        },
      ],
    });
    expect(result.ok).toBe(true);
  });
});

describe('building format', () => {
  const base = { format: 'nox.building', version: 1, name: 'House' };

  it('rejects unknown materials', () => {
    const result = parseFormat('building', { ...base, floors: [{ walls: [{ id: 'w1', start: [0, 0], end: [4, 0], left: 'brick' }] }] });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues[0]).toEqual({ path: 'floors[0].walls[0].left', message: 'unknown material "brick"' });
  });

  it('fills in defaults for rooms, furniture, stairs and roofs', () => {
    const result = parseFormat('building', {
      ...base,
      materials: { tiles: { map: 'tiles.png', normalMap: 'tiles-normal.png', repeat: [2, 2] } },
      floors: [
        {
          walls: [{ id: 'w1', start: [0, 0], end: [4, 0], openings: [{ type: 'door', offset: 2, width: 0.9, height: 2.1 }] }],
          rooms: [{ id: 'r1', points: [[0, 0], [4, 0], [4, 3]], floor: 'tiles' }],
          furniture: [{ item: 'sofa', position: [1, 0, 1] }],
          stairs: [{ start: [1, 1] }],
          roofs: [{ min: [0, 0], max: [4, 3] }],
        },
      ],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const [level] = result.value.floors;
    expect(result.value.interior).toBe(true);
    expect(result.value.materials.tiles?.normalScale).toEqual([1, 1]);
    expect(level?.roofs[0]?.type).toBe('gable');
    expect(level?.furniture[0]?.rotation).toBe(0);
    expect(level?.walls[0]?.openings[0]?.panes).toEqual([2, 1]);
  });

  it('checks that openings fit in their wall and wall ids are unique', () => {
    const result = parseFormat('building', {
      ...base,
      floors: [
        { walls: [{ id: 'w1', start: [0, 0], end: [2, 0], openings: [{ type: 'window', offset: 1.8, width: 1, height: 1, sill: 2.5 }] }] },
        { walls: [{ id: 'w1', start: [0, 0], end: [2, 0] }] },
      ],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.map((issue) => issue.path)).toEqual([
      'floors[0].walls[0].openings[0].offset',
      'floors[0].walls[0].openings[0].height',
      'floors[1].walls[0].id',
    ]);
  });
});

describe('furniture format', () => {
  it('accepts a lamp with a light', () => {
    const result = parseFormat('furniture', { format: 'nox.furniture', version: 1, name: 'Lamp', model: 'lamp.glb', category: 'lighting', light: {} });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.light?.distance).toBe(6);
    expect(result.value.placement).toBe('floor');
    expect(result.value.colliders).toEqual([]);
    expect(result.value.interactions).toEqual([]);
  });

  it('fills in colliders and interaction zones, and checks their ids and actions', () => {
    const base = { format: 'nox.furniture', version: 1, name: 'Shelf', model: 'shelf.glb' };
    const good = parseFormat('furniture', {
      ...base,
      colliders: [{ shape: 'cylinder', size: [0.6, 1, 0] }],
      interactions: [{ id: 'read', action: 'read-book', label: 'Read', shape: 'round', anchor: { position: [0, 0, 0.6] }, data: { book: 'diary' } }],
    });
    expect(good.ok).toBe(true);
    if (!good.ok) return;
    expect(good.value.colliders[0]?.position).toEqual([0, 0.5, 0]);
    const zone = good.value.interactions[0];
    expect(zone?.trigger).toBe('press');
    expect(zone?.facing).toBe(180);
    expect(zone?.anchor?.rotation).toBe(0);

    const bad = parseFormat('furniture', {
      ...base,
      interactions: [
        { id: 'use', action: 'Read Book' },
        { id: 'use', action: 'sit' },
      ],
    });
    expect(bad.ok).toBe(false);
    if (bad.ok) return;
    expect(bad.issues.map((issue) => issue.path).sort()).toEqual(['interactions[0].action', 'interactions[1].id']);
  });
});

describe('world format', () => {
  it('fills in the terrain, sky and time defaults', () => {
    const result = parseFormat('world', { format: 'nox.world', version: 1, name: 'Island' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.terrain.resolution).toBe(257);
    expect(result.value.terrain.layers).toEqual([]);
    expect(result.value.clouds.coverage).toBe(0.45);
    expect(result.value.time.fixed).toBe(false);
    expect(result.value.water.enabled).toBe(false);
  });

  it('checks resolutions, layer references and the scatter file', () => {
    const result = parseFormat('world', {
      format: 'nox.world',
      version: 1,
      name: 'Island',
      terrain: { resolution: 300, layers: [{ id: 'grass', name: 'Grass' }, { id: 'grass', name: 'Grass 2' }] },
      foliage: [{ id: 'tuft', name: 'Tuft', model: 'tuft.glb', count: 3, layers: ['sand'] }],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.map((issue) => issue.path)).toEqual(expect.arrayContaining(['terrain.resolution']));
    const valid = parseFormat('world', {
      format: 'nox.world',
      version: 1,
      name: 'Island',
      terrain: { layers: [{ id: 'grass', name: 'Grass' }, { id: 'grass', name: 'Grass 2' }] },
      foliage: [{ id: 'tuft', name: 'Tuft', model: 'tuft.glb', count: 3, layers: ['sand'] }],
    });
    expect(valid.ok).toBe(false);
    if (valid.ok) return;
    expect(valid.issues.map((issue) => issue.path)).toEqual(['terrain.layers[1].id', 'foliage[0].layers[0]', 'scatter']);
  });
});

describe('JSON schemas', () => {
  it.each(Object.keys(formats) as FormatName[])('schemas/%s.schema.json is up to date', (name) => {
    const file = new URL(`../schemas/${name}.schema.json`, import.meta.url);
    const onDisk: unknown = JSON.parse(readFileSync(file, 'utf8'));
    // If this fails, run `npm run schemas` and commit the result.
    expect(onDisk).toEqual(jsonSchema(name));
  });
});

describe('keyframes', () => {
  it('interpolates each channel between the keyframes that set it', () => {
    const keys = [
      { time: 0, position: [0, 0, 0] as [number, number, number] },
      { time: 1, position: [2, 0, 0] as [number, number, number], rotation: [0, 90, 0] as [number, number, number] },
    ];
    expect(sampleKeyframes(keys, 0.5)).toEqual({ position: [1, 0, 0], rotation: [0, 90, 0], scale: [1, 1, 1] });
    expect(sampleKeyframes(keys, -1).position).toEqual([0, 0, 0]);
    expect(sampleKeyframes(keys, 5).position).toEqual([2, 0, 0]);
    expect(sampleKeyframes([], 0.3)).toEqual(noOffset());
  });

  it('merges a keyframe set at the same time and keeps them sorted', () => {
    let keys = setKeyframe([], { time: 0.5, position: [1, 1, 1] });
    keys = setKeyframe(keys, { time: 0.2, scale: [2, 2, 2] });
    keys = setKeyframe(keys, { time: 0.501, rotation: [0, 0, 10] });
    expect(keys).toEqual([
      { time: 0.2, scale: [2, 2, 2] },
      { time: 0.5, position: [1, 1, 1], rotation: [0, 0, 10] },
    ]);
    expect(removeKeyframe(keys, 0.2)).toHaveLength(1);
  });
});

describe('character animation sets', () => {
  const hero = parseFormat('character', {
    format: 'nox.character',
    version: 1,
    name: 'Hero',
    role: 'player',
    model: 'hero.glb',
    animations: { idle: { file: 'idle.glb' }, 'walk-forward': { file: 'walk.glb' } },
    stances: { rifle: { animations: { idle: { file: 'rifle-idle.glb', modelKeyframes: [{ time: 0, position: [0, -0.1, 0] }] } } } },
    attachments: [
      { id: 'rifle', model: 'rifle.glb', bone: 'RightHand', stance: 'rifle', perAnimation: { 'rifle/idle': { keyframes: [{ time: 0, rotation: [0, 0, 5] }] }, death: { visible: false } } },
    ],
  });

  it('uses the weapon set and falls back to the unarmed animations', () => {
    expect(hero.ok).toBe(true);
    if (!hero.ok) return;
    expect(resolveAnimation(hero.value, 'rifle', 'idle')?.animation.file).toBe('rifle-idle.glb');
    expect(resolveAnimation(hero.value, 'rifle', 'walk-forward')?.ref).toEqual({ set: null, name: 'walk-forward' });
    expect(resolveAnimation(hero.value, null, 'jump')).toBeNull();
    expect(findAnimation(hero.value, parseAnimationKey('rifle/idle'))?.modelKeyframes).toHaveLength(1);
  });

  it('gives items per-animation keyframes and visibility', () => {
    if (!hero.ok) return;
    const [rifle] = hero.value.attachments;
    if (rifle === undefined) throw new Error('missing rifle');
    expect(attachmentKeyframes(rifle, { set: 'rifle', name: 'idle' })).toHaveLength(1);
    expect(attachmentVisible(rifle, { set: null, name: 'death' })).toBe(false);
    expect(attachmentVisible(rifle, null)).toBe(true);
    expect(animationKey({ set: 'rifle', name: 'aim' })).toBe('rifle/aim');
  });

  it('rejects "unarmed" as a set name', () => {
    const result = parseFormat('character', { format: 'nox.character', version: 1, name: 'A', role: 'player', model: 'a.glb', stances: { unarmed: {} } });
    expect(result.ok).toBe(false);
  });
});
