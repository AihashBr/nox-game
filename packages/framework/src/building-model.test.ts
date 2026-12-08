import { parseFormat, type Building } from '@nox/formats';
import { Mesh } from 'three';
import { describe, expect, it } from 'vitest';
import { Assets } from './assets';
import { BuildingKit, buildingPartOf, insidePolygon, stairsFootprint, wallAngle } from './building-model';

function house(extra: Record<string, unknown> = {}): Building {
  const result = parseFormat('building', {
    format: 'nox.building',
    version: 1,
    name: 'Test house',
    materials: { brick: { color: '#aa5533' } },
    floors: [
      {
        walls: [
          { id: 'a', start: [0, 0], end: [4, 0], right: 'brick', openings: [{ type: 'door', offset: 2, width: 0.9, height: 2.1 }] },
          { id: 'b', start: [4, 0], end: [4, 3], openings: [{ type: 'window', offset: 1.5, width: 1.2, height: 1.2, sill: 0.9 }] },
          { id: 'c', start: [4, 3], end: [0, 3] },
          { id: 'd', start: [0, 3], end: [0, 0] },
        ],
        rooms: [{ id: 'r', points: [[0, 0], [4, 0], [4, 3], [0, 3]] }],
        stairs: [{ start: [1, 2.5], direction: 0, length: 2 }],
        roofs: [{ type: 'hip', min: [0, 0], max: [4, 3] }],
      },
      { elevation: 2.8, rooms: [{ id: 'r2', points: [[0, 0], [4, 0], [4, 3], [0, 3]] }] },
    ],
    ...extra,
  });
  if (!result.ok) throw new Error(JSON.stringify(result.issues));
  return result.value;
}

const build = (data: Building) => new BuildingKit(new Assets()).build(data, '/src/game/buildings/', () => undefined);

describe('BuildingKit', () => {
  it('builds walls, rooms, stairs, roofs and a door per level', () => {
    const model = build(house());
    const [ground, upper] = model.levels;
    expect(ground?.walls).toHaveLength(4);
    expect(ground?.rooms).toHaveLength(1);
    expect(ground?.ceilings).toHaveLength(1);
    expect(ground?.stairs).toHaveLength(1);
    expect(ground?.roofs).toHaveLength(1);
    expect(upper?.group.position.y).toBe(2.8);
    expect(model.doors).toHaveLength(1);
    expect(model.doors[0]?.openable).toBe(true);
    const wallMesh = ground?.walls[0]?.children.find((child) => child instanceof Mesh);
    expect(buildingPartOf(wallMesh ?? null)).toEqual({ kind: 'wall', level: 0, index: 0 });
  });

  it('cuts a hole in the floor above the stairs', () => {
    const triangles = (data: Building): number => {
      const mesh = build(data).levels[1]?.rooms[0];
      return (mesh?.geometry.getAttribute('position').count ?? 0) / 3;
    };
    const withStairs = house();
    const without = structuredClone(withStairs);
    without.floors[0]?.stairs.splice(0);
    expect(triangles(withStairs)).toBeGreaterThan(triangles(without));
  });

  it('keeps doors shut and leaves rooms out when there is no interior', () => {
    const model = build(house({ interior: false }));
    expect(model.levels[0]?.rooms).toHaveLength(0);
    expect(model.doors[0]?.openable).toBe(false);
  });

  it('turns walls so local +X runs from start to end', () => {
    expect(wallAngle({ start: [0, 0], end: [1, 0] })).toBeCloseTo(0);
    expect(wallAngle({ start: [0, 0], end: [0, -1] })).toBeCloseTo(Math.PI / 2);
  });

  it('finds the stairs footprint on the plan', () => {
    const footprint = stairsFootprint({ start: [0, 0], direction: 0, width: 1, length: 2 });
    expect(footprint[2]?.[1]).toBeCloseTo(-2);
    expect(insidePolygon([0, -1], footprint)).toBe(true);
    expect(insidePolygon([0, 1], footprint)).toBe(false);
  });
});
