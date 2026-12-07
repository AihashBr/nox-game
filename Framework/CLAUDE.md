# CLAUDE.md — Framework context

Context for AI assistants working inside `Framework/`.
For project-wide rules (language, monorepo structure, conventions), see the root `../CLAUDE.md`.
For the user-facing documentation, see `README.md` in this folder; keep it in sync with the code.

## What this is

Our own TypeScript framework for 3D browser games, built on three.js.
This folder is both **the framework** and **the game template**: to start a game, the whole
folder is copied to `games/<game-name>/`. It ships with a small example game (a drivable car).

## Layout

```
Framework/
├── index.html, package.json, tsconfig*.json, vite.config.ts, eslint.config.mjs
└── src/
    ├── main.ts            ← boots the game: Game.create({ container, startScene })
    ├── framework/         ← framework code (games must not edit it)
    │   ├── index.ts       ← public API, imported as '@framework'
    │   ├── game.ts        ← Game: loop, scenes, spawn/find/destroy, renderer, UI layer
    │   ├── game-object.ts ← GameObject base class (properties + render())
    │   ├── behavior.ts    ← Behavior<T> base class (start/update/end)
    │   ├── component.ts   ← Component base class (properties + start/update/end)
    │   ├── object-ui.ts   ← ObjectUI<T> base class (render(): HTMLElement, update)
    │   ├── lifecycle.ts   ← Lifecycle interface (contract for start/update/end)
    │   ├── input.ts       ← keyboard input (KeyboardEvent.code)
    │   ├── properties.ts  ← property types and type-checked override logic
    │   ├── scene-data.ts  ← scene JSON types + validating parser
    │   └── registry.ts    ← discovers game files with import.meta.glob
    └── game/              ← the game (example content in the template)
        ├── objects/<name>/<name>.object.ts | .behavior.ts | .ui.ts
        ├── components/<name>/<name>.component.ts
        └── scenes/<name>/index.json
```

## Design (decided with the project owner)

- **Convention over registration.** Folder name = type name. Files are found by
  `import.meta.glob` (lazy, then awaited in `Registry.load()`; lazy loading avoids circular
  import problems between the framework and game files). Every file default-exports a class.
- **An object is split into up to three files**, one class each:
  - `<name>.object.ts` (required): `extends GameObject`; `properties` defaults + `render()` that
    returns a three.js `Object3D`.
  - `<name>.behavior.ts` (optional): `extends Behavior<ObjectClass>`; `start`, `update(dt)`, `end`.
    The owner originally called this file "function"; renamed to "behavior".
  - `<name>.ui.ts` (optional; the owner had not named it yet): `extends ObjectUI<ObjectClass>`;
    HTML built with the DOM API; `anchor` = `'screen'` (positioned by CSS) or `'object'`
    (follows the object on screen).
- **Components** (Unity-like): one file each, `extends Component`; `properties` + optional
  lifecycle. Attached from the scene JSON or `game.spawn()`; read with
  `getComponent()` / `requireComponent()`.
- **Scenes**: `scenes/<name>/index.json` with `background`, `camera` and the object hierarchy
  (`type`, `name`, `position`, `rotation` in degrees, `scale`, `properties`, `components`,
  `children`). Validated at startup with path-precise error messages.
- **Properties**: a typed object of defaults (`{ speed: 10 }`), not an array of name/value
  pairs (the owner's first idea; changed so values are typed). Allowed value types:
  `string | number | boolean | number[]`. Overrides are checked by name and type at runtime.
  Runtime state that should not be set from JSON goes in plain class fields, not `properties`.
- **Frame order**: start new objects → update components then behaviors → update UIs →
  flush destroyed objects (`end()`) → pending scene switch → render → clear per-frame input.
- Objects are created only by the framework (scene files or `game.spawn()`), never with `new`
  from game code: accessing a non-initialized object throws a clear error.

## Tooling

- TypeScript ~6.0 (pinned below 6.1 because typescript-eslint supports `<6.1`), `strict`,
  `noImplicitOverride`, `verbatimModuleSyntax`.
- Vite 8 (dev server and build). `@framework` alias → `src/framework/index.ts`
  (in both `tsconfig.json` `paths` and `vite.config.ts`).
- ESLint 10 + typescript-eslint: `no-explicit-any`, `ban-ts-comment`, `no-non-null-assertion`
  are errors; unused args allowed only with a leading `_`.
- three.js comes from npm (`three` + `@types/three`), not from `../Libs/`, so a copied game is
  self-contained.
- `npm run check` must pass before committing (type check + lint). `npm run build` runs it too.

## Not done yet / ideas

- Physics (ammo.js) — likely as a `rigidbody`/`collider` component.
- Mouse/touch/gamepad input, audio, asset loading (GLTF models, textures), runtime
  `addComponent()`, scene transitions, a CLI to create a game or object from the template.
- Framework name: to be defined ("Nox Framework" is a placeholder).

## Rules for working here

- Keep the core small; add features only when a real game needs them.
- Everything in English (code, comments, docs).
- Everything typed: explicit types on public APIs; no `any` (use `unknown` and narrow it),
  no `@ts-ignore`, no non-null assertions.
- Verify changes in a browser (`npm run dev` or `npm run build && npm run preview`), not only
  with the type checker.
- When a framework decision changes, update this file and `README.md`.
