# Character editor

Visual editor for `*.character.json` files (format `character` in `@nox/formats`). Served by the
game's dev server like the other editors: `npm run dev`, then open `/editor/character`
(`/editor` lists all editors). Not part of builds.

Characters live in `src/game/characters/<name>.character.json`. The T-pose model and the animation
files live in the same folder, and **Import…** buttons copy files there from your computer.

Same workbench layout as the other editors: the view with floating tools (camera, stop the
animation preview, move / rotate / scale, snapping), the **Outliner** (the model — select it to
place it with the gizmo —, the collision capsule and every animation slot; click a filled slot to
preview it) and the **Details** panel with the sections below.

## What you can edit

| Section | What |
|---|---|
| Character | Role (player / NPC), the **T-pose model** (rigged `.glb` / `.gltf` / `.fbx`), model position, rotation and scale (gizmo: `W` / `E` / `R`), collision capsule height and radius (blue overlay) |
| Animations | One slot per animation (idle, walk / run / crouch in four directions, jump, fall, land, aim, shoot, reload, melee, hit, death, enter / exit vehicle, drive) plus custom ones. Each slot takes **only an animation file** (no model): it plays on the T-pose model. Pick the clip, speed, loop, root motion, and press **Play** to preview |
| Movement | Walk, run and crouch speed, turn speed, jump height, acceleration, which moves are allowed |
| Camera | Third person, first person, top-down or none; offset, look-at, field of view, wall collision |
| NPC | Default behavior (idle, route, follow target, wander), route and target names, follow distance, wander and detection radius, reaction (ignore, follow, flee, attack), return to route, hostile |

Animation clips are matched to the model by bone name, so the animation files must come from the
same skeleton as the T-pose model.

## Not done yet

Attachments (weapons, backpacks, with per-animation placement), bone adjustments, test mode
(walking the character around), game-specific `properties`, undo / redo, and the runtime
`character` / `npc` components that read these files. The vehicle editor will use the character's
`enter-vehicle` / `exit-vehicle` animations once the runtime exists.
