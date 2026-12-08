# Furniture editor

Visual editor for `*.furniture.json` files (format `furniture` in `@nox/formats`): the catalog
items the building editor places in houses. Served by the game's dev server like the other
editors: `npm run dev`, then open `/editor/furniture` (`/editor` lists all editors). Not part of
builds.

Items live in `src/game/buildings/<name>.furniture.json`, next to their models (the building
editor's folder). **Import…** on the model field copies a model there from your computer. A new
item whose name matches a model in the folder (`reading-chair` → `reading-chair.glb`) uses it and
fits itself to it.

## What you can edit

| Section | What |
|---|---|
| Item | Name, description, model, category, placement (floor, wall, surface, ceiling), footprint and height (**Fit to the model** measures them and puts the model's bottom center at the origin), model position / rotation / scale (gizmo `W` / `E` / `R`) |
| Collision | **Solid** on/off. With no shapes, the game uses one box of footprint × height (dashed). Add boxes, cylinders, spheres and capsules (orange), **Fit to model** (one shape around it) or **One per part** (a box per mesh, the 16 largest); move (`W`), turn (`E`) and resize (`R`) them in the view |
| Interactions | Areas where the player can use the item. Presets: **In front** (bookshelf, stove), **All around** (lamp, plant), **Seat** (with an anchor on the seat), **Bed** (beside it, anchor on top), **Walk in** (runs on entering, no key); **Suggested** adds the usual one for the item's category. Per area: id, action (the script), prompt, trigger (press / enter), box or round, position, size, turn, how directly the player must look at the item, priority, an anchor (where a character stands, sits or lies, and which way it faces) and values for the script |
| Light | Lamps: color, intensity, reach, position (a yellow dot) and shadows |
| Test | A pretend player (pink) to move and turn: the area the interact key would use turns yellow (as the game decides: inside, looking at the item, priority, then the nearest) |

The front of an item is +Z (the arrow on the floor). Undo / redo (`Ctrl+Z` / `Ctrl+Y`), delete the
selection (`Del`), snapping (`G`: 5 cm, 15°), focus (`F`).

## What happens in the game

The `Building` component (framework) builds the solid shapes as colliders and adds the areas to
`game.interactions`. When the player is inside an area, a prompt shows ("E  Read") and pressing
the interact action runs `src/game/interactions/<action>.interaction.ts` (a class extending
`Interaction`): the area only says where and what, so one `sit` script serves every chair. See
the framework README, "Interactions".

## Shared with the AI tools

`src/shapes.ts` (`@nox/furniture-editor/shapes`) holds the rules: fitting to a model, collider
shapes and the zone presets. `@nox/cli` (`make_furniture`, `add_interaction`) uses it, so files
made by the AI match the editor's. Keep it free of DOM and WebGL code.
