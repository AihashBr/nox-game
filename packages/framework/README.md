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
| `this.input` | Raw keyboard: `isDown()`, `wasPressed()`, `wasReleased()`, `axis()`. Prefer `this.game.controls` (keyboard, gamepad and touch; see [Player controls](#player-controls)) |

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

Files inside `src/game/` (e.g. the models the vehicle editor imports into `src/game/vehicles/`)
are loaded by their project path, `game.assets.model('/src/game/vehicles/car.glb')`: the
registry knows where each one ends up in a build (`game.assets.url(path)`).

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

## Player controls

`game.controls` turns every device into named **actions** with values from 0 to 1: the keyboard
(computer), gamepads and the touch screen (phones, tablets: on-screen controls). Game code reads
actions, never devices, so the same code works everywhere.

```ts
// Once (e.g. in a behavior's start()): the action and its default bindings.
this.game.controls.define('jump', { label: 'Jump', keys: ['Space'], gamepad: ['A'] });

// Every frame:
const { controls } = this.game;
if (controls.wasPressed('jump')) …                     // also isDown(), wasReleased()
const gas = controls.value('vehicle.accelerate');      // 0…1, analog with triggers and sticks
const steer = controls.axis('vehicle.steer-left', 'vehicle.steer-right'); // -1…1
controls.device;                                       // 'keyboard' | 'gamepad' | 'touch'
```

Gamepad inputs use Xbox names (`A`, `B`, `X`, `Y`, `LB`, `RB`, `LT`, `RT`, `Back`, `Start`, `LS`,
`RS`, `DpadUp`…, `LeftStickLeft`, `LeftStickRight`, `LeftStickUp`, `RightStickDown`…); on a
PlayStation pad `A` is ✕, `B` ○, `X` □, `Y` △. The device switches by itself to the one the player
touched last; on-screen controls only show on touch screens.

### Settings: an API, no menu

The framework has **no settings screen**. Each game builds its own, its own way, with this API:

| What | API |
|---|---|
| List actions and bindings | `controls.actions` → `{ name, label, keys, gamepad, defaultKeys, defaultGamepad }[]`; `keyName('KeyW')` → `"W"` |
| Remap keys (computer) | `await controls.keyboard.capture()` (next key pressed, `{ signal }` to cancel) then `controls.keyboard.set(action, [code])`; `keyboard.reset(action?)`, `keyboard.actionsUsing(code)` for conflicts |
| Remap the gamepad | `await controls.gamepad.capture()` then `controls.gamepad.set(action, [input])`; `gamepad.reset(action?)` |
| Gamepad sensitivity | `controls.gamepad.sensitivity` (0.25…4, 1 = linear), `controls.gamepad.deadzone` (0…0.9) |
| Touch sensitivity | `controls.touch.sensitivity` (0.25…4): joystick, steering wheel and tilt |
| Touch steering type | `controls.touch.steering = 'buttons' \| 'joystick' \| 'wheel' \| 'tilt'`; for `tilt` call `await controls.touch.requestTiltPermission()` from a tap (iPhone), and `touch.calibrateTilt()` to make the current angle "straight" |
| Move / resize on-screen controls | `controls.touch.widgets` (id, label, placement…), `controls.touch.place(id, { x, y, size })` (x, y = center as 0…1 of the screen, size in px), `touch.resetLayout(id?)`; or `controls.touch.editing = true` and the player drags them |
| Look of on-screen controls | CSS: every control has the class `nox-touch-widget` and `data-nox-widget="<id>"` |
| Save / load | `controls.persist('my-game')` (localStorage, once at startup), or `controls.settings` (plain JSON) + `controls.applySettings(json)`; `controls.onChange(fn)`, `controls.resetSettings()` |

Sensitivity is a response curve, `value = input^(1 / sensitivity)`: a full movement always gives
the full value; above 1 small movements count more, below 1 the center is finer. Games add their
own on-screen buttons with `controls.touch.add({ id, group, kind: 'button', action, label,
placement })` and show them with `touch.showGroup(group)` / `hideGroup(group)`.

## Vehicles

The `Vehicle` component drives a 4-wheel vehicle made with the vehicle editor
(`src/game/vehicles/<name>.vehicle.json` plus its model): Rapier's ray-cast vehicle controller
with the file's mass, center of mass, suspension, engine, brakes and handbrake. Expose it with
`components/vehicle/vehicle.component.ts`:

```ts
export { Vehicle as default } from '@nox/framework';
```

```json
{ "type": "car", "name": "Player", "position": [0, 0.1, 0],
  "components": [{ "type": "vehicle", "properties": { "file": "sports-car" } }] }
```

- The object renders an empty `Group` (the component adds the model), faces -Z and is a direct
  child of the scene. The scene editor shows the vehicle's model.
- `player: true` (default): driven with `game.controls`, actions `vehicle.accelerate`,
  `vehicle.brake` (reverses when stopped), `vehicle.steer-left` / `vehicle.steer-right`,
  `vehicle.handbrake`, `vehicle.reset` (back on the wheels): W A S D / arrows, Space, R; RT, LT,
  left stick, A, Y; and on-screen pedals and steering on phones (group `vehicle`).
  `defineVehicleControls(game.controls)` declares them early, for a settings screen.
- `player: false`: drive it from code (AI) with `vehicle.input` (`throttle`, `brake`, `steer`,
  `handbrake`). It can change at any time (getting in and out).
- Read `vehicle.speed` (m/s, `* 3.6` = km/h), `vehicle.grounded`, `vehicle.data` (the file, e.g.
  `data.camera` for a chase camera), `vehicle.physics.body` (Rapier body); call `vehicle.reset()`.
- Not used yet: seats, doors and enter/exit animations, engine sound, deformation.

## Buildings

The `Building` component shows a house or building made with the building editor
(`src/game/buildings/<name>.building.json`, its furniture in `*.furniture.json`, models and
textures in the same folder). Expose it with `components/building/building.component.ts`:

```ts
export { Building as default } from '@nox/framework';
```

```json
{ "type": "house", "name": "House", "position": [-18, 0, -14], "rotation": [0, 25, 0],
  "components": [{ "type": "building", "properties": { "file": "demo-house" } }] }
```

- The object renders an empty `Group` and is a direct child of the scene. The scene editor shows
  the building.
- It builds walls, openings (window glass, door leaves), rooms, stairs, roofs, furniture and lamp
  lights, with PBR materials (color, normal, roughness, metalness, ORM, AO, bump and emissive
  maps; texture repeat in meters).
- `collisions: true` (default, needs `game.physics`): one fixed body with trimesh colliders for
  walls, floors, stairs and roofs, the solid shapes of furniture with collision (boxes, cylinders,
  spheres and capsules drawn in the furniture editor, or one footprint box), and a box per door
  leaf that turns off while the door is open.
- The interaction areas of its furniture (furniture editor) are added to `game.interactions`
  (`building.interactionZones`), so the player can sit on its chairs or read at its bookshelves.
- Doors: `building.doors` (every door: `open`, `amount` 0–1), `building.nearestDoor(position)`
  (openable doors only), `building.setDoorOpen(door, open)`, `building.toggleDoor(door)`; doors
  swing open in 0.6 s.
- `building.model` (`root`, `levels`, `lights`) and `building.data` (the file) for anything else.
  `BuildingKit` builds the same model outside a game (the building editor and scene editor use it).

## Interactions

Areas where the player can do something: when the player is inside one, a prompt shows (“E  Read”,
the gamepad's B, or “Tap” on touch screens; it can be clicked) and pressing the `interact` action
runs a script. The area says where and what; the script says what happens, so one script serves
every bookshelf, chair or door that uses its action.

- Furniture gets its areas from the furniture editor (box or round, position, size, facing,
  priority, an optional anchor where a character sits or lies, values for the script).
- Scene objects get one with the `Interactable` component
  (`components/interactable/interactable.component.ts`: `export { Interactable as default } from
  '@nox/framework';`), properties `action`, `label`, `shape`, `size`, `offset`, `rotation`,
  `trigger`, `facing`, `priority`.
- Set the player: `game.interactions.actor = this.node` (in the player's behavior `start()`).
- Scripts: `src/game/interactions/<action>.interaction.ts`, a default-exported class extending
  `Interaction`. Override `use(event)`, and if needed `label(event)` (prompt text when the area has
  none), `canUse(event)` (`false` hides the prompt), `enter(event)` and `leave(event)`.
  `event.data` holds the area's values, `event.anchor()` the anchor in world space,
  `event.object` / `event.item` where the area comes from, `event.actor` the player.

```ts
// src/game/interactions/read.interaction.ts
import { Interaction, type InteractionEvent } from '@nox/framework';

export default class Read extends Interaction {
  override use(event: InteractionEvent): void {
    this.game.interactions.notify(`You read “${String(event.data['book'] ?? 'a book')}”.`);
  }
}
```

- `trigger: "enter"` areas run `use()` as soon as the player walks in (checkpoints, traps).
- `game.interactions.on(action, { use() {…} })` handles an action in code instead of a file.
- `notify(text, seconds)` shows a short message; `prompt` (`"world"`, `"screen"` or `"none"` to
  draw your own from `focused` / `onFocus()`); `enabled`; `debug = true` draws every area;
  `handle.enabled = false` turns one area off and `handle.label` changes its prompt.
- Areas count from their bottom and up to 0.5 m below it (`ZONE_FLOOR_TOLERANCE`), for uneven
  ground.

## Worlds: terrain, foliage, sky

Outdoor worlds come from the world editor (`src/game/worlds/<name>.world.json`, with its heightmap,
splat maps, scatter file, textures and models in the same folder). Put two components on one
object that renders an empty `Group` and is a direct child of the scene:

```ts
// components/landscape/landscape.component.ts
export { Landscape as default } from '@nox/framework';
// components/sky/sky.component.ts
export { Sky as default } from '@nox/framework';
```

```json
{ "type": "world", "name": "World",
  "components": [
    { "type": "landscape", "properties": { "file": "demo-world" } },
    { "type": "sky", "properties": { "file": "demo-world" } }
  ] }
```

- `Landscape` draws the terrain (up to 9 PBR texture layers blended by the painted splat maps),
  the foliage (instanced meshes in 32 m cells, culled by distance, swaying in the wind) and the
  water.
- `collisions: true` (default, needs `game.physics`) adds a heightfield collider and a cylinder per
  instance of foliage types with `collision: "trunk"`. Physics waits while the terrain loads, so
  nothing falls through it.
- `landscape.heightAt(x, z)`: the ground height at a world position, to place things on it.
- Water (`water` in the world file): Gerstner waves that move the surface, a per-pixel normal with
  ripples, sky and sun reflections with fresnel, color by depth (clear shallows, dark deep water),
  foam on the shore and wave crests, and light patterns (caustics) on the ground below. `quality`:
  `low` (flat, cheapest), `medium`, `high` (a mirror reflection of the world) or `ultra` (also
  refraction); `style`: `realistic` or `stylized` (flat bands of color, cartoon foam). Every look is
  a setting: colors, opacity, clarity, wave height, length, choppiness, wind direction, speed,
  reflections, refraction, sun glints, foam, caustics. `WaterSurface` is the same surface outside
  a game.
- `Sky` draws a physically based sky (sun, moon, stars) and volumetric clouds ray-marched at a lower
  resolution and blended over frames (cumulus with towering tops and anvils, high cirrus, silver
  linings, light scattered inside the clouds, their shadows on the ground). `clouds.quality`
  (`low`…`ultra`) and `resolution` trade looks for speed; `style: "stylized"` gives cartoon clouds
  and sky bands. It adds the sun (or moon) light, dimmed by clouds over it, with shadows that follow
  the camera, and a sky light. It also sets a fog in the color of the sky and ACES tone mapping.
  `system.environment(renderer)` gives a cube map of the sky for reflections.
- Sky properties: `lights`, `fog` and `shadowDistance`.
- Time: `sky.hour` (0–24, read or set), `sky.fixed` (stop the day/night cycle) and `sky.timeScale`.
  `sky.isNight` is true between dusk and dawn. The day lasts `time.dayMinutes` real minutes, unless
  the file fixes the time.
- `loadLandscape()` and `SkySystem` build the same things outside a game (the world and scene
  editors use them).

## Frame order

Every frame the framework:

1. reads the player's controls (`game.controls`);
2. calls `start()` on objects created since the last frame (components first, then the behavior);
3. calls `update(dt)` on every object (components first, then the behavior);
4. updates the interaction areas (prompt, the `interact` action, scripts);
5. steps the physics (fixed 60 Hz steps; vehicles act before each step);
6. calls `update(dt)` on every UI and moves object-anchored UIs;
7. destroys the objects marked with `destroy()` (calling `end()`);
8. switches scene if `loadScene()` was called;
9. renders the scene.

## Rules

- TypeScript `strict`; `any`, `@ts-ignore` and non-null assertions (`!`) are lint errors.
- Everything in English.
- The framework lives once in `packages/framework/` and every game depends on it, so a fix
  here reaches every game.
