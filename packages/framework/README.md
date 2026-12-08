# Nox Framework

A small TypeScript framework for 3D browser games, built on [three.js](https://threejs.org/).

Games are made of **objects** (things in the world), **components** (reusable pieces of data and
logic you attach to objects, like in Unity) and **scenes** (JSON files describing which objects
exist and their initial properties). The framework finds your files by naming convention and
calls your code (`start`, `update`, `end`) at the right time.

## Getting started

Requirements: [Node.js](https://nodejs.org/) 20.19+ or 22.12+.

From the repository root:

```sh
npm install                         # once
npm run nox -- new game my-game     # creates games/my-game from templates/game
npm run dev -w @nox/game-my-game    # the game at /, the editors at /editor
```

The page reloads every time you save a file. Useful commands (repository root):

| Command | What it does |
|---|---|
| `npm run nox -- new object <game> <name> [--ui]` | Creates an object type (object + behavior [+ ui] files) |
| `npm run nox -- new component <game> <name>` | Creates a component |
| `npm run nox -- new scene <game> <name>` | Creates an empty scene |
| `npm run nox -- check [game]` | Validates scenes against the game's code |
| `npm run check` | Type checks, lints and tests everything |
| `npm run build -w @nox/game-<name>` | Builds a game into `games/<name>/dist/` |

## Project structure

```
games/my-game/
├── index.html                 ← the page; loads src/main.ts
├── package.json               ← depends on @nox/framework (this package)
├── vite.config.ts             ← adds the editors (/editor) in dev
└── src/
    ├── main.ts                ← boots the game (start scene, or ?scene=<name>)
    ├── style.css
    └── game/                  ← YOUR GAME
        ├── objects/
        │   └── car/
        │       ├── car.object.ts      ← properties + 3D representation (required)
        │       ├── car.behavior.ts    ← code: start / update / end (optional)
        │       └── car.ui.ts          ← HTML on top of the game (optional)
        ├── components/
        │   └── speed/
        │       └── speed.component.ts
        └── scenes/
            └── main/
                └── index.json         ← objects of the scene and their initial properties
```

The **folder name is the type name** used in scene files: `objects/car/` is the type `"car"`,
`components/speed/` is the component `"speed"`. Each file must be named after its folder and
**default-export** a class.

## Objects

### `<name>.object.ts`: properties and 3D representation

```ts
import { BoxGeometry, Mesh, MeshStandardMaterial, type Object3D } from 'three';
import { GameObject } from '@nox/framework';

export default class Crate extends GameObject {
  // Default values. Scene files and game.spawn() can override them.
  override properties = {
    size: 1,
    color: '#b5835a',
  };

  // Called once. Returns the three.js object that represents this object in the world.
  render(): Object3D {
    const { size, color } = this.properties;
    return new Mesh(new BoxGeometry(size, size, size), new MeshStandardMaterial({ color }));
  }
}
```

Property values can be `string`, `number`, `boolean` or `number[]`. They are fully typed:
`this.object.properties.size` is a `number` everywhere.

### `<name>.behavior.ts`: lifecycle code

```ts
import { Behavior } from '@nox/framework';
import type Car from './car.object';

export default class CarBehavior extends Behavior<Car> {
  override start(): void {
    // Once, before the first update. Every object of the scene already exists.
  }

  override update(dt: number): void {
    // Every frame. dt = seconds since the previous frame.
    if (this.input.isDown('KeyW')) this.node.translateZ(-5 * dt);
  }

  override end(): void {
    // Once, when the object is destroyed or the scene changes.
  }
}
```

Available inside a behavior:

| Member | What it is |
|---|---|
| `this.object` | The object (typed: `Car`), with its `properties` |
| `this.node` | The three.js object returned by `render()` (position, rotation, ...) |
| `this.game` | The game: `spawn()`, `find()`, `loadScene()`, `camera`, `scene`, `time` |
| `this.input` | Keyboard: `isDown()`, `wasPressed()`, `wasReleased()`, `axis()` |

### `<name>.ui.ts`: HTML UI

Built with the regular DOM API. `render()` is called once; `update()` every frame.

```ts
import { ObjectUI } from '@nox/framework';
import type Car from './car.object';

export default class CarUI extends ObjectUI<Car> {
  override anchor = 'object' as const;               // follow the object on screen
  override anchorOffset: [number, number, number] = [0, 2, 0];

  render(): HTMLElement {
    const tag = document.createElement('div');
    tag.textContent = this.object.name;
    return tag;
  }
}
```

With `anchor = 'screen'` (the default) the element is placed in the UI layer and you position it
with CSS (e.g. a HUD in a corner).

## Components

One file per component. A component has `properties` and may also have `start`, `update`, `end`.

```ts
import { Component } from '@nox/framework';

export default class Spin extends Component {
  override properties = { speed: 90 };   // degrees per second

  override update(dt: number): void {
    this.node.rotation.y += (this.properties.speed * Math.PI / 180) * dt;
  }
}
```

Read a component from an object's code:

```ts
const speed = this.object.requireComponent(Speed); // throws if missing
const spin = this.object.getComponent(Spin);       // Spin | undefined
```

## Scenes

`scenes/<name>/index.json` lists the objects of the scene, their hierarchy and initial values:

```json
{
  "background": "#87ceeb",
  "camera": { "position": [0, 5, 10], "lookAt": [0, 0, 0], "fov": 60 },
  "objects": [
    {
      "type": "car",
      "name": "Player",
      "position": [0, 0, 0],
      "rotation": [0, 90, 0],
      "scale": [1, 1, 1],
      "properties": { "color": "#d62828" },
      "components": [{ "type": "speed", "properties": { "max": 14 } }],
      "children": []
    }
  ]
}
```

- Only `type` is required. `name` defaults to the type.
- `folder` (e.g. `"Enemies/Wave 1"`) and the top-level `folders` list only organize objects in
  the scene editor; they do not affect the game.
- Edit scenes visually with the scene editor: run the game with `npm run dev` and open `/editor/scene`.
  The full format is in `packages/formats` (JSON Schema: `schemas/scene.schema.json`, which also
  gives autocompletion in VS Code).
- `rotation` is in **degrees**. Transform values you omit keep what `render()` set.
- Unknown types, unknown properties and values of the wrong type are reported as errors
  when the game starts, with the exact place in the file.

Change scene from code with `this.game.loadScene('level-2')`.

## Creating and destroying objects at runtime

```ts
import Crate from '../crate/crate.object';
import Lifetime from '../../components/lifetime/lifetime.component';

const crate = this.game.spawn(Crate, {
  position: [0, 1, 0],
  properties: { color: '#ff0000' },            // typed: only Crate's properties are allowed
  components: [{ type: Lifetime, properties: { seconds: 3 } }],
});

crate.destroy(); // removed at the end of the frame; end() is called
```

## Loading models (glTF)

`game.assets` loads `.gltf` / `.glb` files. Each URL is downloaded once; every call returns an
independent copy (skeletons included), so many objects can use the same model. Files in the
game's `public/` folder are served from the root (`public/models/car.glb` is `/models/car.glb`).

```ts
// car.behavior.ts
override start(): void {
  void this.game.assets.model('/models/car.glb').then(({ scene }) => this.object.node.add(scene));
}
```

`render()` is synchronous, so models are added from `start()` (or earlier with
`await game.assets.preload([...])`). Assets are freed when the object is destroyed.

## Physics

Physics uses [Rapier](https://rapier.rs/) and is always on: `game.physics`. Objects take part by
having a `RigidBody` component. Expose it in your game with a one-line file,
`components/rigid-body/rigid-body.component.ts`:

```ts
export { RigidBody as default } from '@nox/framework';
```

```json
{ "type": "ground", "position": [0, -0.01, 0],
  "components": [{ "type": "rigid-body", "properties": { "type": "fixed", "size": [80, 0.02, 80] } }] }
```

- `type`: `dynamic` (gravity and collisions move it), `fixed` (never moves) or `kinematic`
  (your code moves the node; it pushes dynamic bodies).
- `shape`: `box` (`size` = full width, height, depth), `sphere` (`radius`) or `capsule`.
- `friction`, `restitution` (bounciness).
- The collider is centered on the object's position, and the object must be a direct child of the
  scene (not nested in another object). Dynamic bodies overwrite the node's position and rotation,
  so do not also move them from code (no `Spin` on a dynamic crate).
- The simulation runs at a fixed 60 Hz step whatever the frame rate. Use
  `this.object.requireComponent(RigidBody).rapierBody` for forces and velocity, and
  `gravity: [x, y, z]` in `Game.create()` options to change gravity.

## Frame order

Every frame the framework:

1. calls `start()` on objects created since the last frame (components first, then the behavior);
2. calls `update(dt)` on every object (components first, then the behavior);
3. calls `update(dt)` on every UI and moves object-anchored UIs;
4. destroys the objects marked with `destroy()` (calling `end()`);
5. switches scene if `loadScene()` was called;
6. renders the scene.

## Rules

- TypeScript `strict`; `any`, `@ts-ignore` and non-null assertions (`!`) are lint errors.
- Everything in English.
- The framework lives once in `packages/framework/` and every game depends on it, so a fix
  here reaches every game.
