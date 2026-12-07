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
- **Framework** — our own game development framework, shared by the games.
- **games** — the games themselves, one per folder.
- **Libs** — third-party libraries (three.js, ammo.js).

## Structure

```
nox-game/
├── CLAUDE.md     ← this file (AI context)
├── README.md     ← project introduction for people
├── Framework/    ← our game framework (currently only an empty index.html)
├── Libs/         ← third-party libraries; do not edit, see Libs/README.md
│   ├── three/    ← three.js r187 (3D rendering)
│   └── ammo/     ← ammo.js (physics, Bullet port)
├── hub/          ← (planned) the website listing all games
└── games/        ← (planned) one folder per game
    ├── game-1/
    └── ...
```

### How the parts relate

```
Libs (three.js, ammo.js) ──used by──► Framework ──used by──► games/* ──listed in──► hub
```

## Framework design

The framework is intentionally **simple**. It is inspired by the idea of components with
lifecycle hooks, but it does **not** copy Angular's complexity: no templates, no `@if`/`@for`,
no compiler.

- A game object is a plain **class** that may define lifecycle methods.
- The framework (the "controller" / game loop) calls those methods at the right time.
  This inversion of control is what makes it a framework rather than a library.
- All lifecycle methods are optional; the framework skips the ones a class does not define.

Lifecycle methods (names agreed so far: `start`, `update`, `end`):

| Method | When the framework calls it |
|---|---|
| `start()` | Once, when the object enters the game |
| `update(dt)` | Every frame; `dt` is the time since the last frame, in seconds |
| `end()` | Once, when the object is removed from the game |

Loop sketch:

```
run()
  └── every frame:
        1. call start() on newly added objects (first frame only)
        2. call update(dt) on every object
        3. render the scene
        4. call end() on removed objects and drop them from the list
```

Example:

```js
class Player {
  start() {
    this.speed = 5;
  }

  update(dt) {
    // move, read input, etc.
  }

  end() {
    // cleanup
  }
}
```

## Decision status

### Decided

- Monorepo with independent folders per project.
- `hub` is a website that gathers all games.
- We build **our own framework** (in `Framework/`), simple, class + lifecycle methods.
- Third-party libraries live in `Libs/`: three.js (3D) and ammo.js (physics). The project is **3D**.
- Language: JavaScript now, with a possible migration to TypeScript later.
- Everything in English.

### Proposed (to be confirmed with the project owner)

Do not treat these as final; confirm before implementing anything that depends on them.

| Topic | Proposal |
|---|---|
| Build | No build step for now (native ES modules); TypeScript + Vite later |
| Types meanwhile | JSDoc comments + `// @ts-check` to ease the TypeScript migration |
| `engine/` vs `Framework/` | `Framework/` replaces the previously planned `engine/` folder |
| Separate `draw` method | Probably unnecessary with three.js (it renders the scene itself) |
| Base class | Optional `GameObject` base class providing helpers (e.g. `destroy()`) |
| Child objects | Parent/child hierarchy, possibly later |
| Game discovery | A `game.json` file in each game folder, read by the hub |
| Initial hub scope | Simple showcase: cover, name, description, "Play" button |
| Hosting | GitHub Pages |
| License | MIT for code; CC-BY for art and sound |
| Framework name | To be defined |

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

- Each folder (`hub/`, `Framework/`, each game in `games/`) should have its own `README.md`
  explaining what it is and how to run it.
- A game must not depend on another game's files; shared code goes into `Framework/`.
- Do not modify files in `Libs/`; to update a library, replace it with a new release and update
  `Libs/README.md`.
- The ammo.js WebAssembly build must be served over HTTP (a local server), not opened via `file://`.
- When making or changing an architecture decision, update the "Decision status" section above.
- Games must be original: do not recreate existing games (name, characters, art, levels).
