import { describe, expect, it } from 'vitest';
import { areaAt, enclosedAreas, mapSlotOf, materialFromTextures, materialIdFrom, openingFits, polygonArea, projectOnWall, snapToGrid, syncRooms } from './plan';

const wall = (start: [number, number], end: [number, number]) => ({ id: 'w', start, end, thickness: 0.2, openings: [] });

describe('rooms from walls', () => {
  const square = [wall([0, 0], [4, 0]), wall([4, 0], [4, 3]), wall([4, 3], [0, 3]), wall([0, 3], [0, 0])];

  it('finds the area enclosed by four walls', () => {
    const areas = enclosedAreas(square);
    expect(areas).toHaveLength(1);
    expect(polygonArea(areas[0] ?? [])).toBeCloseTo(12);
  });

  it('splits an area with a wall that ends on other walls (T junctions)', () => {
    const walls = [...square, wall([2, 0], [2, 3])];
    expect(enclosedAreas(walls)).toHaveLength(2);
    expect(polygonArea(areaAt(walls, [1, 1]) ?? [])).toBeCloseTo(6);
    expect(polygonArea(areaAt(walls, [3, 1]) ?? [])).toBeCloseTo(6);
    expect(areaAt(walls, [5, 1])).toBeNull();
  });

  it('ignores walls sticking into a room and works whatever the drawing direction', () => {
    const reversed = square.map((item) => wall(item.end, item.start));
    const walls = [...reversed, wall([2, 0], [2, 1.5]), wall([10, 10], [12, 10])];
    const area = areaAt(walls, [1, 2]);
    expect(polygonArea(area ?? [])).toBeCloseTo(12);
    expect(area).toHaveLength(4);
  });

  it('finds crossing walls', () => {
    const walls = [...square, wall([-1, 1.5], [5, 1.5])];
    expect(enclosedAreas(walls)).toHaveLength(2);
  });
});

describe('plan helpers', () => {
  it('snaps to the grid', () => {
    expect(snapToGrid([0.13, -0.38], 0.25)).toEqual([0.25, -0.5]);
  });

  it('measures along and across a wall (right side positive)', () => {
    const { along, across } = projectOnWall(wall([0, 0], [4, 0]), [1, 1]);
    expect(along).toBeCloseTo(1);
    expect(across).toBeCloseTo(1);
  });

  it('checks that an opening fits', () => {
    const item = { ...wall([0, 0], [4, 0]), openings: [{ type: 'door' as const, offset: 1, width: 0.9, height: 2, sill: 0, openable: true, flip: false, hingeAtEnd: false, panes: [2, 1] as [number, number] }] };
    expect(openingFits(item, 3, 1)).toBe(true);
    expect(openingFits(item, 1.6, 1)).toBe(false);
    expect(openingFits(item, 3.8, 1)).toBe(false);
    expect(openingFits(item, 1.2, 0.9, 0)).toBe(true);
  });
});

describe('texture sets', () => {
  it('recognizes maps by file name', () => {
    expect(mapSlotOf('Bricks_Normal_GL.png')).toBe('normalMap');
    expect(mapSlotOf('oak_rough.jpg')).toBe('roughnessMap');
    expect(mapSlotOf('tiles-ARM.png')).toBe('ormMap');
    expect(mapSlotOf('tiles_ao.png')).toBe('aoMap');
    expect(mapSlotOf('wood_basecolor.png')).toBe('map');
    expect(mapSlotOf('wood_disp.png')).toBe('bumpMap');
    expect(mapSlotOf('something.png')).toBeNull();
  });

  it('builds a material from a texture set', () => {
    const { material } = materialFromTextures(['brick_diff_2k.jpg', 'brick_nor_dx_2k.jpg', 'brick_rough_2k.jpg', 'brick_ao_2k.jpg']);
    expect(material).toMatchObject({ map: 'brick_diff_2k.jpg', normalMap: 'brick_nor_dx_2k.jpg', normalScale: [1, -1], roughnessMap: 'brick_rough_2k.jpg', aoMap: 'brick_ao_2k.jpg', roughness: 1 });
    expect(materialIdFrom(['red-brick_diff_2k.jpg', 'red-brick_nor_2k.jpg'])).toBe('red-brick');
  });
});

describe('syncRooms', () => {
  const level = (walls: ReturnType<typeof wall>[], rooms: { id: string; name: string; points: [number, number][]; floor?: string }[] = []) => ({
    elevation: 0,
    height: 2.8,
    walls,
    rooms,
    furniture: [],
    stairs: [],
    roofs: [],
    ceiling: true,
  });
  const square = [wall([0, 0], [4, 0]), wall([4, 0], [4, 3]), wall([4, 3], [0, 3]), wall([0, 3], [0, 0])];
  let next = 0;
  const makeId = () => `r${++next}`;

  it('creates a room in a closed area and splits it with a new wall, keeping its floor', () => {
    const item = level(square);
    expect(syncRooms(item, makeId)).toBe(true);
    expect(item.rooms).toHaveLength(1);
    const first = item.rooms[0];
    if (first === undefined) return;
    first.floor = 'tiles';
    item.walls.push(wall([2, 0], [2, 3]));
    syncRooms(item, makeId);
    expect(item.rooms).toHaveLength(2);
    expect(item.rooms.map((room) => room.floor)).toEqual(['tiles', 'tiles']);
    expect(syncRooms(item, makeId)).toBe(false);
    item.walls.pop();
    syncRooms(item, makeId);
    expect(item.rooms).toHaveLength(1);
  });

  it('keeps floors drawn without walls', () => {
    const item = level(square, [{ id: 'terrace', name: '', points: [[5, 0], [7, 0], [7, 2], [5, 2]] }]);
    syncRooms(item, makeId);
    expect(item.rooms.map((room) => room.id)).toContain('terrace');
    expect(item.rooms).toHaveLength(2);
  });
});
