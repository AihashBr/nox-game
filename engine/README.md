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
| Character editor | `character-editor/` | 📐 designed | `*.character.json` | `character` / `npc` components (planned) |
| Vehicle editor | `vehicle-editor/` | 📐 designed | `*.vehicle.json` | `vehicle` component (planned) |
| Building editor | `building-editor/` | 📐 designed | `*.building.json` | `building` object (planned) |
| Nox Studio | `studio/` | 📐 designed | — | desktop app hosting every tool |

"Designed" means the file format already exists in `@nox/formats` (with tests and a JSON Schema)
and the editor is specified below.

## Architecture

- **Each tool is a web app** (TypeScript, three.js, Vite) in its own folder. It runs in the
  browser during development, which keeps it fast to build and easy to debug.
- **Nox Studio** packages all tools in one desktop app with [Electron](https://www.electronjs.org/),
  the same approach as VS Code (HTML/CSS/TypeScript inside a native window). One app with a tool
  per tab is simpler to install and lets tools share open files, the asset browser and the AI
  panel. Studio opens a game folder and runs its dev server, so the editors show the game's real
  objects.
- **Executables are not committed.** Binaries are large and change on every build, which bloats
  git history. CI builds Studio for Windows, macOS and Linux and attaches the installers to a
  GitHub Release. Each tool folder keeps its source and a `README.md`.
- **Shared editor kit** (`editor-kit/`, planned): viewport, orbit camera, gizmo, inspector widgets,
  undo/redo and file access, extracted from the scene editor when the second editor is built.

## Scene editor

Working now: see [`scene-editor/README.md`](scene-editor/README.md).

- Renders the game's real objects (the same `render()` code), without running their logic.
- Folders to organize objects. There is no scene hierarchy: an object builds its own internal
  hierarchy in `render()`, so the scene stays a flat, folder-organized list.
- Move / rotate / scale gizmo with snapping, inspector generated from each class's typed
  `properties` (numbers, text, booleans, color pickers), components, undo/redo, duplicate, delete.
- Saves readable JSON; the running game reloads automatically; **Play** opens the game on the
  current scene.

Next: place routes (NPC paths with stop points) and prefabs, multi-select, copy/paste between
scenes, place characters/vehicles/buildings made with the other editors.

## Character editor (designed)

Format: `character` in `@nox/formats` (`*.character.json`).

- **Model**: load a rigged GLB/GLTF; preview with orbit camera and skeleton view; scale and
  collision capsule (height, radius) shown as an overlay.
- **Animation slots**: one drop zone per preset slot — idle; walk / run / crouch in four
  directions; jump, fall, land; aim, shoot, reload, melee; hit, death; enter / exit vehicle, drive —
  plus custom slots. Drop a file, pick the clip, set speed, loop, root motion, and preview.
- **Attachments** (weapon, axe, backpack…): add a model, choose the bone, place it with the gizmo.
  Per animation: scrub the timeline, add keyframes that offset the item, hide it in some
  animations.
- **Animation tweaks**: bone tracks with additive keyframes, e.g. close the hand around the axe
  handle during `melee`, so the animation fits the item and the item fits the animation.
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

## Vehicle editor (designed)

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
- 4 wheels for now; trucks with more axles will come as format version 2.

## Building editor (designed)

Format: `building` in `@nox/formats` (`*.building.json`).

- **Floor plan** view with grid snapping: click to draw walls; thickness and height; multiple
  floors.
- **Openings**: drag doors, windows and plain openings along a wall; pick door/window models;
  set sill height; mark doors as openable.
- **Materials**: a material library (color, color map, normal map, roughness map, AO map,
  roughness, metalness, texture repeat per meter); assign per wall face (inside / outside), floor
  and ceiling.
- **Roof**: flat, gable or hip, pitch and overhang.
- **3D preview** with a walk-through camera.
- At runtime a `building` object builds the geometry from the file (no modeling tool needed).

## More ideas

- **Prefabs**: save a configured object (type, properties, components) as `*.prefab.json` and
  reuse it in any scene.
- **Asset browser** in Studio with thumbnails of models, textures and sounds.
- **Shared material library** used by every tool.
- **AI panel** in Studio: chat with an assistant that already knows the open game and the
  selection, through the MCP server.
- **Terrain editor**: sculpt and paint terrain (later).

## Roadmap

1. Framework: asset loading (GLTF, textures, audio) and physics — the asset editors need both.
   Physics engine: [Rapier](https://rapier.rs/) is the proposal (TypeScript-friendly API,
   character controller and ray-cast vehicle controller built in); ammo.js remains an option.
2. Extract `editor-kit/` from the scene editor and create Nox Studio (Electron) around it.
3. Vehicle editor and the `vehicle` component.
4. Character editor, `character` / `npc` components, routes in the scene editor.
5. Building editor and the `building` object.
