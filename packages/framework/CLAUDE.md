# CLAUDE.md — framework context

Context for AI assistants working in `packages/framework/` (`@nox/framework`).
Project-wide rules: `../../CLAUDE.md`. User docs: `README.md` (keep it in sync with the code).

## Files

```
src/
├── index.ts        public API ('@nox/framework')
├── internal.ts     building blocks for tools ('@nox/framework/internal'): World, parseScene…
├── assets.ts       Assets (game.assets): glTF loading with a cache; clones per call
├── physics.ts      Physics (game.physics): Rapier world, fixed 60 Hz step, syncs nodes
├── rigid-body.ts   RigidBody component (dynamic / fixed / kinematic; box, sphere, capsule)
├── game.ts         Game: renderer, camera, input, UI layer, loop, scenes, spawn/find
├── world.ts        World: objects, create/destroy, lifecycle phases; host = null in the editor
├── registry.ts     Registry: discovers src/game/** of the running game via import.meta.glob;
│                   fromModules() for tests and tools; reads class defaults
├── game-object.ts  GameObject (properties + render()), ObjectState
├── behavior.ts     Behavior<T> (start/update/end)
├── component.ts    Component (properties + lifecycle)
├── object-ui.ts    ObjectUI<T> (render(): HTMLElement, update, anchor)
├── lifecycle.ts    Lifecycle interface
├── input.ts        keyboard (KeyboardEvent.code)
├── properties.ts   PropertyValue, applyProperties (name + type checked)
├── styles.ts       injects the UI layer CSS
└── world.test.ts   Vitest tests (Registry, lifecycle order, properties, edit mode)
```

## Design decisions

- **Convention over registration**: folder name = type name; each file default-exports a class.
  `Registry.load()` uses lazy `import.meta.glob('/src/game/…')` (paths relative to the game's
  Vite root); lazy loading avoids circular imports between the framework and game files.
- **Object = up to three files**: `.object.ts` (required: `properties`, `render()`),
  `.behavior.ts` (the owner first called it "function"), `.ui.ts` (DOM, anchored to screen or
  object). Components are Unity-like (data + optional lifecycle).
- **Properties** are a typed object of defaults (not a name/value array, the owner's first
  idea) so values are typed; overrides are checked by name and type at runtime. Runtime state
  goes in plain fields.
- **World vs Game**: `World` owns objects and lifecycle and works without a renderer, so the
  scene editor uses it in edit mode (host `null`: only `render()` runs) and tests run in Node.
- **Frame order**: start new objects → components.update → behavior.update → UIs → flush
  destroyed (`end()`) → pending scene switch → render → input.endFrame.
- Scenes are validated by `@nox/formats` (zod) when the registry loads them.
- Objects are created only by the framework (scenes, `game.spawn()`), never with `new`.

## Not done yet

Audio, loading of textures on their own, physics extras (joints, raycasts, collision events,
kinematic character controller, vehicle controller, nested bodies), mouse/touch/gamepad and
action mapping, runtime `addComponent()`, events between objects, prefabs, the generic
`character` / `npc` / `vehicle` / `building` runtime pieces for the editors' files.

## Rules

Keep the core small; add features when a real game needs them, with tests. Everything typed
(no `any`, `@ts-ignore`, `!`). Verify in a browser (`npm run dev`), not only with the type checker.
