import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { material, type FloorLevel, type Material, type Opening, type Wall } from '@nox/formats';
import { z } from 'zod';
import { insidePolygon, materialFromTextures, openingFits, syncRooms } from '@nox/building-editor/plan';
import { assetFile, FORMAT_FOLDERS, gameSource, writeAsset } from './assets';
import type { Project } from './project';

const side = z.enum(['north', 'south', 'east', 'west']).describe('north = -z, east = +x');
const xz = z.tuple([z.number(), z.number()]);

/** A short floor plan that `makeBuilding` turns into a building file. */
export const buildingPlan = z.strictObject({
  label: z.string().optional(),
  floors: z
    .array(
      z.strictObject({
        height: z.number().gt(1.5).optional(),
        rooms: z
          .array(
            z.strictObject({
              name: z.string().min(1),
              rect: z.tuple([z.number(), z.number(), z.number(), z.number()]).describe('[x0, z0, x1, z1] on the wall center lines, meters'),
              floor: z.string().optional().describe('floor material id'),
              walls: z.string().optional().describe('material id of the inner wall faces'),
              windows: z.union([z.enum(['auto', 'none']), z.array(side)]).optional(),
            }),
          )
          .min(1),
        doors: z
          .array(
            z.strictObject({
              between: z.tuple([z.string(), z.string()]).describe('two room names, or a room and "outside"'),
              side: side.optional(),
              width: z.number().gt(0).optional(),
              height: z.number().gt(0).optional(),
            }),
          )
          .optional(),
        stairs: z.array(z.strictObject({ start: xz, direction: z.number().optional(), width: z.number().gt(0).optional(), length: z.number().gt(0).optional() })).optional(),
        furniture: z
          .array(
            z.strictObject({
              item: z.string(),
              room: z.string(),
              against: side.optional(),
              along: z.number().min(0).max(1).optional(),
              at: xz.optional(),
              rotation: z.number().optional(),
            }),
          )
          .optional(),
      }),
    )
    .min(1),
  roof: z.union([z.literal('none'), z.strictObject({ type: z.enum(['flat', 'gable', 'hip', 'shed']).optional(), pitch: z.number().min(0).max(75).optional(), overhang: z.number().min(0).optional() })]).optional(),
  materials: z.record(z.string(), z.union([z.string(), material.partial()])).optional(),
  foundation: z.number().min(0).optional(),
  interior: z.boolean().optional(),
});
export type BuildingPlan = z.infer<typeof buildingPlan>;
type Side = z.infer<typeof side>;
type RoomPlan = BuildingPlan['floors'][number]['rooms'][number];
type DoorPlan = NonNullable<BuildingPlan['floors'][number]['doors']>[number];

const DEFAULT_MATERIALS: Record<string, Partial<Material>> = {
  exterior: { label: 'Exterior', color: '#d8cdbb', roughness: 0.9 },
  interior: { label: 'Interior', color: '#efebe2', roughness: 0.85 },
  floor: { label: 'Floor', color: '#9c7350', roughness: 0.6 },
  ceiling: { label: 'Ceiling', color: '#f7f6f2', roughness: 0.9 },
  roof: { label: 'Roof', color: '#7c3d2d', roughness: 0.8 },
  frame: { label: 'Frames', color: '#f4f4f0', roughness: 0.5 },
  foundation: { label: 'Foundation', color: '#8d8a84', roughness: 0.95 },
};

const EXTERIOR_THICKNESS = 0.25;
const INTERIOR_THICKNESS = 0.12;
const OUTSIDE = -1;
const r3 = (value: number): number => Math.round(value * 1000) / 1000 + 0;

/** A piece of wall between two corners of the plan, with the rooms on its two sides. */
interface Piece {
  axis: 'x' | 'z';
  /** The line: z for walls along x, x for walls along z. */
  line: number;
  a: number;
  b: number;
  /** Room index on the left / right side walking from a to b (-1: outside). */
  left: number;
  right: number;
}

/** A merged wall with the pieces it is made of (for placing doors and windows). */
interface WallRun {
  wall: Wall;
  pieces: Piece[];
}

function buildWalls(rooms: readonly RoomPlan[], ids: () => string, faces: (room: number) => string): WallRun[] {
  const rects = rooms.map((room) => {
    const [x0, z0, x1, z1] = room.rect;
    return [Math.min(x0, x1), Math.min(z0, z1), Math.max(x0, x1), Math.max(z0, z1)] as const;
  });
  rects.forEach(([x0, z0, x1, z1], index) => {
    if (x1 - x0 < 0.5 || z1 - z0 < 0.5) throw new Error(`Room "${rooms[index]?.name ?? index}" is smaller than 0.5 m.`);
  });
  const roomAt = (x: number, z: number): number => rects.findIndex(([x0, z0, x1, z1]) => x > x0 && x < x1 && z > z0 && z < z1);
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      const a = rects[i];
      const b = rects[j];
      if (a !== undefined && b !== undefined && a[0] < b[2] - 1e-3 && b[0] < a[2] - 1e-3 && a[1] < b[3] - 1e-3 && b[1] < a[3] - 1e-3) {
        throw new Error(`Rooms "${rooms[i]?.name}" and "${rooms[j]?.name}" overlap.`);
      }
    }
  }

  const runs: WallRun[] = [];
  for (const axis of ['x', 'z'] as const) {
    // Lines with room edges: z = const for walls along x, x = const for walls along z.
    const lines = new Set<number>();
    for (const [x0, z0, x1, z1] of rects) for (const value of axis === 'x' ? [z0, z1] : [x0, x1]) lines.add(r3(value));
    for (const line of [...lines].sort((p, q) => p - q)) {
      const cuts = new Set<number>();
      for (const [x0, z0, x1, z1] of rects) {
        const [low, high, edge0, edge1] = axis === 'x' ? [x0, x1, z0, z1] : [z0, z1, x0, x1];
        if (Math.abs(edge0 - line) < 1e-3 || Math.abs(edge1 - line) < 1e-3) {
          cuts.add(r3(low));
          cuts.add(r3(high));
        }
      }
      const sorted = [...cuts].sort((p, q) => p - q);
      let run: WallRun | null = null;
      for (let i = 0; i + 1 < sorted.length; i++) {
        const a = sorted[i] ?? 0;
        const b = sorted[i + 1] ?? 0;
        const mid = (a + b) / 2;
        // Rooms on both sides of the piece (a hair off the line).
        const [minus, plus] = axis === 'x' ? [roomAt(mid, line - 0.01), roomAt(mid, line + 0.01)] : [roomAt(line - 0.01, mid), roomAt(line + 0.01, mid)];
        if (minus === OUTSIDE && plus === OUTSIDE) {
          run = null;
          continue;
        }
        // Along +x the right side is +z; along +z the right side is -x.
        const piece: Piece = axis === 'x' ? { axis, line, a, b, left: minus, right: plus } : { axis, line, a, b, left: plus, right: minus };
        const exterior = piece.left === OUTSIDE || piece.right === OUTSIDE;
        const leftMaterial = piece.left === OUTSIDE ? 'exterior' : faces(piece.left);
        const rightMaterial = piece.right === OUTSIDE ? 'exterior' : faces(piece.right);
        const same = run !== null && run.wall.left === leftMaterial && run.wall.right === rightMaterial && (run.wall.thickness === EXTERIOR_THICKNESS) === exterior && Math.abs((axis === 'x' ? run.wall.end[0] : run.wall.end[1]) - a) < 1e-3;
        if (run !== null && same) {
          run.wall.end = axis === 'x' ? [r3(b), line] : [line, r3(b)];
          run.pieces.push(piece);
          continue;
        }
        run = {
          wall: {
            id: ids(),
            start: axis === 'x' ? [r3(a), line] : [line, r3(a)],
            end: axis === 'x' ? [r3(b), line] : [line, r3(b)],
            thickness: exterior ? EXTERIOR_THICKNESS : INTERIOR_THICKNESS,
            left: leftMaterial,
            right: rightMaterial,
            openings: [],
          },
          pieces: [piece],
        };
        runs.push(run);
      }
    }
  }
  return runs;
}

/** Side of a room a piece is on (for a room on its left or right). */
function sideOf(piece: Piece, room: number): Side {
  if (piece.axis === 'x') return piece.right === room ? 'north' : 'south';
  return piece.left === room ? 'west' : 'east';
}

function placeOpening(run: WallRun, piece: Piece, opening: Omit<Opening, 'offset'>, at = 0.5): boolean {
  const wallStart = piece.axis === 'x' ? run.wall.start[0] : run.wall.start[1];
  const offset = r3(piece.a + (piece.b - piece.a) * at - wallStart);
  if (!openingFits(run.wall, offset, opening.width + 0.3)) return false;
  if (offset - opening.width / 2 < piece.a - wallStart + 0.15 || offset + opening.width / 2 > piece.b - wallStart - 0.15) return false;
  run.wall.openings.push({ ...opening, offset });
  run.wall.openings.sort((p, q) => p.offset - q.offset);
  return true;
}

/**
 * Makes a `*.building.json` from a short floor plan: rooms as rectangles become walls (shared
 * walls once, outer walls thicker), the rooms the editor would find, doors (given, or one per
 * room to a neighbor plus a front door), windows on the outer walls, stairs, furniture against
 * walls and a roof over the top floor.
 */
export async function makeBuilding(project: Project, game: string, name: string, input: unknown): Promise<string> {
  const parsed = buildingPlan.safeParse(input);
  if (!parsed.success) throw new Error(`Invalid plan, nothing was written:\n${parsed.error.issues.map((issue) => `- ${issue.path.join('.') || '(plan)'}: ${issue.message}`).join('\n')}`);
  const plan = parsed.data;
  const folder = join(gameSource(project, game), FORMAT_FOLDERS.building);
  const files = existsSync(folder) ? readdirSync(folder) : [];
  const notes: string[] = [];

  // Materials: defaults, then the plan's (texture sets by name).
  const materials: Record<string, Partial<Material>> = { ...DEFAULT_MATERIALS };
  for (const [id, value] of Object.entries(plan.materials ?? {})) {
    if (typeof value !== 'string') {
      materials[id] = { ...(materials[id] ?? {}), ...value };
      continue;
    }
    const set = files.filter((file) => /\.(png|jpe?g|webp)$/i.test(file) && (file.startsWith(`${value}.`) || file.startsWith(`${value}-`) || file.startsWith(`${value}_`)));
    if (set.length === 0) throw new Error(`No texture set "${value}" in ${FORMAT_FOLDERS.building}/ (files like ${value}.png, ${value}-normal.png).`);
    const { material } = materialFromTextures(set);
    materials[id] = { label: value, color: '#ffffff', ...material, repeat: [0.5, 0.5] };
  }

  let wallCount = 0;
  const wallId = (): string => `w${++wallCount}`;
  let elevation = 0;
  const floors: FloorLevel[] = [];
  const furnitureCache = new Map<string, { footprint: [number, number] }>();

  plan.floors.forEach((floorPlan, levelIndex) => {
    const height = floorPlan.height ?? (levelIndex === 0 ? 2.8 : 2.7);
    const rooms = floorPlan.rooms;
    if (rooms.length === 0) throw new Error(`Floor ${levelIndex + 1} has no rooms.`);
    const index = (roomName: string): number => {
      if (roomName.toLowerCase() === 'outside') return OUTSIDE;
      const found = rooms.findIndex((room) => room.name.toLowerCase() === roomName.toLowerCase());
      if (found < 0) throw new Error(`Floor ${levelIndex + 1} has no room "${roomName}". Rooms: ${rooms.map((room) => room.name).join(', ')}.`);
      return found;
    };
    const runs = buildWalls(rooms, wallId, (room) => rooms[room]?.walls ?? 'interior');
    const pieces = runs.flatMap((run) => run.pieces.map((piece) => ({ run, piece })));
    const between = (a: number, b: number): { run: WallRun; piece: Piece }[] =>
      pieces.filter(({ piece }) => (piece.left === a && piece.right === b) || (piece.left === b && piece.right === a)).sort((p, q) => q.piece.b - q.piece.a - (p.piece.b - p.piece.a));

    // Doors.
    const doors: DoorPlan[] = floorPlan.doors ?? [];
    if (floorPlan.doors === undefined) {
      // Connect every room: a front door on the first room, then each room to the neighbor it
      // shares the longest wall with, growing from the rooms already reached.
      if (levelIndex === 0) doors.push({ between: [rooms[0]?.name ?? '', 'outside'] });
      const reached = new Set<number>([0]);
      while (reached.size < rooms.length) {
        let best: { from: number; to: number; length: number } | null = null;
        for (const { piece } of pieces) {
          for (const [from, to] of [[piece.left, piece.right], [piece.right, piece.left]] as const) {
            if (from === OUTSIDE || to === OUTSIDE || !reached.has(from) || reached.has(to)) continue;
            const length = piece.b - piece.a;
            if (length >= 1.1 && (best === null || length > best.length)) best = { from, to, length };
          }
        }
        if (best === null) {
          const lonely = rooms.map((room, i) => (reached.has(i) ? null : room.name)).filter((item) => item !== null);
          notes.push(`No door to ${lonely.join(', ')}: no shared wall of 1.1 m or more with the other rooms.`);
          break;
        }
        reached.add(best.to);
        doors.push({ between: [rooms[best.from]?.name ?? '', rooms[best.to]?.name ?? ''] });
      }
    }
    for (const door of doors) {
      const a = index(door.between[0]);
      const b = index(door.between[1]);
      let options = between(a, b);
      if (door.side !== undefined) {
        const room = a === OUTSIDE ? b : a;
        options = options.filter(({ piece }) => sideOf(piece, room) === door.side);
      }
      const opening = { type: 'door' as const, width: door.width ?? 0.9, height: door.height ?? 2.1, sill: 0, frame: 'frame', panes: [2, 1] as [number, number], openable: true, flip: false, hingeAtEnd: false };
      if (!options.some(({ run, piece }) => placeOpening(run, piece, opening))) {
        throw new Error(`No wall to put the door ${door.between.join(' ↔ ')} in${door.side === undefined ? '' : ` on the ${door.side} side`}: the rooms must share a wall of at least ${(opening.width + 0.6).toFixed(1)} m.`);
      }
    }

    // Windows on the outer walls.
    let windows = 0;
    rooms.forEach((room, roomIndex) => {
      const mode = room.windows ?? 'auto';
      if (mode === 'none') return;
      const small = /bath|toilet|wc|shower|laundry|pantry|closet|storage/i.test(room.name);
      const window = small
        ? { type: 'window' as const, width: 0.7, height: 0.6, sill: 1.5, panes: [1, 1] as [number, number], frame: 'frame', openable: true, flip: false, hingeAtEnd: false }
        : { type: 'window' as const, width: 1.2, height: 1.3, sill: 0.85, panes: [2, 1] as [number, number], frame: 'frame', openable: true, flip: false, hingeAtEnd: false };
      for (const { run, piece } of between(roomIndex, OUTSIDE)) {
        const side = sideOf(piece, roomIndex);
        if (Array.isArray(mode) && !mode.includes(side)) continue;
        const length = piece.b - piece.a;
        const count = Array.isArray(mode) ? 1 : small ? (length >= 1.5 ? 1 : 0) : Math.min(Math.floor(length / 2.6), 3);
        for (let i = 0; i < count; i++) if (placeOpening(run, piece, window, (i + 0.5) / count)) windows += 1;
      }
    });

    const level: FloorLevel = {
      elevation,
      height,
      walls: runs.map((run) => run.wall),
      rooms: [],
      furniture: [],
      stairs: (floorPlan.stairs ?? []).map((item) => ({ start: item.start, direction: item.direction ?? 0, width: item.width ?? 1, length: item.length ?? Math.round(height * 1.55 * 100) / 100, material: 'floor' })),
      roofs: [],
      floorMaterial: 'floor',
      ceilingMaterial: 'ceiling',
      ceiling: true,
    };
    // Rooms as the editor finds them, named after the plan.
    let roomCount = 0;
    syncRooms(level, () => `room-${levelIndex + 1}-${++roomCount}`);
    for (const room of level.rooms) {
      const owner = rooms.find((item) => {
        const [x0, z0, x1, z1] = item.rect;
        return insidePolygon([(x0 + x1) / 2, (z0 + z1) / 2], room.points);
      });
      if (owner === undefined) continue;
      room.name = owner.name;
      room.id = `${owner.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}${levelIndex === 0 ? '' : `-${levelIndex + 1}`}`;
      if (owner.floor !== undefined) room.floor = owner.floor;
    }

    // Furniture.
    for (const item of floorPlan.furniture ?? []) {
      let data = furnitureCache.get(item.item);
      if (data === undefined) {
        const file = join(folder, `${item.item}.furniture.json`);
        if (!existsSync(file)) throw new Error(`No furniture "${item.item}" (${FORMAT_FOLDERS.building}/${item.item}.furniture.json). Make it with make_furniture.`);
        const json = JSON.parse(readFileSync(file, 'utf8')) as { footprint?: [number, number] };
        data = { footprint: json.footprint ?? [1, 1] };
        furnitureCache.set(item.item, data);
      }
      const room = rooms[index(item.room)];
      if (room === undefined) continue;
      const [x0, z0, x1, z1] = room.rect;
      const [w, d] = data.footprint;
      const along = item.along ?? 0.5;
      const inset = INTERIOR_THICKNESS / 2 + d / 2 + 0.03;
      let position: [number, number];
      let rotation = item.rotation ?? 0;
      if (item.at !== undefined) position = item.at;
      else if (item.against === 'north') [position, rotation] = [[x0 + w / 2 + (x1 - x0 - w) * along, z0 + inset], item.rotation ?? 0];
      else if (item.against === 'south') [position, rotation] = [[x0 + w / 2 + (x1 - x0 - w) * along, z1 - inset], item.rotation ?? 180];
      else if (item.against === 'west') [position, rotation] = [[x0 + inset, z0 + w / 2 + (z1 - z0 - w) * along], item.rotation ?? 90];
      else if (item.against === 'east') [position, rotation] = [[x1 - inset, z0 + w / 2 + (z1 - z0 - w) * along], item.rotation ?? 270];
      else position = [(x0 + x1) / 2, (z0 + z1) / 2];
      level.furniture.push({ item: item.item, position: [r3(position[0]), 0, r3(position[1])], rotation });
    }

    notes.push(`Floor ${levelIndex + 1}: ${level.walls.length} walls, ${level.rooms.length} rooms, ${doors.length} doors${doors.length === 0 ? '' : ` (${doors.map((door) => door.between.join('↔')).join(', ')})`}, ${windows} windows${level.furniture.length > 0 ? `, ${level.furniture.length} furniture` : ''}.`);
    floors.push(level);
    elevation = r3(elevation + height);
  });

  // Roof over the top floor.
  const top = floors.at(-1);
  if (top !== undefined && plan.roof !== 'none') {
    const xs = top.walls.flatMap((wall) => [wall.start[0], wall.end[0]]);
    const zs = top.walls.flatMap((wall) => [wall.start[1], wall.end[1]]);
    const min: [number, number] = [r3(Math.min(...xs) - EXTERIOR_THICKNESS / 2), r3(Math.min(...zs) - EXTERIOR_THICKNESS / 2)];
    const max: [number, number] = [r3(Math.max(...xs) + EXTERIOR_THICKNESS / 2), r3(Math.max(...zs) + EXTERIOR_THICKNESS / 2)];
    const roof = plan.roof ?? {};
    top.roofs.push({ type: roof.type ?? 'gable', min, max, pitch: roof.pitch ?? 30, overhang: roof.overhang ?? 0.4, ridge: max[0] - min[0] >= max[1] - min[1] ? 'x' : 'z', material: 'roof', gable: 'exterior' });
  }

  const value = {
    format: 'nox.building',
    version: 1,
    name: plan.label ?? name.replace(/-/g, ' ').replace(/^./, (letter) => letter.toUpperCase()),
    interior: plan.interior ?? true,
    foundation: plan.foundation ?? 0.15,
    foundationMaterial: 'foundation',
    materials,
    floors,
  };
  const written = await writeAsset(project, game, assetFile(project, game, 'building', name), value);
  return [`Wrote ${written}.`, ...notes, `Use it: a scene object with the "building" component, properties { "file": "${name}" }. Fine-tune in /editor/building or with edit_asset (walls[id=w3].openings…).`].join('\n');
}
