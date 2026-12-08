# Building editor

Visual editor for houses and buildings: `*.building.json` files (format `building` in
`@nox/formats`) and the furniture catalog (`*.furniture.json`, format `furniture`). Served by the
game's dev server like the other editors: `npm run dev`, then open `/editor/building` (`/editor`
lists all editors). Not part of builds.

Files live in `src/game/buildings/`: buildings, furniture items, their models and the textures.
**Import…** buttons copy files there from your computer.

Same workbench layout as the other editors: the 3D view with floating tools (camera, wall view,
roofs, grid, time of day, walk), the **Build Catalog** under it (furniture and materials), the
**Outliner** (levels with their rooms, walls, openings, furniture, stairs and roofs) and the
**Details** panel for the selection.

## Building

A building has levels (floors). Each level has an elevation and a wall height, and holds walls
(with doors, windows and openings), rooms (floor and ceiling polygons), furniture, stairs and
roofs. **Has an interior** off makes a shell: walls, windows and roofs only (no rooms, furniture,
stairs or door leaves), for buildings seen from outside.

| Tool | Key | What it does |
|---|---|---|
| Select | `V` | Click anything to edit it in Details; drag furniture and openings; drag the handles of wall ends, roof corners and stairs |
| Wall | `W` | Click corner after corner (snaps to the grid and to wall ends; Shift keeps 45° angles); double-click or `Esc` ends the chain |
| Room | `R` | Drag a rectangle: four walls and a room. Shift+drag draws only a floor. Walls that close an area become a room by themselves |
| Door / Window | `D` / `N` | Click a wall, then drag the opening along it. Size, sill, panes, frame, an optional model (stretched to fit), openable doors and which way they open |
| Paint | `P` | Pick a material in the catalog, click a wall face, floor or ceiling. Shift+click paints the whole room (on a roof: its gable ends); Alt+click picks the material under the cursor |
| Furniture | `F` | Pick an item in the catalog and click to place it (`,` and `.` turn it by 45°, 15° with Shift; Shift+click keeps placing). Wall items stick to walls, ceiling lamps to the ceiling |
| Stairs | `S` | Click to place stairs to the level above; the floor above gets a hole automatically |
| Roof | `O` | Drag a rectangle, or click to cover all the level's walls: flat, gable, hip or shed, pitch, overhang, ridge direction, gable material |
| Erase | `X` | Click anything to delete it |

Views: `C` cycles walls **up / cutaway / down** (cutaway lowers the walls between the camera and the
rooms, like a dollhouse), `T` toggles the top view, `PgUp` / `PgDn` change level (levels above the
current one are hidden), **Walk** walks through the building at eye height (WASD, drag to look).
The sun slider sets the time of day: at night lamps light the rooms. `Ctrl+Z` / `Ctrl+Y` undo and
redo, `Ctrl+S` saves, `Del` deletes the selection.

## Materials (PBR textures)

The **Materials** tab lists the building's materials. **Import texture set…** takes several images
at once and recognizes the maps by name (`_color` / `_albedo` / `_basecolor` / `_diffuse`,
`_normal` / `_nor_gl` / `_nor_dx`, `_roughness`, `_metallic`, `_ao`, `_orm` / `_arm`, `_height` /
`_bump` / `_disp`, `_emissive`), so sets from most texture libraries work as they are. DirectX
normal maps get their green channel flipped.

Each material has: color, color map, normal map (+ scale), roughness and metalness maps or values,
ORM / ARM map (AO, roughness, metalness packed in one image), AO map and intensity, bump map,
emissive color and map, opacity, **repeat** (in meters, so a brick texture keeps its size on any
wall) and rotation. Materials from the game's other buildings appear in the library and can be
copied in. Every wall has its own material per side (`left` / `right`), and rooms have floor and
ceiling materials (the level gives the defaults).

## Furniture

The **Furniture** tab lists the items of `src/game/buildings/*.furniture.json`. **Import
furniture…** takes a `.glb` / `.gltf` model, measures it and guesses the category. Each item has:
category, placement (floor, wall, surface, ceiling), footprint and height, model offset, rotation
and scale, collision, and an optional **light** (color, intensity, distance, offset, shadows) for
lamps. ⚙ on a card edits the item; changes save by themselves. Placed furniture can be tinted.
Solid shapes that follow the model and interaction areas (sit, read, open…) are edited in the
[furniture editor](../furniture-editor/README.md) (`/editor/furniture`).

## At runtime

The framework's `Building` component builds the same geometry from the file, with fixed colliders
(walls, floors, stairs, roofs, closed doors and furniture boxes) and doors that open
(`toggleDoor`, `nearestDoor`). See the framework README, "Buildings". The scene editor shows
buildings in place.

## Code

- `src/plugin.ts`: `noxBuildingEditor()`, the Vite plugin (`/editor/building`,
  `/__nox/buildings`, `/__nox/furniture`, `/__nox/building-files`).
- `src/client/store.ts`: the open building, selection, tools, undo/redo.
- `src/client/plan.ts`: floor plan math (snapping, walls, rooms from closed walls, texture sets).
- `src/client/viewport.ts`: the 3D view and every tool (geometry comes from the framework's
  `BuildingKit`, the same code the game uses).
- `src/client/catalog.ts`, `details.ts`, `outliner.ts`, `main.ts`: the panels and the layout.
