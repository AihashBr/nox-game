# CLAUDE.md — Framework context

Context for AI assistants working inside `Framework/`.
For project-wide rules (language, monorepo structure, conventions), see the root `../CLAUDE.md`.

## What this is

Our own game development framework, used by the games in `games/`.
Current state: only an empty `index.html`; no code yet.

## Goals

- **Simple.** Inspired by component lifecycle hooks, but without Angular's complexity:
  no templates, no `@if`/`@for`, no compiler, no dependency injection system (for now).
- A game object is a plain **class** that may define lifecycle methods.
- The framework (the game loop / controller) calls those methods at the right time.
  This inversion of control is what makes it a framework rather than a library.
- All lifecycle methods are optional; the framework skips the ones a class does not define.

## Lifecycle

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
        3. render the scene (three.js)
        4. call end() on removed objects and drop them from the list
```

Example of a game object:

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

## Dependencies

- **three.js** (`../Libs/three/three.module.js`) for 3D rendering.
- **ammo.js** (`../Libs/ammo/`) for physics. The WebAssembly build must be served over HTTP.
- Do not modify anything in `../Libs/`.

## Technical choices

- **Decided:** JavaScript now, possible migration to TypeScript later.
- **Proposed (confirm before relying on them):**
  - Native ES modules, no build step.
  - JSDoc comments + `// @ts-check` for types, to ease the TypeScript migration.
  - Configuration via plain properties / `static` fields instead of decorators
    (browsers do not run decorators without a build step).
  - No separate `draw` method: three.js renders the scene itself.
  - Optional `GameObject` base class providing helpers (e.g. `destroy()`).
  - Parent/child object hierarchy, possibly later.
  - Name of the framework: to be defined.

## Rules for working here

- Keep the core small; add features only when a real game needs them.
- Everything in English (code, comments, docs).
- When a framework decision changes, update this file.
