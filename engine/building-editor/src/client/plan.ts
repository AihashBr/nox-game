import type { FloorLevel, Material, Room, Wall } from '@nox/formats';

/** A point on the floor plan: `[x, z]` meters. */
export type Point = [number, number];

const EPSILON = 1e-6;

export function snapToGrid(point: readonly [number, number], grid: number): Point {
  return [Math.round(point[0] / grid) * grid, Math.round(point[1] / grid) * grid].map((value) => Math.round(value * 1000) / 1000 + 0) as Point;
}

export function distance(a: readonly [number, number], b: readonly [number, number]): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

/** The nearest wall end within `radius`, or null. */
export function nearestEnd(walls: readonly Wall[], point: readonly [number, number], radius: number): Point | null {
  let best: Point | null = null;
  let bestDistance = radius;
  for (const wall of walls) {
    for (const end of [wall.start, wall.end]) {
      const d = distance(end, point);
      if (d <= bestDistance) {
        best = [end[0], end[1]];
        bestDistance = d;
      }
    }
  }
  return best;
}

/** Keeps the direction from `from` to `to` at a multiple of 45°, the same length. */
export function constrainAngle(from: readonly [number, number], to: readonly [number, number], grid: number): Point {
  const dx = to[0] - from[0];
  const dz = to[1] - from[1];
  const angle = Math.round(Math.atan2(dz, dx) / (Math.PI / 4)) * (Math.PI / 4);
  const length = Math.round(Math.hypot(dx, dz) / grid) * grid;
  return [round(from[0] + Math.cos(angle) * length), round(from[1] + Math.sin(angle) * length)];
}

export function round(value: number): number {
  return Math.round(value * 1000) / 1000 + 0;
}

/** Where a point falls along a wall: distance from the start (not clamped) and from the line. */
export function projectOnWall(wall: Pick<Wall, 'start' | 'end'>, point: readonly [number, number]): { along: number; across: number } {
  const dx = wall.end[0] - wall.start[0];
  const dz = wall.end[1] - wall.start[1];
  const length = Math.hypot(dx, dz) || 1;
  const px = point[0] - wall.start[0];
  const pz = point[1] - wall.start[1];
  // `across` is positive on the wall's right side.
  return { along: (px * dx + pz * dz) / length, across: (px * -dz + pz * dx) / length };
}

/** The wall nearest to a point (within `radius` of its line, between its ends), or -1. */
export function nearestWall(walls: readonly Wall[], point: readonly [number, number], radius: number): number {
  let best = -1;
  let bestDistance = radius;
  walls.forEach((wall, index) => {
    const { along, across } = projectOnWall(wall, point);
    const length = distance(wall.start, wall.end);
    if (along < -0.05 || along > length + 0.05) return;
    if (Math.abs(across) <= bestDistance) {
      best = index;
      bestDistance = Math.abs(across);
    }
  });
  return best;
}

/** Whether `[a, b]` along a wall is free of its other openings (ignoring `skip`). */
export function openingFits(wall: Wall, offset: number, width: number, skip = -1): boolean {
  const length = distance(wall.start, wall.end);
  if (offset - width / 2 < 0.05 - EPSILON || offset + width / 2 > length - 0.05 + EPSILON) return false;
  return wall.openings.every((other, index) => index === skip || Math.abs(other.offset - offset) >= (other.width + width) / 2 + 0.05 - EPSILON);
}

/** Signed area (shoelace) on the plan; positive when the points turn from +X towards +Z. */
export function signedArea(points: readonly (readonly [number, number])[]): number {
  let area = 0;
  points.forEach((point, index) => {
    const next = points[(index + 1) % points.length];
    if (next !== undefined) area += point[0] * next[1] - next[0] * point[1];
  });
  return area / 2;
}

export function polygonArea(points: readonly (readonly [number, number])[]): number {
  return Math.abs(signedArea(points));
}

export function centroid(points: readonly (readonly [number, number])[]): Point {
  let x = 0;
  let z = 0;
  for (const [px, pz] of points) {
    x += px;
    z += pz;
  }
  return [x / Math.max(points.length, 1), z / Math.max(points.length, 1)];
}

export function insidePolygon(point: readonly [number, number], polygon: readonly (readonly [number, number])[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i];
    const b = polygon[j];
    if (a === undefined || b === undefined) continue;
    if (a[1] > point[1] !== b[1] > point[1] && point[0] < ((b[0] - a[0]) * (point[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

// --- Rooms from walls -----------------------------------------------------------------------------

interface Node {
  readonly point: Point;
  /** Neighbor node ids, sorted by angle. */
  readonly edges: number[];
}

/**
 * The walls as a planar graph: every crossing and every end lying on another wall becomes a node,
 * so the closed areas between walls are the graph's faces.
 */
function wallGraph(walls: readonly Pick<Wall, 'start' | 'end'>[]): Node[] {
  const nodes: Node[] = [];
  const ids = new Map<string, number>();
  const nodeId = (point: Point): number => {
    const key = `${Math.round(point[0] * 200)},${Math.round(point[1] * 200)}`;
    let id = ids.get(key);
    if (id === undefined) {
      id = nodes.length;
      nodes.push({ point, edges: [] });
      ids.set(key, id);
    }
    return id;
  };

  for (const [index, wall] of walls.entries()) {
    const cuts = new Set<number>([0, 1]);
    const dx = wall.end[0] - wall.start[0];
    const dz = wall.end[1] - wall.start[1];
    for (const [otherIndex, other] of walls.entries()) {
      if (otherIndex === index) continue;
      const ox = other.end[0] - other.start[0];
      const oz = other.end[1] - other.start[1];
      const denominator = dx * oz - dz * ox;
      const sx = other.start[0] - wall.start[0];
      const sz = other.start[1] - wall.start[1];
      if (Math.abs(denominator) < EPSILON) continue;
      const t = (sx * oz - sz * ox) / denominator;
      const u = (sx * dz - sz * dx) / denominator;
      if (t > -0.01 && t < 1.01 && u > -0.01 && u < 1.01) cuts.add(Math.min(Math.max(t, 0), 1));
    }
    const sorted = [...cuts].sort((a, b) => a - b);
    for (let i = 0; i + 1 < sorted.length; i++) {
      const t0 = sorted[i] ?? 0;
      const t1 = sorted[i + 1] ?? 1;
      if ((t1 - t0) * Math.hypot(dx, dz) < 0.01) continue;
      const a = nodeId([round(wall.start[0] + dx * t0), round(wall.start[1] + dz * t0)]);
      const b = nodeId([round(wall.start[0] + dx * t1), round(wall.start[1] + dz * t1)]);
      if (a === b) continue;
      const from = nodes[a];
      const to = nodes[b];
      if (from === undefined || to === undefined || from.edges.includes(b)) continue;
      from.edges.push(b);
      to.edges.push(a);
    }
  }
  for (const node of nodes) {
    const angle = (id: number): number => {
      const other = nodes[id]?.point ?? node.point;
      return Math.atan2(other[1] - node.point[1], other[0] - node.point[0]);
    };
    node.edges.sort((a, b) => angle(a) - angle(b));
  }
  return nodes;
}

/** Every closed area enclosed by walls (the bounded faces of the wall graph). */
export function enclosedAreas(walls: readonly Pick<Wall, 'start' | 'end'>[]): Point[][] {
  const nodes = wallGraph(walls);
  const visited = new Set<string>();
  const faces: Point[][] = [];
  nodes.forEach((node, start) => {
    for (const first of node.edges) {
      if (visited.has(`${start}>${first}`)) continue;
      const face: Point[] = [];
      let from = start;
      let to = first;
      for (let guard = 0; guard < 10000; guard++) {
        visited.add(`${from}>${to}`);
        face.push(nodes[from]?.point ?? [0, 0]);
        const edges = nodes[to]?.edges ?? [];
        // Turn as far right as possible: the edge just before the way back, in angle order.
        const back = edges.indexOf(from);
        const next = edges[(back - 1 + edges.length) % edges.length];
        if (next === undefined) break;
        from = to;
        to = next;
        if (from === start && to === first) break;
      }
      const clean = removeSpikes(face);
      // Bounded faces come out turning one way, the outside of each group of walls the other.
      if (clean.length >= 3 && signedArea(clean) > EPSILON) faces.push(clean);
    }
  });
  return faces;
}

/** Removes back-and-forth spikes (walls sticking into a room) and repeated points. */
function removeSpikes(points: Point[]): Point[] {
  const result = [...points];
  let changed = true;
  while (changed && result.length >= 3) {
    changed = false;
    for (let i = 0; i < result.length; i++) {
      const previous = result[(i - 1 + result.length) % result.length];
      const next = result[(i + 1) % result.length];
      const here = result[i];
      if (previous === undefined || next === undefined || here === undefined) continue;
      if (distance(previous, next) < 1e-3 || distance(previous, here) < 1e-3) {
        result.splice(i, distance(previous, next) < 1e-3 ? 2 : 1);
        changed = true;
        break;
      }
      // Collinear middle point: drop it.
      const cross = (here[0] - previous[0]) * (next[1] - here[1]) - (here[1] - previous[1]) * (next[0] - here[0]);
      if (Math.abs(cross) < 1e-6) {
        result.splice(i, 1);
        changed = true;
        break;
      }
    }
  }
  return result;
}

/** The smallest area enclosed by walls that contains the point, or null. */
export function areaAt(walls: readonly Pick<Wall, 'start' | 'end'>[], point: readonly [number, number]): Point[] | null {
  let best: Point[] | null = null;
  for (const face of enclosedAreas(walls)) {
    if (!insidePolygon(point, face)) continue;
    if (best === null || polygonArea(face) < polygonArea(best)) best = face;
  }
  return best;
}

/** Whether two polygons have the same points (in any order and direction). */
export function samePolygon(a: readonly (readonly [number, number])[], b: readonly (readonly [number, number])[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((point) => b.some((other) => distance(point, other) < 1e-3));
}

/** The index of the room of a level containing the point, or -1. */
export function roomAt(level: FloorLevel, point: readonly [number, number]): number {
  let best = -1;
  let bestArea = Infinity;
  level.rooms.forEach((room, index) => {
    const area = polygonArea(room.points);
    if (insidePolygon(point, room.points) && area < bestArea) {
      best = index;
      bestArea = area;
    }
  });
  return best;
}

/** A point inside a polygon (its centroid when that is inside, else a sample). */
export function interiorPoint(points: readonly (readonly [number, number])[]): Point {
  const center = centroid(points);
  if (insidePolygon(center, points)) return center;
  const xs = points.map((point) => point[0]);
  const zs = points.map((point) => point[1]);
  const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
  for (let i = 1; i < 20; i++) {
    for (let j = 1; j < 20; j++) {
      const candidate: Point = [x0 + ((x1 - x0) * i) / 20, z0 + ((z1 - z0) * j) / 20];
      if (insidePolygon(candidate, points)) return candidate;
    }
  }
  return center;
}

/**
 * Makes the rooms of a level follow its walls, like a build mode: every area enclosed by walls
 * becomes a room. A room split by a new wall gives its floor and ceiling to both parts; rooms
 * merged by removing a wall become one; rooms not related to any enclosed area (a floor drawn
 * without walls, e.g. a terrace) stay as they are. Returns whether anything changed.
 */
export function syncRooms(level: FloorLevel, makeId: () => string): boolean {
  const areas = enclosedAreas(level.walls);
  const old = level.rooms;
  const taken = new Set<Room>();
  const result: Room[] = [];
  for (const area of areas) {
    const same = old.find((room) => samePolygon(room.points, area));
    if (same !== undefined && !taken.has(same)) {
      taken.add(same);
      result.push(same);
      continue;
    }
    const inner = interiorPoint(area);
    const owner = old.find((room) => insidePolygon(inner, room.points)) ?? old.find((room) => insidePolygon(interiorPoint(room.points), area));
    const room: Room = { id: owner !== undefined && !taken.has(owner) ? owner.id : makeId(), name: owner?.name ?? '', points: area };
    if (owner?.floor !== undefined) room.floor = owner.floor;
    if (owner?.ceiling !== undefined) room.ceiling = owner.ceiling;
    if (owner !== undefined) taken.add(owner);
    result.push(room);
  }
  for (const room of old) {
    if (taken.has(room)) continue;
    const related = areas.some((area) => insidePolygon(interiorPoint(area), room.points) || insidePolygon(interiorPoint(room.points), area));
    if (!related) result.push(room);
  }
  const changed = JSON.stringify(result) !== JSON.stringify(old);
  if (changed) level.rooms = result;
  return changed;
}

/** Whether a wall segment lies on an existing wall (same line, inside it). */
export function wallExists(walls: readonly Wall[], a: readonly [number, number], b: readonly [number, number]): boolean {
  return walls.some((wall) => {
    const first = projectOnWall(wall, a);
    const second = projectOnWall(wall, b);
    const length = distance(wall.start, wall.end);
    const on = (p: { along: number; across: number }): boolean => Math.abs(p.across) < 0.01 && p.along > -0.01 && p.along < length + 0.01;
    return on(first) && on(second);
  });
}

/** A wall id not used on any level: `w1`, `w2`… */
export function newWallId(levels: readonly FloorLevel[], prefix = 'w'): string {
  const used = new Set(levels.flatMap((level) => [...level.walls.map((wall) => wall.id), ...level.rooms.map((room) => room.id)]));
  for (let i = 1; ; i++) if (!used.has(`${prefix}${i}`)) return `${prefix}${i}`;
}

// --- Texture sets ------------------------------------------------------------------------------------

export type MapSlot = 'map' | 'normalMap' | 'roughnessMap' | 'metalnessMap' | 'aoMap' | 'ormMap' | 'bumpMap' | 'emissiveMap';

/** Words in texture file names, as exported by common PBR tools and libraries. */
const SLOT_WORDS: readonly [MapSlot, RegExp][] = [
  ['ormMap', /(^|[^a-z])(orm|arm|occlusionroughnessmetal(lic|ness)?)([^a-z]|$)/],
  ['normalMap', /(^|[^a-z])(normal|normals|nor|nrm|nml|norm|normalgl|normaldx|nor_gl|nor_dx)([^a-z]|$)/],
  ['roughnessMap', /(^|[^a-z])(roughness|rough|rgh)([^a-z]|$)/],
  ['metalnessMap', /(^|[^a-z])(metalness|metallic|metal|mtl)([^a-z]|$)/],
  ['aoMap', /(^|[^a-z])(ao|ambientocclusion|ambient_occlusion|occlusion|occ)([^a-z]|$)/],
  ['bumpMap', /(^|[^a-z])(height|disp|displacement|bump)([^a-z]|$)/],
  ['emissiveMap', /(^|[^a-z])(emissive|emission|emit|glow)([^a-z]|$)/],
  ['map', /(^|[^a-z])(basecolor|base_color|albedo|diffuse|diff|color|col)([^a-z]|$)/],
];

/** Which map a texture file is, from its name (`brick_normal_gl.png` → normalMap), or null. */
export function mapSlotOf(fileName: string): MapSlot | null {
  const name = fileName.toLowerCase().replace(/\.[a-z0-9]+$/, '');
  for (const [slot, pattern] of SLOT_WORDS) if (pattern.test(name)) return slot;
  return null;
}

/**
 * A material from a set of texture files: each file goes to the map its name says; a file
 * without a known word becomes the color map. DirectX normal maps (`_dx`) get their green flipped;
 * roughness and metalness are set to 1 so their maps work fully.
 */
export function materialFromTextures(files: readonly string[]): { material: Partial<Material>; unknown: string[] } {
  const material: Partial<Material> = {};
  const unknown: string[] = [];
  for (const file of files) {
    const slot = mapSlotOf(file);
    if (slot === null) {
      if (material.map === undefined) material.map = file;
      else unknown.push(file);
      continue;
    }
    if (material[slot] !== undefined) {
      unknown.push(file);
      continue;
    }
    material[slot] = file;
    if (slot === 'normalMap' && /(^|[^a-z])dx([^a-z]|$)|directx/i.test(file.replace(/\.[a-z0-9]+$/i, ''))) material.normalScale = [1, -1];
  }
  if (material.roughnessMap !== undefined || material.ormMap !== undefined) material.roughness = 1;
  if (material.metalnessMap !== undefined || material.ormMap !== undefined) material.metalness = 1;
  if (material.emissiveMap !== undefined) material.emissive = '#ffffff';
  if (material.bumpMap !== undefined) material.bumpScale = 2;
  return { material, unknown };
}

/** A material id from file names: their common start, e.g. `oak-floor` from oak-floor_color.png… */
export function materialIdFrom(files: readonly string[]): string {
  const names = files.map((file) => file.toLowerCase().replace(/\.[a-z0-9]+$/, ''));
  let prefix = names[0] ?? 'material';
  for (const name of names) while (!name.startsWith(prefix)) prefix = prefix.slice(0, -1);
  const id = prefix
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-(\d+k|\d+x\d+)$/, '');
  return id === '' ? 'material' : id;
}
