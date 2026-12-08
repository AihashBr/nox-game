# @nox/formats

The file formats of Nox, defined once with [zod](https://zod.dev/) and shared by the game
runtime, the editors, the CLI and the MCP server.

| Format | File | Made by |
|---|---|---|
| `scene` | `src/game/scenes/<name>/index.json` | scene editor, AI, by hand |
| `character` | `*.character.json` | character editor |
| `vehicle` | `*.vehicle.json` | vehicle editor |
| `building` | `*.building.json` | building editor (levels, walls, openings, rooms, stairs, roofs, PBR materials, placed furniture) |
| `furniture` | `*.furniture.json` | furniture editor (one catalog item: model, category, placement, size, collision shapes, interaction areas, light) |
| `world` | `*.world.json` | world editor (terrain size, resolution, heightmap `.r16`, texture layers and splat maps, foliage types and the `.scatter.bin` of their instances, water (waves, color by depth, foam, caustics, reflections; quality and style), atmosphere, volumetric clouds (quality, style, cumulus shape and light), time of day) |
| `route` | `*.route.json` | scene editor (NPC paths) |

Each definition gives:

- **TypeScript types**: `Scene`, `Character`, `Vehicle`, …
- **Validation** with defaults and readable paths: `parseFormat('vehicle', data)` returns the
  value or issues like `wheels: each wheel position must appear once`.
- **JSON Schemas** in `schemas/` (regenerate with `npm run schemas`; a test fails when they are
  outdated). VS Code uses them for autocompletion and validation (see `.vscode/settings.json`),
  and the MCP server gives them to AI assistants.

Asset files start with `format`, `version` and `name`, so tools can recognize and migrate them.
Helpers: `stringifyJson` (readable output, short arrays on one line) and `compactScene` (drops
empty and default fields).

Shared pieces: `colliderShape` (box, cylinder, sphere, capsule) and `interactionZone` (an area
where the player can do something: shape, size, trigger, facing, priority, anchor, values for its
script), used by furniture and by the framework's `Interactable` component; `renderQualities` and
`renderStyles` for the water and sky looks.

Keyframes and characters (shared by the character editor and, later, the runtime, so both play
the same thing): `sampleKeyframes` (offset at a time: position added, rotation degrees added, scale
multiplied, linear between keyframes), `setKeyframe` / `removeKeyframe`, `resolveAnimation` (a
weapon set's animation, else the unarmed one), `findAnimation`, `attachmentVisible`,
`attachmentKeyframes`, `animationKey` (`"aim"`, `"rifle/aim"`).
