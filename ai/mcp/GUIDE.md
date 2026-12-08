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
`vehicle.speed` (m/s), `vehicle.data.camera`. Example: games/car-demo. Make the file from a model
with `make_vehicle` (it finds the wheel nodes).

## Buildings

Houses and buildings come from the building editor (`src/game/buildings/<name>.building.json`,
furniture items in `*.furniture.json`). Show one with the framework's `Building` component
(`components/building/building.component.ts`: `export { Building as default } from '@nox/framework';`)
on an object that renders an empty Group: `{ "type": "building", "properties": { "file": "<name>" } }`.
It adds the geometry and fixed colliders; doors: `building.nearestDoor(position)`,
`building.toggleDoor(door)`. Make the file with `make_building` from rooms as rectangles, and
catalog items with `make_furniture` (`zones: "auto"` adds the usual interaction area;
`colliders: "round"` or a list of shapes). The furniture editor (`/editor/furniture`) edits an
item's solid shapes and interaction areas by eye.

## Interactions

An area says where the player can do something; a script says what happens. Furniture areas
come from the furniture editor (or `add_interaction` / `make_furniture` presets: `front`, `around`,
`seat` and `bed` with an anchor, `walk-in`); scene objects get one with the `interactable`
component (`components/interactable/interactable.component.ts`:
`export { Interactable as default } from '@nox/framework';`, properties `action`, `label`, `shape`
box|round, `size`, `offset`, `rotation`, `trigger` press|enter, `facing`, `priority`). The player's
behavior sets `this.game.interactions.actor = this.node`. When the player is inside, a prompt shows
(E / gamepad B / tap) and the script `src/game/interactions/<action>.interaction.ts` runs:

```ts
import { Interaction, type InteractionEvent } from '@nox/framework';

export default class Sit extends Interaction {
  override use(event: InteractionEvent): void {
    const seat = event.anchor(); // world position + facing, or null
    if (seat !== null) event.actor.position.copy(seat.position);
    this.game.interactions.notify('You sit down.');
  }
}
```

Also `label(event)`, `canUse(event)`, `enter(event)`, `leave(event)`; `event.data` (the area's
values), `event.object` / `event.item`. In code: `game.interactions.on(action, { use() {…} })`.

## Worlds (terrain, foliage, sky)

Outdoor worlds come from the world editor (`src/game/worlds/<name>.world.json` plus its binary
heightmap, splat maps and scatter file, which only the editor writes). Show one with the
framework's `Landscape` and `Sky` components (`components/landscape/landscape.component.ts`:
`export { Landscape as default } from '@nox/framework';`, same for `sky`) on one object that renders an
empty Group: `{ "type": "landscape", "properties": { "file": "<name>" } }` and
`{ "type": "sky", "properties": { "file": "<name>" } }`. `landscape.heightAt(x, z)` gives the ground
height; `sky.hour`, `sky.fixed`, `sky.timeScale`, `sky.isNight` control the time of day. Make and
change worlds with `make_world` / `edit_world` (they write the binary files too); see them with
`describe_world`. Water and sky looks: `{op:"water", preset:"sea"}` (calm lake, sea, storm,
tropical, swamp, cartoon) and `{op:"sky", preset:"towering cumulus"}` (clear, fair weather,
overcast, storm, cartoon), then single values on top. `quality` (`low` … `ultra`) trades looks for
speed on water and clouds; `style: "stylized"` gives a cartoon look.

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

## Making what the editors make, in few tokens

These tools write the same files as the editors, validated, and answer with a few lines (what
they did and what they guessed), so you never read or write whole asset files:

| Need | Tool |
|---|---|
| What a game has | `list_assets` (editor files, models, texture sets, sounds), `describe_game` (code) |
| Understand a model | `inspect_model`: size, bottom center, nodes with centers and sizes, bones, clips |
| Read part of a file | `read_asset` with a path: `objects[name=Player]`, `wheels[0]`, `terrain.layers` |
| Change a file | `edit_asset`: `set` / `merge` / `add` / `remove` by path; scenes are checked against the code |
| A car | `make_vehicle` from a model (wheels from node names, facing, mass, seat, door) |
| A character | `make_character` from a rigged model and animation files (clips go to slots by name) |
| Furniture | `make_furniture` from a model (footprint, height, category, light, solid shapes, interaction areas) |
| Interaction areas | `add_interaction` on a furniture item (presets), or the `interactable` component on a scene object |
| A house | `make_building` from rooms as rectangles: walls, doors, windows, furniture, roof |
| Terrain | `make_world` / `edit_world` steps: hills, sculpt, plateau, road, layers, auto paint, foliage fill, water and sky (presets), time |
| See a terrain | `describe_world` (`map: true` for a height and layer grid; `points` for ground heights) |

Tips:

- Models and textures can be anywhere: the `make_*` tools copy them into the right folder.
- Coordinates are meters; north is -Z; a terrain is centered on 0.
- For a world, shape first (hills, sculpt, plateau, road), then paint (`auto_paint` uses the layer
  rules), then place foliage (`fill` follows each type's slope and layer rules).
- Place objects on a terrain at the heights `describe_world` gives for their points.
- Every tool validates before writing; read its error: it names the path and what is there.

## Workflow

1. `describe_game` and `list_assets` to see the code and the content.
2. `create_object` / `create_component` to scaffold files, then edit them with your file tools.
3. Make content with the tools above; place it with `edit_asset` on the scene
   (`{"op": "add", "path": "objects", "value": {…}}`) or `write_scene`.
4. `check_game`, then `npm run check` at the repository root (types, lint, tests).
5. The person fine-tunes by eye in the editors (`npm run dev` in the game folder, then `/editor`):
   scene, vehicle, character, building, furniture and world editors open the same files.

## What people do better in the editors

Judging by eye: aligning items to hands in animations, keyframes, the exact look of a terrain,
fine placement of furniture and props, the exact shape of collision and interaction areas. Make a good first version with the tools, say what to
check, and let the person adjust it in the editors.
