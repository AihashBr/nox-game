import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseFormat } from '@nox/formats';
import { editAsset, listAssets, readAsset } from './assets';
import { applyEdits, parsePath } from './edit';
import { inspectModel } from './gltf';
import { makeBuilding } from './make-building';
import { makeCharacter, slotFor } from './make-character';
import { addFurnitureZones, makeFurniture } from './make-furniture';
import { makeVehicle } from './make-vehicle';
import { describeWorld, editWorld, loadWorldFiles } from './make-world';
import { decodePng, encodePng } from './png';
import { projectPaths } from './paths';
import { Project } from './project';

const paths = projectPaths();

/** A throwaway repository with one game holding copies of the demo models. */
let root = '';
let project: Project;
const demo = (path: string): string => join(paths.root, 'games', 'car-demo', 'src', 'game', path);
const game = (path: string): string => join(root, 'games', 'test', 'src', 'game', path);
const json = (path: string): unknown => JSON.parse(readFileSync(game(path), 'utf8'));

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'nox-tools-'));
  writeFileSync(join(root, 'package.json'), JSON.stringify({ workspaces: ['games/*'] }));
  mkdirSync(join(root, 'games', 'test', 'src', 'game', 'scenes', 'main'), { recursive: true });
  writeFileSync(join(root, 'games', 'test', 'package.json'), '{"name":"@nox/game-test"}');
  writeFileSync(game('scenes/main/index.json'), JSON.stringify({ objects: [] }));
  for (const folder of ['vehicles', 'characters', 'buildings', 'worlds']) mkdirSync(game(folder), { recursive: true });
  copyFileSync(demo('vehicles/demo-car.glb'), game('vehicles/demo-car.glb'));
  for (const file of ['mannequin.glb', 'mannequin-idle.glb', 'mannequin-walk.glb', 'mannequin-rifle-aim.glb']) copyFileSync(demo(`characters/${file}`), game(`characters/${file}`));
  for (const file of ['sofa.glb', 'sofa.furniture.json', 'brick.png', 'brick-normal.png']) copyFileSync(demo(`buildings/${file}`), game(`buildings/${file}`));
  project = new Project(root);
});

afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('edits by path', () => {
  const document = { objects: [{ name: 'Player', position: [0, 0, 0] }, { name: 'Crate', position: [1, 0, 0] }], water: { level: 0 } };

  it('parses keys, indexes and selectors', () => {
    expect(parsePath('objects[name=Player].position[1]')).toEqual([
      { kind: 'key', key: 'objects' },
      { kind: 'match', field: 'name', value: 'Player' },
      { kind: 'key', key: 'position' },
      { kind: 'index', index: 1 },
    ]);
  });

  it('sets, merges, adds and removes', () => {
    const { document: result, changes } = applyEdits(document, [
      { op: 'set', path: 'objects[name=Player].position', value: [5, 0, 2] },
      { op: 'merge', path: 'water', value: { enabled: true } },
      { op: 'add', path: 'objects', value: { name: 'Tree' }, index: 0 },
      { op: 'remove', path: 'objects[name=Crate]' },
      { op: 'set', path: 'objects[-1].scale', value: 2 },
    ]);
    expect(result).toEqual({ objects: [{ name: 'Tree' }, { name: 'Player', position: [5, 0, 2], scale: 2 }], water: { level: 0, enabled: true } });
    expect(changes).toHaveLength(5);
    expect(document.objects).toHaveLength(2);
  });

  it('says what is there when a path is wrong', () => {
    expect(() => applyEdits(document, [{ op: 'set', path: 'objects[name=Bob].position', value: 1 }])).toThrow(/Values of "name": Player, Crate/);
  });
});

describe('models', () => {
  it('reads sizes, nodes, bones and clips', () => {
    const car = inspectModel(game('vehicles/demo-car.glb'));
    expect(car.size[2]).toBeCloseTo(4.2, 1);
    expect(car.nodes.some((node) => node.name === 'wheel_front_left')).toBe(true);
    expect(inspectModel(game('characters/mannequin.glb')).bones).toContain('RightHand');
    expect(inspectModel(game('characters/mannequin-walk.glb')).clips[0]?.name).toBe('walk');
  });

  it('maps clip names to slots', () => {
    expect(slotFor('Walking Backwards')).toBe('walk-backward');
    expect(slotFor('Rifle_Run_Left')).toBe('run-left');
    expect(slotFor('Crouch Idle')).toBe('crouch-idle');
    expect(slotFor('Jumping Down')).toBe('jump');
    expect(slotFor('Falling Idle')).toBe('fall');
    expect(slotFor('Dying')).toBe('death');
    expect(slotFor('Wave')).toBeNull();
  });

  it('writes and reads PNG images', () => {
    const rgba = new Uint8Array(4 * 3 * 4).map((_v, i) => (i * 37) % 256);
    const image = decodePng(encodePng(4, 3, rgba));
    expect([image.width, image.height]).toEqual([4, 3]);
    expect([...image.rgba]).toEqual([...rgba]);
  });
});

describe('making editor files', () => {
  it('makes a vehicle with the wheels of the model', async () => {
    const text = await makeVehicle(project, 'test', 'car', { model: 'demo-car.glb', enterable: true });
    expect(text).toMatch(/front-left = wheel_front_left/);
    const parsed = parseFormat('vehicle', json('vehicles/car.vehicle.json'));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const front = parsed.value.wheels.find((wheel) => wheel.position === 'front-left');
    expect(front?.offset[0]).toBeLessThan(0);
    expect(front?.offset[2]).toBeLessThan(0);
    expect(front?.steering).toBe(true);
    expect(parsed.value.seats[0]?.driver).toBe(true);
  });

  it('makes a character with its clips in slots and weapon sets', async () => {
    await makeCharacter(project, 'test', 'hero', { model: 'mannequin.glb', animations: ['mannequin-idle.glb', 'mannequin-walk.glb', 'mannequin-rifle-aim.glb'], role: 'player' });
    const parsed = parseFormat('character', json('characters/hero.character.json'));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.animations.idle?.file).toBe('mannequin-idle.glb');
    expect(parsed.value.animations['walk-forward']?.file).toBe('mannequin-walk.glb');
    expect(parsed.value.stances['rifle']?.animations.aim?.file).toBe('mannequin-rifle-aim.glb');
    expect(parsed.value.height).toBeCloseTo(1.82, 1);
  });

  it('makes furniture from a model', async () => {
    await makeFurniture(project, 'test', 'couch', { model: 'sofa.glb' });
    const parsed = parseFormat('furniture', json('buildings/couch.furniture.json'));
    expect(parsed.ok && parsed.value.category).toBe('seating');
  });

  it('adds interaction areas and solid shapes to furniture', async () => {
    const text = await makeFurniture(project, 'test', 'reading-sofa', { model: 'sofa.glb', zones: 'auto', colliders: 'round' });
    expect(text).toContain('interactions/sit.interaction.ts');
    await addFurnitureZones(project, 'test', 'reading-sofa', [{ preset: 'front', action: 'read', label: 'Read', data: { book: 'diary' } }]);
    const parsed = parseFormat('furniture', json('buildings/reading-sofa.furniture.json'));
    if (!parsed.ok) throw new Error('invalid furniture');
    expect(parsed.value.colliders[0]?.shape).toBe('cylinder');
    expect(parsed.value.interactions.map((zone) => zone.id)).toEqual(['sit', 'read']);
    expect(parsed.value.interactions[0]?.anchor?.position[1]).toBeGreaterThan(0.2);
    expect(parsed.value.interactions[1]?.data['book']).toBe('diary');
  });

  it('makes a building from rooms, with shared walls, doors, windows and a roof', async () => {
    const text = await makeBuilding(project, 'test', 'house', {
      materials: { exterior: 'brick' },
      floors: [
        {
          rooms: [
            { name: 'Living', rect: [-5, -4, 1, 4] },
            { name: 'Kitchen', rect: [1, -4, 5, 0] },
            { name: 'Bath', rect: [1, 0, 5, 4] },
          ],
          furniture: [{ item: 'sofa', room: 'Living', against: 'west' }],
        },
      ],
    });
    expect(text).toMatch(/3 rooms, 3 doors/);
    const parsed = parseFormat('building', json('buildings/house.building.json'));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const level = parsed.value.floors[0];
    expect(level?.rooms.map((room) => room.name).sort()).toEqual(['Bath', 'Kitchen', 'Living']);
    // The wall between kitchen and bath is made once, thinner than the outer walls.
    const inner = level?.walls.filter((wall) => wall.start[1] === 0 && wall.end[1] === 0) ?? [];
    expect(inner).toHaveLength(1);
    expect(inner[0]?.thickness).toBeLessThan(0.2);
    expect(level?.walls.flatMap((wall) => wall.openings).filter((opening) => opening.type === 'door')).toHaveLength(3);
    expect(parsed.value.materials['exterior']?.normalMap).toBe('brick-normal.png');
    expect(level?.furniture[0]?.rotation).toBe(90);
    expect(level?.roofs).toHaveLength(1);
  });

  it('rejects a bad plan with the reason', async () => {
    await expect(makeBuilding(project, 'test', 'bad', { floors: [{ rooms: [{ name: 'A', rect: [0, 0, 4, 4] }, { name: 'B', rect: [2, 2, 6, 6] }] }] })).rejects.toThrow(/overlap/);
    await expect(makeBuilding(project, 'test', 'bad', { floors: [{ rooms: [] }] })).rejects.toThrow(/Invalid plan/);
  });

  it('makes and edits a world', async () => {
    const text = await editWorld(
      project,
      'test',
      'land',
      [
        { op: 'hills', height: 20, scale: 40 },
        { op: 'layer', id: 'grass', color: '#557733' },
        { op: 'layer', id: 'rock', color: '#777777', auto: { slope: [15, 90] } },
        { op: 'auto_paint' },
        { op: 'plateau', rect: [-10, -10, 10, 10], height: 5 },
        { op: 'water', enabled: true, level: 1, preset: 'sea', waveHeight: 0.5 },
        { op: 'sky', preset: 'overcast' },
      ],
      { size: 128, resolution: 65 },
    );
    expect(text).toMatch(/Saved games\/test\/src\/game\/worlds\/land\.world\.json/);
    for (const file of ['land.r16', 'land-splat-1.png']) expect(existsSync(game(`worlds/${file}`))).toBe(true);
    const world = loadWorldFiles(project, 'test', 'land');
    expect(world.field.heightAt(0, 0)).toBeCloseTo(5, 1);
    expect(world.world.terrain.layers.map((layer) => layer.id)).toEqual(['grass', 'rock']);
    expect(world.world.water).toMatchObject({ level: 1, waveLength: 20, waveHeight: 0.5 });
    expect(world.world.clouds.coverage).toBeGreaterThan(0.7);
    expect(describeWorld(world, { map: true, cells: 4 })).toMatch(/strongest layer per cell \(A = grass, B = rock\)/);
    await expect(editWorld(project, 'test', 'land', [{ op: 'sculpt', mode: 'raise', at: [0, 0] }])).rejects.toThrow(/radius/);
  });

  it('edits a scene by path, checked against the game code', async () => {
    await expect(editAsset(project, 'test', 'scenes/main/index.json', [{ op: 'add', path: 'objects', value: { type: 'tank' } }])).rejects.toThrow(/unknown object type "tank"/);
    expect(readAsset(project, 'test', 'vehicles/car.vehicle.json', 'wheels[position=rear-left].handbrake')).toBe('true\n');
    expect(listAssets(project, 'test')).toMatch(/vehicle \(1\): car/);
  });
});
