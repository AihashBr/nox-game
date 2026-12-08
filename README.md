# nox-game

An open-source repository of browser games, together with the tools to make them:

- **Nox framework** — a small TypeScript framework for 3D games on top of three.js. Objects,
  Unity-like components and JSON scenes; your code runs in `start`, `update`, `end`.
- **Engine** — visual tools. Scene, character, vehicle, building and world editors, served by
  each game's dev server.
- **AI tools** — an MCP server so AI assistants can create and change games safely, leaving
  the hands-on work (placing, aligning, tuning) to the editors.
- **Games** — each in its own folder, starting with a car demo.

## Quick start

Requirements: [Node.js](https://nodejs.org/) 20.19+ or 22.12+.

```sh
npm install
npm run dev                  # car demo: game at http://localhost:5173/, editors at /editor
```

Make your own game:

```sh
npm run nox -- new game my-game
npm run dev -w @nox/game-my-game
```

## Repository

```
packages/
  framework/     @nox/framework — the runtime
  formats/       @nox/formats — file formats (scenes, characters, vehicles, buildings, worlds, routes)
  cli/           @nox/cli — `npm run nox -- …`: create games/objects/components/scenes, check
engine/
  scene-editor/  the scene editor (Vite plugin: /editor lists the editors, /editor/scene)
  vehicle-editor/ the vehicle editor (/editor/vehicle)
  character-editor/ the character editor (/editor/character)
  building-editor/ the building editor (/editor/building): houses, interiors, furniture
  world-editor/  the world editor (/editor/world): terrain, model brush, water, sky, day/night
  editor-kit/    code shared by the editors
  README.md      design of every tool and the roadmap
templates/game/  starting point for new games
games/           the games
ai/mcp/          MCP server for AI assistants
```

## Documentation

- [Framework](packages/framework/README.md) — how to write a game
- [Engine](engine/README.md) — editors, their design and the roadmap
- [Scene editor](engine/scene-editor/README.md)
- [Vehicle editor](engine/vehicle-editor/README.md)
- [Character editor](engine/character-editor/README.md)
- [File formats](packages/formats/README.md)
- [MCP server](ai/mcp/README.md) and the [AI guide](ai/mcp/GUIDE.md)
- [Contributing](CONTRIBUTING.md)

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Runs the car demo |
| `npm run check` | Type checks every package, lints and runs the tests |
| `npm run build` | Builds every game |
| `npm run nox -- <command>` | Project CLI (`games`, `describe`, `check`, `new …`) |
| `npm run schemas` | Regenerates the JSON Schemas of the file formats |

## License

Code: [MIT](LICENSE). Art and sound: [CC BY 4.0](LICENSE-ASSETS.md).
