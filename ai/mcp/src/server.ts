import { readFileSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { describeIssues, formats, jsonSchema, parseFormat, propertyValue, type FormatName } from '@nox/formats';
import { Project } from '@nox/cli';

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

await server.connect(new StdioServerTransport());
