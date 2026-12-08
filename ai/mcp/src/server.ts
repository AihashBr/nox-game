import { readFileSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { describeIssues, formats, jsonSchema, parseFormat, propertyValue, type FormatName } from '@nox/formats';
import {
  describeModel,
  describeWorld,
  editAsset,
  editWorld,
  gameFile,
  inspectModel,
  listAssets,
  loadWorldFiles,
  makeBuilding,
  makeCharacter,
  addFurnitureZones,
  makeFurniture,
  makeVehicle,
  Project,
  readAsset,
} from '@nox/cli';

const project = new Project();
const guide = readFileSync(new URL('../GUIDE.md', import.meta.url), 'utf8');

type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean };

function text(value: unknown): ToolResult {
  return { content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }] };
}

/** Runs a tool body, turning thrown errors into tool errors the model can read and fix. */
async function tool(body: () => unknown): Promise<ToolResult> {
  try {
    return text(await body());
  } catch (error: unknown) {
    return { ...text(error instanceof Error ? error.message : String(error)), isError: true };
  }
}

const name = z.string().describe('kebab-case name, e.g. "fire-truck"');
const game = z.string().describe('Game folder name in games/, e.g. "car-demo"');
const properties = z
  .record(z.string(), propertyValue)
  .describe('Default property values: string, number, boolean or number[]');
const formatNames = Object.keys(formats) as [FormatName, ...FormatName[]];

const server = new McpServer({ name: 'nox', version: '0.1.0' });

server.registerTool(
  'nox_guide',
  {
    title: 'Nox guide',
    description:
      'How the nox-game repository and the Nox framework work: layout, APIs, file conventions and the recommended ' +
      'workflow for creating games. Read this first.',
    annotations: { readOnlyHint: true },
  },
  () => tool(() => guide),
);

server.registerTool(
  'list_games',
  { description: 'Lists the games in games/.', annotations: { readOnlyHint: true } },
  () => tool(() => project.listGames()),
);

server.registerTool(
  'describe_game',
  {
    description:
      'Object types (with their files and default properties), components (with default properties) and scenes ' +
      'of a game. Use it instead of reading every source file.',
    inputSchema: { game },
    annotations: { readOnlyHint: true },
  },
  ({ game }) => tool(() => project.describe(game)),
);

server.registerTool(
  'read_scene',
  {
    description: 'Returns the JSON of src/game/scenes/<scene>/index.json.',
    inputSchema: { game, scene: name },
    annotations: { readOnlyHint: true },
  },
  ({ game, scene }) => tool(() => project.readSceneText(game, scene)),
);

server.registerTool(
  'write_scene',
  {
    description:
      'Validates a whole scene (format, object types, components and property types) and writes it. Nothing is ' +
      'written if there is any problem; the error lists every problem with its path. Creates the scene if needed. ' +
      'See get_format_schema("scene") for the format.',
    inputSchema: {
      game,
      scene: name,
      content: z.record(z.string(), z.unknown()).describe('The scene JSON object'),
    },
    annotations: { destructiveHint: true, idempotentHint: true },
  },
  ({ game, scene, content }) => tool(async () => ({ written: await project.writeScene(game, scene, content) })),
);

server.registerTool(
  'check_game',
  {
    description: 'Validates every scene of a game (or of all games) against the game code. Run it after changes.',
    inputSchema: { game: game.optional() },
    annotations: { readOnlyHint: true },
  },
  ({ game }) =>
    tool(async () => {
      const results = await project.check(game);
      const failures = results.filter((result) => result.issues.length > 0);
      if (failures.length === 0) return `All ${results.length} scene(s) are valid.`;
      return failures.map((result) => `${result.file}\n${describeIssues(result.issues)}`).join('\n\n');
    }),
);

server.registerTool(
  'create_game',
  {
    description: 'Creates games/<name> from the template (ground, sun, a movable player) and links it with npm.',
    inputSchema: { name },
  },
  ({ name }) => tool(() => ({ created: project.createGame(name), run: `npm run dev -w @nox/game-${name}` })),
);

server.registerTool(
  'create_object',
  {
    description:
      'Creates an object type: objects/<name>/<name>.object.ts (properties + placeholder render), and optionally ' +
      '<name>.behavior.ts (start/update/end) and <name>.ui.ts (HTML). Then edit the generated files.',
    inputSchema: {
      game,
      name,
      description: z.string().optional().describe('One sentence describing the object'),
      properties: properties.optional(),
      behavior: z.boolean().default(true),
      ui: z.boolean().default(false),
    },
  },
  ({ game, name, description, properties, behavior, ui }) =>
    tool(() => ({
      created: project.createObject(game, name, {
        behavior,
        ui,
        ...(description === undefined ? {} : { description }),
        ...(properties === undefined ? {} : { properties }),
      }),
    })),
);

server.registerTool(
  'create_component',
  {
    description: 'Creates components/<name>/<name>.component.ts with the given default properties.',
    inputSchema: { game, name, description: z.string().optional(), properties: properties.optional() },
  },
  ({ game, name, description, properties }) =>
    tool(() => ({
      created: project.createComponent(game, name, {
        ...(description === undefined ? {} : { description }),
        ...(properties === undefined ? {} : { properties }),
      }),
    })),
);

server.registerTool(
  'create_scene',
  { description: 'Creates an empty scene.', inputSchema: { game, scene: name } },
  ({ game, scene }) => tool(async () => ({ created: await project.createScene(game, scene) })),
);

server.registerTool(
  'get_format_schema',
  {
    description:
      'JSON Schema of a file format: scene, character (*.character.json), vehicle (*.vehicle.json), ' +
      'building (*.building.json), furniture (*.furniture.json), world (*.world.json) or route (*.route.json).',
    inputSchema: { format: z.enum(formatNames) },
    annotations: { readOnlyHint: true },
  },
  ({ format }) => tool(() => jsonSchema(format)),
);

server.registerTool(
  'validate_asset',
  {
    description:
      'Validates an asset file (scene index.json, *.character.json, *.vehicle.json, *.building.json, *.furniture.json, *.world.json, *.route.json) ' +
      'and returns its problems, or the file with defaults filled in when valid.',
    inputSchema: { path: z.string().describe('Path relative to the repository root') },
    annotations: { readOnlyHint: true },
  },
  ({ path }) =>
    tool(() => {
      const file = resolve(project.paths.root, path);
      const inside = relative(project.paths.root, file);
      if (inside.startsWith('..') || isAbsolute(inside)) throw new Error('The path must be inside the repository.');
      const format: FormatName | undefined = file.endsWith('index.json')
        ? 'scene'
        : formatNames.find((candidate) => file.endsWith(`.${candidate}.json`));
      if (format === undefined) throw new Error('Unknown file type. Expected index.json or *.<format>.json.');
      const result = parseFormat(format, JSON.parse(readFileSync(file, 'utf8')));
      return result.ok ? { valid: true, format, value: result.value } : `Invalid ${format}:\n${describeIssues(result.issues)}`;
    }),
);

// --- Assets: what the editors make, in few tokens ------------------------------------------------

const file = z.string().describe('Path relative to the game\'s src/game/, e.g. "vehicles/car.vehicle.json" or "scenes/main/index.json"');
const point = z.tuple([z.number(), z.number()]);

server.registerTool(
  'list_assets',
  {
    description:
      'What a game has, folder by folder in a few lines: editor files by format (vehicles, characters, buildings, furniture, worlds), ' +
      'models (animation-only ones marked), texture sets, sounds, objects, components and scenes. Start here.',
    inputSchema: { game },
    annotations: { readOnlyHint: true },
  },
  ({ game }) => tool(() => listAssets(project, game)),
);

server.registerTool(
  'inspect_model',
  {
    description:
      'Reads a glTF/GLB model without opening it: size in meters (and a hint when it is in centimeters), bottom center, ' +
      'meshes and triangles, materials, bones, animation clips with durations, and the nodes with their centers and sizes. ' +
      'Use it to place, scale or configure a model.',
    inputSchema: { game, file, maxNodes: z.number().int().min(0).max(300).optional().describe('Nodes to list (default 40)') },
    annotations: { readOnlyHint: true },
  },
  ({ game, file, maxNodes }) =>
    tool(() => {
      const path = gameFile(project, game, file);
      return describeModel(inspectModel(path), project.relative(path), maxNodes === undefined ? {} : { maxNodes });
    }),
);

server.registerTool(
  'read_asset',
  {
    description:
      'Returns an editor file (scene, vehicle, character, building, furniture, world, route) or only the part at `path`, ' +
      'e.g. "wheels[0]", "objects[name=Player]", "floors[0].walls[id=w3]", "terrain.layers". Read only what you need.',
    inputSchema: { game, file, path: z.string().optional() },
    annotations: { readOnlyHint: true },
  },
  ({ game, file, path }) => tool(() => readAsset(project, game, file, path)),
);

server.registerTool(
  'edit_asset',
  {
    description:
      'Changes an editor file by path instead of rewriting it: [{op:"set",path,value}], "merge" (deep merge into an object; null removes a key), ' +
      '"add" (insert into an array, optional index) or "remove". Paths: dots, [n] (negative from the end), [key=value] to find an item, ' +
      'e.g. objects[name=Player].position, wheels[position=front-left].radius, floors[0].walls[id=w2].openings, water.level. ' +
      'The result is validated (scenes also against the game code) and nothing is written on a problem. Returns one line per change.',
    inputSchema: {
      game,
      file,
      edits: z
        .array(
          z.strictObject({
            op: z.enum(['set', 'merge', 'add', 'remove']),
            path: z.string(),
            value: z.unknown().optional(),
            index: z.number().int().optional(),
          }),
        )
        .min(1),
    },
    annotations: { destructiveHint: true },
  },
  ({ game, file, edits }) => tool(() => editAsset(project, game, file, edits)),
);

server.registerTool(
  'make_vehicle',
  {
    description:
      'Makes vehicles/<name>.vehicle.json from a car model: finds the wheel nodes (wheel/tire/rim names) and which way the car faces, ' +
      'sets wheel sizes, suspension, mass, body node, camera and (enterable) a driver seat and door. Copies the model in when it is elsewhere. ' +
      'Returns what it found and guessed.',
    inputSchema: {
      game,
      name,
      model: z.string().describe('GLB/GLTF path (vehicles/ folder, src/game/, repository root or absolute)'),
      mass: z.number().gt(0).optional(),
      maxSpeed: z.number().gt(0).optional().describe('m/s'),
      drive: z.enum(['front', 'rear', 'all']).optional(),
      enterable: z.boolean().optional(),
    },
  },
  ({ game, name, ...options }) => tool(() => makeVehicle(project, game, name, { ...options })),
);

server.registerTool(
  'make_character',
  {
    description:
      'Makes characters/<name>.character.json from a rigged model and animation files: scale (centimeter models), capsule, and each clip ' +
      'put in a slot by its name (idle, walk/run/crouch + direction, jump, fall, land, aim, shoot, reload, melee, hit, death, vehicle). ' +
      '"Rifle …"/"Pistol …" clips go to that weapon set; the rest become custom animations. Copies files in.',
    inputSchema: {
      game,
      name,
      model: z.string(),
      animations: z.array(z.string()).optional().describe('Files with clips'),
      role: z.enum(['player', 'npc']).optional(),
      slots: z.record(z.string(), z.string()).optional().describe('Explicit slots, e.g. {"jump": "anims.glb#Jump_Start", "rifle/aim": "aim.glb"}'),
    },
  },
  ({ game, name, model, animations, role, slots }) =>
    tool(() =>
      makeCharacter(project, game, name, {
        model,
        ...(animations === undefined ? {} : { animations }),
        ...(role === undefined ? {} : { role }),
        ...(slots === undefined ? {} : { slots }),
      }),
    ),
);

const triple = z.tuple([z.number(), z.number(), z.number()]);
const zoneOptions = z.object({
  preset: z.enum(['front', 'around', 'seat', 'bed', 'walk-in']).describe(
    'front: a box in front (bookshelf, stove); around: a circle (lamp, plant); seat: in front + an anchor on the seat; bed: beside + an anchor on top; walk-in: over it, runs on entering (no key)',
  ),
  action: z.string().optional().describe('Script name: src/game/interactions/<action>.interaction.ts, e.g. "read"'),
  label: z.string().optional().describe('Prompt, e.g. "Read"'),
  id: z.string().optional(),
  data: z.record(z.string(), propertyValue).optional().describe('Values for the script, e.g. {"book": "diary"}'),
  position: triple.optional().describe('Bottom center, item space (front +Z)'),
  size: triple.optional().describe('box: W, H, D; round: diameter, H'),
  rotation: z.number().optional(),
  trigger: z.enum(['press', 'enter']).optional(),
  facing: z.number().min(0).max(180).optional(),
  priority: z.number().int().optional(),
});
const zonesInput = z.union([z.literal('auto'), z.array(zoneOptions)]);
type ZoneInput = z.infer<typeof zonesInput>;
/** Drops undefined fields (the cli's options are exact). */
const zonesOf = (zones: ZoneInput): 'auto' | Parameters<typeof addFurnitureZones>[3] =>
  zones === 'auto' ? 'auto' : zones.map((zone) => Object.fromEntries(Object.entries(zone).filter(([, value]) => value !== undefined)) as typeof zone & { preset: typeof zone.preset });

server.registerTool(
  'make_furniture',
  {
    description:
      'Makes buildings/<name>.furniture.json (a catalog item for buildings) from a model: footprint and height from its size, model moved ' +
      'so its bottom center is the origin, category and placement guessed from the name (or given), a light for lamps. zones:"auto" adds ' +
      'the usual interaction area (chairs: sit, beds: sleep, bookshelves: read, storage: open); colliders "round" or a list of shapes.',
    inputSchema: {
      game,
      name,
      model: z.string(),
      label: z.string().optional(),
      category: z.enum(['seating', 'surfaces', 'beds', 'storage', 'kitchen', 'bathroom', 'lighting', 'electronics', 'decor', 'plants', 'outdoor', 'misc']).optional(),
      placement: z.enum(['floor', 'wall', 'surface', 'ceiling']).optional(),
      light: z.boolean().optional(),
      collision: z.boolean().optional(),
      colliders: z
        .union([
          z.enum(['footprint', 'round']),
          z.array(z.object({ shape: z.enum(['box', 'cylinder', 'sphere', 'capsule']), position: triple, size: triple, rotation: z.number().optional() })),
        ])
        .optional()
        .describe('Solid shapes (item space, meters; position = center). Default: one footprint box'),
      zones: zonesInput.optional(),
    },
  },
  ({ game, name, model, label, category, placement, light, collision, colliders, zones }) =>
    tool(() =>
      makeFurniture(project, game, name, {
        model,
        ...(label === undefined ? {} : { label }),
        ...(category === undefined ? {} : { category }),
        ...(placement === undefined ? {} : { placement }),
        ...(light === undefined ? {} : { light }),
        ...(collision === undefined ? {} : { collision }),
        ...(colliders === undefined ? {} : { colliders: typeof colliders === 'string' ? colliders : colliders.map((shape) => ({ ...shape, rotation: shape.rotation ?? 0 })) }),
        ...(zones === undefined ? {} : { zones: zonesOf(zones) }),
      }),
    ),
);

server.registerTool(
  'add_interaction',
  {
    description:
      'Adds interaction areas to buildings/<item>.furniture.json from the furniture editor presets ("auto": the usual one). The player ' +
      'gets a prompt there; the script src/game/interactions/<action>.interaction.ts (extends Interaction from @nox/framework) runs on ' +
      'the interact key. Scene objects get areas with the "interactable" component instead.',
    inputSchema: { game, item: name, zones: zonesInput },
  },
  ({ game, item, zones }) => tool(() => addFurnitureZones(project, game, item, zonesOf(zones))),
);

server.registerTool(
  'make_building',
  {
    description:
      'Makes buildings/<name>.building.json from a short plan. Each floor lists rooms as rectangles {name, rect:[x0,z0,x1,z1]} ' +
      '(wall center lines, meters; north = -z). Shared walls are made once, outer walls thicker; rooms as the editor finds them. ' +
      'Doors: [{between:["Hall","Kitchen"]}, {between:["Hall","outside"], side:"south"}]; left out, each room gets a door to a neighbor ' +
      'and the first room a front door. Windows on outer walls by length (room windows:"none" or sides). Furniture: ' +
      '[{item:"sofa", room:"Living", against:"west", along:0.5}] (items from buildings/*.furniture.json). Roof over the top floor ' +
      '({type:"gable"|"hip"|"flat"|"shed", pitch} or "none"). Materials: ids exterior, interior, floor, ceiling, roof, frame, foundation; ' +
      'a value is a texture set in buildings/ ("brick") or a material object ({color:"#..."}). Room "floor"/"walls" pick material ids.',
    inputSchema: { game, name, plan: z.record(z.string(), z.unknown()).describe('{floors:[{rooms,doors?,stairs?,furniture?,height?}], roof?, materials?, label?, foundation?, interior?}') },
  },
  ({ game, name, plan }) => tool(() => makeBuilding(project, game, name, plan)),
);

const worldOps = z
  .array(z.record(z.string(), z.unknown()))
  .describe(
    'Steps in order. Shape first, then paint, then foliage. Points [x,z] in meters, terrain centered on 0, north = -z. ' +
      '{op:"terrain",size?,resolution?(65|129|257|513|1025)} · {op:"hills",height,scale?,seed?,add?} · {op:"flatten",height?} · ' +
      '{op:"sculpt",mode:"raise"|"lower"|"smooth"|"flatten"|"noise"|"erode",at,radius,strength?,seconds?,target?} · ' +
      '{op:"plateau",rect:[x0,z0,x1,z1],height?,blend?} (flat ground for towns, buildings) · ' +
      '{op:"road",points:[[x,z],…],width?,layer?,flatten?,blend?,clear?} (levels the ground along it, paints a layer, removes foliage) · ' +
      '{op:"layer",id,name?,textures?:"grass" (set in worlds/) or [files],color?,size?(tiling m),roughness?,auto?:{slope?:[min,max],height?:[min,max]}} ' +
      '(the first layer is the base) · {op:"auto_paint"} (layers with auto rules, later on top) · {op:"paint",layer,at,radius,strength?} · ' +
      '{op:"foliage",id,model?,name?,density?,spacing?,maxSlope?,layers?,scale?,…} (settings guessed from the model: grass, tree, bush, rock) · ' +
      '{op:"fill",foliage,rect?,seed?} (places a type at its density by its rules) · {op:"scatter",foliage,at,radius} · ' +
      '{op:"clear",foliage|"all",rect?|at+radius?} · {op:"remove_foliage",foliage} · {op:"water",preset?,enabled?,level?,…} ' +
      '(presets: calm lake, sea, storm, tropical, swamp, cartoon; style realistic|stylized, quality low|medium|high|ultra, waveHeight, ' +
      'waveLength, choppiness, windDirection, clarity, opacity, reflections, refraction, foam, caustics…) · ' +
      '{op:"sky",preset} (clear, fair weather, towering cumulus, overcast, storm, cartoon) · {op:"atmosphere",style?,fog?,turbidity?,saturation?,…} · ' +
      '{op:"clouds",enabled?,style?,quality?,coverage?,anvil?,cirrus?,silverLining?,shadows?,…} · {op:"time",hour?,fixed?,dayMinutes?,…}',
  );

server.registerTool(
  'make_world',
  {
    description:
      'Makes worlds/<name>.world.json with its heightmap, splat maps and scatter file, running the steps (see edit_world) on a flat ' +
      'terrain. Without layer steps it gets one green "ground" layer. Returns a summary; use the "landscape" and "sky" components ' +
      '({file: name}) on a scene object to show it.',
    inputSchema: {
      game,
      name,
      size: z.number().gt(0).optional().describe('meters, default 512'),
      resolution: z.number().optional().describe('default 257'),
      label: z.string().optional(),
      ops: z.array(z.record(z.string(), z.unknown())).describe('Steps, as in edit_world'),
    },
  },
  ({ game, name, size, resolution, label, ops }) =>
    tool(() =>
      editWorld(project, game, name, ops, {
        ...(size === undefined ? {} : { size }),
        ...(resolution === undefined ? {} : { resolution }),
        ...(label === undefined ? {} : { label }),
      }),
    ),
);

server.registerTool(
  'edit_world',
  {
    description: 'Runs steps on an existing world (terrain, layers, foliage, water, sky) and saves it; nothing is saved if a step fails.',
    inputSchema: { game, name, ops: worldOps },
  },
  ({ game, name, ops }) => tool(() => editWorld(project, game, name, ops)),
);

server.registerTool(
  'describe_world',
  {
    description:
      'A world in text: size, height range, layers with their share and rules, foliage counts, water and sky; with map:true a grid of ' +
      'heights and of the strongest layer (cells×cells); with points, the ground height at each [x,z] (to place objects on the terrain).',
    inputSchema: { game, name, map: z.boolean().optional(), cells: z.number().int().min(4).max(32).optional(), points: z.array(point).optional() },
    annotations: { readOnlyHint: true },
  },
  ({ game, name, map, cells, points }) =>
    tool(() => {
      const store = loadWorldFiles(project, game, name);
      const text = describeWorld(store, { map: map ?? false, ...(cells === undefined ? {} : { cells }) });
      if (points === undefined || points.length === 0) return text;
      const heights = points.map(([x, z]) => `[${x}, ${z}] → ${Math.round(store.field.heightAt(x, z) * 100) / 100}`);
      return `${text}\nground heights: ${heights.join('; ')}`;
    }),
);

await server.connect(new StdioServerTransport());
