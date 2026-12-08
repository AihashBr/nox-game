# Nox MCP server

An [MCP](https://modelcontextprotocol.io/) server that gives AI assistants safe, token-efficient
access to the games in this repository. Claude Code picks it up automatically from `.mcp.json`
(server name `nox`); other MCP clients can run `node ai/mcp/bin/nox-mcp.mjs` (stdio).

| Tool | What it does |
|---|---|
| `nox_guide` | Repository layout, framework API and workflow ([`GUIDE.md`](GUIDE.md)) — read first |
| `list_games` | Games in `games/` |
| `describe_game` | Object types (files, default properties), components, scenes — without reading every file |
| `read_scene` / `write_scene` | Read a scene / write it after validating format, types, components and property types |
| `check_game` | Validate every scene against the code |
| `create_game` / `create_object` / `create_component` / `create_scene` | Scaffold files from templates |
| `get_format_schema` | JSON Schema of scene, character, vehicle, building, furniture, world, route files |
| `validate_asset` | Validate any asset file |
| `list_assets` | What a game holds: editor files by format, models (animation-only marked), texture sets, sounds |
| `inspect_model` | A glTF/GLB model in a few lines: size, bottom center, nodes with centers and sizes, bones, clips |
| `read_asset` / `edit_asset` | Read part of an editor file by path; change it with `set` / `merge` / `add` / `remove` (validated) |
| `make_vehicle` | `*.vehicle.json` from a car model: wheels found by node name, facing, mass, seat and door |
| `make_character` | `*.character.json` from a rigged model and animation files, clips put in slots by name |
| `make_furniture` | `*.furniture.json` from a model: footprint, height, category, placement, light |
| `make_building` | `*.building.json` from rooms as rectangles: shared walls, doors, windows, furniture, roof |
| `make_world` / `edit_world` | Worlds with their binary files: hills, sculpt, plateau, road, layers, auto paint, foliage, water, sky, time |
| `describe_world` | A world in text: layers and their share, foliage counts, a height / layer grid, ground heights at points |

The asset tools are made to save tokens: the assistant never reads or writes a whole asset file
(a building or a world is thousands of lines, plus binary files), and each tool answers in a few
lines with what it did and what it guessed. They use the editors' own code (room detection, auto
paint, foliage scatter, category guesses), so their files are what the editors would make.

`write_scene` never writes an invalid scene: it returns every problem with its exact path
(e.g. `objects[1].properties.color: must be string, got number`), so the assistant can fix all of
them in one step.

The operations come from [`@nox/cli`](../../packages/cli), so the `nox` command line and the
server behave the same.
