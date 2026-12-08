# Nox guide for AI assistants

Read this before creating or changing a game. It is short on purpose: use the tools to get the
details of a specific game instead of reading every file.

## Repository

```
packages/framework/   @nox/framework — runtime (Game, GameObject, Behavior, Component, ObjectUI)
packages/formats/     @nox/formats — file formats (zod) + JSON Schemas
packages/cli/         @nox/cli — `npm run nox -- …` (create/describe/check)
engine/scene-editor/  scene editor (served at /editor/scene by `npm run dev` in a game; /editor lists all editors)
engine/vehicle-editor/, engine/character-editor/, engine/building-editor/  /editor/vehicle, /editor/character, /editor/building
templates/game/       template copied by create_game
games/<name>/         one game per folder
ai/mcp/               this MCP server
```

Rules: everything in English; TypeScript strict; no `any`, no `@ts-ignore`, no `!` assertions;
games must be original (never recreate an existing game).

## A game

```
games/<game>/src/
├── main.ts                                   boots the game (do not change usually)
└── game/
    ├── objects/<type>/<type>.object.ts       class extends GameObject: properties + render()
    ├── objects/<type>/<type>.behavior.ts     class extends Behavior<T>: start/update(dt)/end   (optional)
    ├── objects/<type>/<type>.ui.ts           class extends ObjectUI<T>: render(): HTMLElement   (optional)
    ├── components/<name>/<name>.component.ts class extends Component: properties + lifecycle
    └── scenes/<scene>/index.json             objects of the scene (format: get_format_schema("scene"))
```

Folder name = type name used in scenes. Each file default-exports one class. Nothing to register.

## API cheat sheet

```ts
import { GameObject, Behavior, Component, ObjectUI } from '@nox/framework';

export default class Car extends GameObject {
  override properties = { color: '#d62828', turnSpeed: 120 }; // defaults; scenes override them
  render(): Object3D { /* build and return a three.js object */ }
}

export default class CarBehavior extends Behavior<Car> {
  override start(): void {}
  override update(dt: number): void {
    this.object.properties.turnSpeed;          // typed
    this.node.position;                         // the Object3D from render()
    this.game.controls.isDown('jump');          // actions: keyboard + gamepad + touch (see below)
    this.input.isDown('KeyW');                  // raw keyboard only
    this.object.requireComponent(Speed);        // or getComponent (may be undefined)
    this.game.spawn(Crate, { position: [0, 1, 0], properties: { color: '#fff' },
                             components: [{ type: Lifetime, properties: { seconds: 3 } }] });
    this.game.find('Player');                   // by name; findAll(Class), findOfType(Class, name)
    this.game.camera; this.game.time; this.game.loadScene('level-2');
    this.object.destroy();                      // removed at the end of the frame
  }
  override end(): void {}
}

export default class Speed extends Component {
  override properties = { max: 12 };
  current = 0;                                  // runtime state: plain field, not a property
  override update(dt: number): void {}
}

export default class CarUI extends ObjectUI<Car> {
  override anchor = 'object' as const;          // or 'screen' (default, position with CSS)
  override anchorOffset: [number, number, number] = [0, 1.8, 0];
  render(): HTMLElement { return document.createElement('div'); }
  override update(dt: number): void {}
}
```

Property values: `string | number | boolean | number[]`. Hex color strings (`"#rrggbb"`) get a
color picker in the editor. Keys: `KeyboardEvent.code` (`"KeyW"`, `"ArrowUp"`, `"Space"`).
Frame order: controls → start new objects → components.update → behaviors.update → physics →
UIs → destroy → render.

## Player input: `game.controls`

Read **actions** (0…1), not devices, so a game works on computer, gamepad and phone:
`controls.define('jump', { label: 'Jump', keys: ['Space'], gamepad: ['A'] })` once, then
`isDown / wasPressed / wasReleased / value(name)` and `axis(negative, positive)` (-1…1).
On-screen buttons: `controls.touch.add({ id, group, kind: 'button', action, label, placement: { x, y, size } })`
and `touch.showGroup(group)`. The framework has **no settings menu** on purpose: remapping
(`keyboard/gamepad.capture()` + `set()`), sensitivity (`gamepad.sensitivity`, `deadzone`,
`touch.sensitivity`), touch steering (`touch.steering`: buttons, joystick, wheel, tilt), moving
on-screen controls (`touch.place()`, `touch.editing`) and saving (`controls.persist(key)`) are an
API the game's own UI calls. Details: packages/framework/README.md, "Player controls".

## Vehicles

Vehicles come from the vehicle editor (`src/game/vehicles/<name>.vehicle.json`). Make them
drivable with the framework's `Vehicle` component (`components/vehicle/vehicle.component.ts`:
`export { Vehicle as default } from '@nox/framework';`) on an object that renders an empty Group:
`{ "type": "vehicle", "properties": { "file": "<name>", "player": true } }`. `player: false` →
drive it from code through `vehicle.input` (`throttle`, `brake`, `steer`, `handbrake`). Read
`vehicle.speed` (m/s), `vehicle.data.camera`. Example: games/car-demo.

## Buildings

Houses and buildings come from the building editor (`src/game/buildings/<name>.building.json`,
furniture items in `*.furniture.json`). Show one with the framework's `Building` component
(`components/building/building.component.ts`: `export { Building as default } from '@nox/framework';`)
on an object that renders an empty Group: `{ "type": "building", "properties": { "file": "<name>" } }`.
It adds the geometry and fixed colliders; doors: `building.nearestDoor(position)`,
`building.toggleDoor(door)`. Leave drawing walls and placing furniture to the person.

## Worlds (terrain, foliage, sky)

Outdoor worlds come from the world editor (`src/game/worlds/<name>.world.json` plus its binary
heightmap, splat maps and scatter file, which only the editor writes). Show one with the
framework's `Landscape` and `Sky` components (`components/landscape/landscape.component.ts`:
`export { Landscape as default } from '@nox/framework';`, same for `sky`) on one object that renders an
empty Group: `{ "type": "landscape", "properties": { "file": "<name>" } }` and
`{ "type": "sky", "properties": { "file": "<name>" } }`. `landscape.heightAt(x, z)` gives the ground
height; `sky.hour`, `sky.fixed`, `sky.timeScale`, `sky.isNight` control the time of day. You may edit
the JSON settings (water, atmosphere, clouds, time, foliage rules); leave sculpting, painting and
placing models to the person.

## Scenes

```json
{
  "background": "#87ceeb",
  "camera": { "position": [0, 5, 10], "lookAt": [0, 0, 0], "fov": 60 },
  "folders": ["Enemies"],
  "objects": [
    { "type": "car", "name": "Player", "position": [0, 0, 0], "rotation": [0, 90, 0],
      "components": [{ "type": "vehicle", "properties": { "file": "sports-car" } }] },
    { "type": "crate", "folder": "Enemies", "position": [3, 0.5, 0] }
  ]
}
```

Rotation is in degrees. `folder` is only organization (editor). `children` exist but prefer
building hierarchies inside an object's `render()`.

## Workflow

1. `describe_game` to see the types, components, properties and scenes.
2. `create_object` / `create_component` to scaffold files, then edit them with your file tools.
3. Change scenes with `write_scene` (validated against the code) or let the person use the
   scene editor (`npm run dev` in the game folder, then open `/editor/scene`; `/editor/vehicle`, `/editor/character`, `/editor/building` and `/editor/world` for vehicles, characters,
   buildings and terrain).
4. `check_game`, then `npm run check` at the repository root (types, lint, tests).

## What people do better in the editors

Placing objects precisely, tuning values by eye, aligning items to hands in animations, setting
up wheels, doors and seats, drawing walls, sculpting and painting terrain, placing grass and trees.
Prefer leaving those to the editors (scene, vehicle, character, building and world editors) and
focus on code, structure and logic.
