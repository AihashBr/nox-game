# CLAUDE.md — nox-game project context

This file gives context to AI assistants (Claude Code and similar) working in this repository.
Keep it up to date whenever an architecture decision changes.

## Language

**Everything in the repository must be in English**: code, identifiers, comments, documentation,
folder and file names, `game.json` fields, and commit messages.

## Overview

`nox-game` is an **open-source game repository** organized as a **monorepo**:
a single repository holding several independent projects, each in its own folder.

The project has these parts:

- **hub** — website/showcase that lists all games and lets players pick one and play.
- **Framework** — our own game development framework; also the template every game is copied from.
- **games** — the games themselves, one per folder.
- **Libs** — third-party libraries (three.js, ammo.js).

## Structure

```
nox-game/
├── CLAUDE.md     ← this file (AI context)
├── README.md     ← project introduction for people
├── Framework/    ← our game framework + game template (TypeScript, Vite, three.js)
├── Libs/         ← third-party libraries; do not edit, see Libs/README.md
│   ├── three/    ← three.js r187 (3D rendering)
│   └── ammo/     ← ammo.js (physics, Bullet port)
├── hub/          ← (planned) the website listing all games
└── games/        ← (planned) one folder per game, each a copy of Framework/
    ├── game-1/
    └── ...
```

### How the parts relate

```
Framework ──copied into──► games/* ──listed in──► hub
```

## Framework

A simple TypeScript framework on top of three.js. A game is a copy of `Framework/`; the game
code lives in `src/game/` as objects (`<name>.object.ts` / `.behavior.ts` / `.ui.ts`), components
(`<name>.component.ts`) and scenes (`scenes/<name>/index.json`), found by naming convention.
The framework calls `start`, `update(dt)` and `end`.

**Details live in [`Framework/CLAUDE.md`](Framework/CLAUDE.md)**; keep framework-specific
decisions there, not here.

## Decision status

### Decided

- Monorepo with independent folders per project.
- `hub` is a website that gathers all games.
- We build **our own framework** (in `Framework/`), simple, class + lifecycle methods.
- A game is created by copying the whole `Framework/` folder (framework + template).
- The project is **3D**: three.js for rendering; ammo.js planned for physics.
- Games get three.js from npm (with types) so each game folder is self-contained. `Libs/` holds
  downloaded copies of three.js and ammo.js; whether to keep it is still open.
- **TypeScript from day one, fully typed**, with `strict` mode on. No plain `.js` source files.
- **Vite** as dev server and build tool (it also serves the ammo.js WebAssembly file over HTTP).
- Everything in English.

### Proposed (to be confirmed with the project owner)

Do not treat these as final; confirm before implementing anything that depends on them.

| Topic | Proposal |
|---|---|
| Game discovery | A `game.json` file in each game folder, read by the hub |
| Initial hub scope | Simple showcase: cover, name, description, "Play" button |
| Hosting | GitHub Pages |
| License | MIT for code; CC-BY for art and sound |

Proposed `game.json` example:

```json
{
  "name": "Nox",
  "description": "Explore the darkness with your light.",
  "cover": "cover.png",
  "tags": ["action", "exploration"],
  "author": "Someone"
}
```

## Conventions (for contributors, including AI)

- `Framework/` replaces the previously planned `engine/` folder.
- Each folder (`hub/`, `Framework/`, each game in `games/`) should have its own `README.md`
  explaining what it is and how to run it.
- A game must not depend on another game's files; shared code goes into `Framework/`.
- Do not modify files in `Libs/`; to update a library, replace it with a new release and update
  `Libs/README.md`.
- The ammo.js WebAssembly build must be served over HTTP (a local server), not opened via `file://`.
- When making or changing an architecture decision, update the "Decision status" section above.
- TypeScript rules: `strict: true`; no `any` (use `unknown` and narrow); no `@ts-ignore`;
  explicit types on public APIs. Vite only strips types, it does not check them, so the
  build must type check before `vite build` (`npm run build` does this).
- Games must be original: do not recreate existing games (name, characters, art, levels).
