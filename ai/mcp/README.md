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
| `get_format_schema` | JSON Schema of scene, character, vehicle, building, route files |
| `validate_asset` | Validate any asset file |

`write_scene` never writes an invalid scene: it returns every problem with its exact path
(e.g. `objects[1].properties.color: must be string, got number`), so the assistant can fix all of
them in one step.

The operations come from [`@nox/cli`](../../packages/cli), so the `nox` command line and the
server behave the same.
