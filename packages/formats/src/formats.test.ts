import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { compactScene, formats, jsonSchema, parseFormat, stringifyJson, type FormatName } from './index';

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
  it('rejects unknown materials', () => {
    const result = parseFormat('building', {
      format: 'nox.building',
      version: 1,
      name: 'House',
      floors: [{ walls: [{ id: 'w1', start: [0, 0], end: [4, 0], outside: 'brick' }] }],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues[0]).toEqual({ path: 'floors[0].walls[0].outside', message: 'unknown material "brick"' });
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
