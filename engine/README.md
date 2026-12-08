# Engine — Nox tools

Visual tools for making games with the [Nox framework](../packages/framework/README.md).

## Why

Some work is easy for a person and expensive or imprecise for an AI: placing objects, tuning
values by eye, aligning an axe to a hand in every animation, choosing which mesh is the front-left
wheel, drawing the walls of a house. Those are things the person "has in mind"; describing them in
text to an AI takes many round trips and many tokens.

So the split is:

- **People use the editors** for visual and hands-on work.
- **AI writes the code** (behaviors, components, game logic) and uses the
  [MCP server](../ai/mcp/README.md) to read and change the same files safely.

Every editor saves a **plain JSON file** in a documented format
([`@nox/formats`](../packages/formats/README.md)): validated, versioned, readable by people and
AI, with a JSON Schema for autocompletion. The runtime reads those files through generic,
configurable components, so nothing generated has to be edited by hand.

## Tools

| Tool | Folder | Status | Saves | Used at runtime by |
|---|---|---|---|---|
| Scene editor | [`scene-editor/`](scene-editor/README.md) | ✅ working | `scenes/<name>/index.json` | `Game` (loads scenes) |
| Character editor | [`character-editor/`](character-editor/README.md) | ✅ working (attachments and keyframes included) | `*.character.json` | `character` / `npc` components (planned) |
| Vehicle editor | [`vehicle-editor/`](vehicle-editor/README.md) | ✅ working | `*.vehicle.json` | `Vehicle` component (framework) |
| Building editor | [`building-editor/`](building-editor/README.md) | ✅ working (interiors, furniture, PBR materials) | `*.building.json`, `*.furniture.json` | `Building` component (framework) |
| Furniture editor | [`furniture-editor/`](furniture-editor/README.md) | ✅ working (solid shapes, interaction areas, anchors, test player) | `*.furniture.json` | `Building` component, `game.interactions` (framework) |
| World editor | [`world-editor/`](world-editor/README.md) | ✅ working (sculpt, paint, model brush, water, sky, clouds, day/night) | `*.world.json` + `.r16`, splat PNGs, `.scatter.bin` | `Landscape` and `Sky` components (framework) |

## Architecture

- **Each tool is a web app** (TypeScript, three.js, Vite) in its own folder. It runs in the
  browser during development, which keeps it fast to build and easy to debug.
- **No desktop app.** Each tool is served by the game's own Vite dev server and saves files
  through a plugin of that server (the browser itself cannot write to disk). Nothing to install
  besides the project. Each tool folder keeps its source and a `README.md`.
- **Shared editor kit** (`editor-kit/`, started: DOM helpers, form fields, dialogs, the asset editor
  plugin, and the workbench look shared by every editor — menu bar, toolbar, docked panels with
  tabs, resizable splits, floating view tools, status bar, icons, inspired by desktop game engine
  editors): viewport, orbit camera, gizmo and undo/redo still to move into it.

## Scene editor

Working now: see [`scene-editor/README.md`](scene-editor/README.md).

- Renders the game's real objects (the same `render()` code), without running their logic.
- Folders to organize objects. There is no scene hierarchy: an object builds its own internal
  hierarchy in `render()`, so the scene stays a flat, folder-organized list.
- Move / rotate / scale gizmo with snapping, inspector generated from each class's typed
  `properties` (numbers, text, booleans, color pickers), components, undo/redo, duplicate, delete.
- Saves readable JSON; the running game reloads automatically; **Play** opens the game on the
  current scene.

Objects with a `vehicle` component show the vehicle's model.

Next: place routes (NPC paths with stop points) and prefabs, multi-select, copy/paste between
scenes, place characters/vehicles/buildings made with the other editors.

## Character editor (working, see its README)

Format: `character` in `@nox/formats` (`*.character.json`).

- **Model**: load a rigged GLB/GLTF; preview with orbit camera and skeleton view; scale and
  collision capsule (height, radius) shown as an overlay.
- **Animation slots**: one drop zone per preset slot — idle; walk / run / crouch in four
  directions; jump, fall, land; aim, shoot, reload, melee; hit, death; enter / exit vehicle, drive —
  plus custom slots. Drop a file, pick the clip, set speed, loop, root motion, and preview.
- **Weapon animation sets** ✅: one set per weapon kind (pistol, rifle, melee, or any name) with the
  same slots (walk with a rifle, aim, shoot, reload…); empty slots fall back to the unarmed ones.
- **Attachments** ✅ (weapon, axe, backpack…): add a model, choose the bone, place it with the
  gizmo, say which animation set it uses when held. Per animation: keyframes that offset the item,
  hide it in some animations.
- **Timeline** ✅: open an animation, play / pause / scrub; one track per item, per adjusted bone and
  for the whole model; moving the selection with the gizmo sets a keyframe at the playhead; drag
  keyframes in time, edit their values.
- **Animation tweaks** ✅: bone tracks (additive or replace) with keyframes, e.g. close the hand
  around the axe handle during `melee`, so the animation fits the item and the item fits the animation.
- **Movement and camera**: walk/run/crouch speed, turn speed, jump height, acceleration, which
  moves are allowed; camera mode (third person, first person, top-down), offset, field of view —
  with a **test mode** that lets you walk the character around inside the editor.
- **Role**: player or NPC. NPCs get the NPC section: default mode (idle, follow route, follow
  target, wander), target name, follow distance, detection radius and reaction (ignore, follow,
  flee, attack), return to route, hostile.
- **Routes**: positions live in the world, so routes are edited in the **scene editor** (a route
  object with draggable points). Each point: stop or pass through, wait time, action to play,
  direction to face, speed to the next point; loop / ping-pong / once.
- Saves `*.character.json`. At runtime a `character` component (player controller) or an `npc`
  component (AI) reads it.

## Vehicle editor (working, see its README)

Format: `vehicle` in `@nox/formats` (`*.vehicle.json`).

- Load a GLB; wheels are auto-detected from mesh names and assigned to front-left, front-right,
  rear-left, rear-right; radius, width, steering, drive, brake and handbrake per wheel.
- Suspension per wheel (rest length, travel, stiffness, damping), mass and center of mass (gizmo),
  engine (max speed, reverse speed, acceleration, brake force, steering angle).
- **Test drive** inside the editor to tune the suspension by feel.
- **Enterable vehicles**: seats (driver and passengers) placed with a ghost character, exit
  positions, doors (pick the door mesh, place the hinge, preview the opening angle), and the
  character animations used to enter and exit.
- Camera settings for driving.
- **Deformation** level (how much the body dents) and **engine sound** (base sound, pitch range).
- Door entry: where the character stands when the enter animation starts, and which way it faces.
- 4 wheels for now; trucks with more axles will come as format version 2.

## Building editor (working)

Formats: `building` (`*.building.json`) and `furniture` (`*.furniture.json`) in `@nox/formats`.
Build-mode style editing of houses and buildings, with or without an interior:

- Levels; walls drawn corner by corner or as rooms (closed walls become rooms by themselves);
  doors, windows and openings dragged along walls; stairs (holes in the floor above); flat,
  gable, hip and shed roofs.
- Paint wall faces, floors, ceilings and roofs with PBR materials (color, normal, roughness,
  metalness, ORM, AO, bump, emissive maps, repeat in meters), imported as texture sets.
- Furniture catalog of imported models (category, placement on floor / wall / surface /
  ceiling, collision, lamps with lights), placed with a ghost preview and tints.
- Cutaway / walls down / top views, levels, time of day, walk-through, undo/redo.
- At runtime the framework's `Building` component builds the same geometry (shared `BuildingKit`)
  with colliders and doors that open. Details in [`building-editor/README.md`](building-editor/README.md).

## Furniture editor (working)

Format: `furniture` (`*.furniture.json`), the building editor's catalog items. Edits what is hard
to type: the item fitted to its model, its solid shapes (boxes, cylinders, spheres, capsules, one
per model part if wanted) and its interaction areas (box or round, presets in front / around /
seat / bed / walk-in, anchors where a character sits or lies, values for the script), with a pink
test player that shows which area the interact key would use. The logic lives in scripts
(`src/game/interactions/<action>.interaction.ts`), one per action, run by the framework's
`game.interactions`. Details in [`furniture-editor/README.md`](furniture-editor/README.md).

## World editor (working)

Format: `world` (`*.world.json`) in `@nox/formats`, with a 16-bit heightmap (`.r16`), splat map
PNGs (weights of up to 9 texture layers) and a scatter file (the placed models), all written by the
editor.

- Sculpt brushes: raise / lower, smooth, flatten, noise, erode; size, strength and falloff.
- Texture layers imported as PBR texture sets (color, normal, roughness, AO / ORM), painted with a
  brush or by slope and height rules (auto paint).
- Model brush for the user's own models (grass, flowers, trees, rocks): density, spacing, slope
  and layer rules, random scale and rotation, slope alignment, wind sway, culling, trunk colliders;
  fill the whole terrain or paint, erase, place one.
- Water level; physically based atmosphere (haze, scattering, sun, moon, stars, fog); ray-marched
  volumetric clouds (coverage, density, height, wind, quality); day/night cycle with its length,
  or a fixed time; latitude, month and north set the sun path.
- Heightmap import / export, resolution change, generated hills, undo/redo of every stroke.
- At runtime the framework's `Landscape` component draws the same terrain, foliage and water with a
  heightfield collider and trunk colliders, and `Sky` runs the sky, lights and time. The scene
  editor previews both. Details in [`world-editor/README.md`](world-editor/README.md).

## More ideas

- **Prefabs**: save a configured object (type, properties, components) as `*.prefab.json` and
  reuse it in any scene.
- **Asset browser** in the editors with thumbnails of models, textures and sounds.
- **Shared material library** used by every tool.
- **AI panel** in the editors: chat with an assistant that already knows the open game and the
  selection, through the MCP server.
- **World editor extras**: roads and rivers along splines, terrain holes (caves, tunnels),
  streaming of very large worlds in tiles, foliage LODs and impostors, weather (rain, snow).

## Roadmap

1. ✅ Framework: glTF loading and physics ([Rapier](https://rapier.rs/), fixed step, `RigidBody`).
   Still missing: audio, standalone textures, Rapier's character and vehicle controllers.
2. `editor-kit/` (started: DOM helpers, form fields, dialogs, the asset editor plugin); move the viewport, gizmo and undo/redo into it.
3. ✅ Vehicle editor and the runtime `Vehicle` component (Rapier ray-cast vehicle, player controls on
   keyboard, gamepad and touch through `game.controls`). Still missing: test drive in the editor,
   undo/redo, and at runtime seats / doors / enter-exit, engine sound, deformation.
4. ✅ Character editor (T-pose model, animation slots, weapon animation sets, attachments, timeline with keyframes for items, bones and the model, movement, camera, NPC). Still missing: test mode, undo/redo, the runtime `character` / `npc` components (they should use `resolveAnimation`, `sampleKeyframes` and `attachmentVisible` from `@nox/formats`, like the editor), routes in the scene editor.
5. ✅ Building editor and the runtime `Building` component. Still missing: wall decorations (paintings, curtains), terrain-following foundations, doors opened by a character.
6. ✅ World editor and the runtime `Landscape` and `Sky` components (configurable water and volumetric clouds: quality levels, realistic or stylized). Still missing: splines (roads, rivers), terrain holes, tiled streaming, foliage LODs, weather.
7. ✅ Furniture editor and the runtime interactions (`game.interactions`, `Interactable`, interaction scripts). Still missing: a walking character to use seats and beds (anchors), interaction animations.
