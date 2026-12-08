# CLAUDE.md — nox-game project context

Context for AI assistants (Claude Code and similar) working in this repository.
Keep it up to date whenever an architecture decision changes. Folder-specific context lives in
`packages/framework/CLAUDE.md` and `engine/CLAUDE.md`.

## Language

**Everything in the repository must be in English**: code, identifiers, comments, documentation,
folder and file names, JSON fields, and commit messages. (The project owner may talk to you in
Portuguese; answer in their language, but write English into the repository.)

## Overview

`nox-game` is an **open-source game repository**, an npm-workspaces **monorepo**:

```
packages/framework/   @nox/framework — TypeScript runtime on three.js (see its CLAUDE.md)
packages/formats/     @nox/formats — zod file formats: scene, character, vehicle, building, furniture, world, route
packages/cli/         @nox/cli — `npm run nox -- …`: create/describe/check games; asset tools (used by the MCP server)
engine/               visual tools; scene-editor/, vehicle-editor/, character-editor/, building-editor/, furniture-editor/ and world-editor/ work (see engine/CLAUDE.md)
templates/game/       template copied by `nox new game`
games/<name>/         one game per folder (games/car-demo is the example)
ai/mcp/               MCP server "nox" (registered in .mcp.json) + GUIDE.md for AI assistants
hub/                  (planned) website listing all games
```

```
@nox/formats ──► @nox/framework ──► games/*  ──listed in──► hub (planned)
      │                 │
      ├──► engine/scene-editor, vehicle-editor, character-editor, building-editor, furniture-editor, world-editor (Vite plugins in each game)
      │          │ (DOM-free logic modules: plan, presets, store, actions, brush, textures)
      └──► @nox/cli ◄┘ ──► ai/mcp
```

Packages export their TypeScript sources directly (no build step for libraries). Games use
Vite with `--configLoader runner` (needed so `vite.config.ts` can import the editor plugin's
TypeScript). Node-side tools run TypeScript through `tsx`.

## Working here

- Read `ai/mcp/GUIDE.md` for the framework API and workflow; the `nox` MCP tools
  (`describe_game`, `list_assets`, `inspect_model`, `edit_asset`, `make_*`, `add_interaction`,
  `edit_world`, `check_game`) are faster and cheaper than reading or writing whole files.
- Before committing: `npm run check` (all packages type check, ESLint, Vitest) and
  `npm run nox -- check` (scenes vs code). Verify visual changes in a browser.
- When a file format changes: update tests, run `npm run schemas`, commit the schemas.

## Decision status

### Decided

- Monorepo (npm workspaces); framework as a shared package, games depend on it.
- Physics: Rapier, fixed 60 Hz step, via the `RigidBody` component (`game.physics`); vehicles via
  the framework's `Vehicle` component (reads `*.vehicle.json`).
- Interactions: generic areas (box or round) drawn in the furniture editor or set with the
  `Interactable` component; what happens is a separate script per action
  (`src/game/interactions/<action>.interaction.ts`), run by `game.interactions` (owner's idea).
- Player input: `game.controls`, named actions over keyboard, gamepad and touch. The framework
  offers remapping, sensitivity, touch steering types and movable on-screen controls **as an API
  only, with no settings menu**: each game's programmer builds that front-end (owner's decision).
- Own framework (simple: classes + lifecycle methods), TypeScript strict from day one, Vite.
- 3D with three.js (from npm, with types). `Libs/` was removed.
- Object = folder with `<name>.object.ts` (+ optional `.behavior.ts`, `.ui.ts`); Unity-like
  components; JSON scenes with **folders** (no scene hierarchy in the editor).
- Editors save JSON files in `@nox/formats` formats; runtime reads them via generic components.
  People do visual/hands-on work in editors; AI writes code and makes first versions of assets with
  the MCP asset tools, which write the same files as the editors with the editors' own logic.
- Editors are web apps served by the game's own Vite dev server; they save files through a dev-server
  plugin. No desktop app (Electron / "Nox Studio" was dropped by the owner).
- License: MIT for code, CC BY 4.0 for art and sound (`LICENSE`, `LICENSE-ASSETS.md`).
- Everything in English.

### Proposed (confirm with the project owner before relying on them)

| Topic | Proposal |
|---|---|
| Game discovery for the hub | A `game.json` (name, description, cover, tags, author) per game |
| Hub | Static showcase, built and deployed to GitHub Pages by CI |
| Framework name | "Nox" is a placeholder |

## Conventions

- TypeScript: `strict`, `noImplicitOverride`, `verbatimModuleSyntax`; no `any`, no `@ts-ignore`,
  no `!`; explicit types on public APIs. Unused params prefixed with `_`.
- Names of games, objects, components, scenes: kebab-case (`fire-truck`); classes PascalCase.
- Each package/tool/game has a `README.md`.
- A game must not depend on another game's files; shared code goes into `packages/framework`.
- Games must be original: do not recreate existing games (name, characters, art, levels).
- Third-party assets need a redistributable license and an entry in a `CREDITS.md`.
