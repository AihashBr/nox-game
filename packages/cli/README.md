# @nox/cli

Project tools, available as `npm run nox -- <command>` from the repository root.

```
nox games                                   List games
nox describe <game>                         Object types, components and scenes (JSON)
nox check [game]                            Validate scenes against the game's code
nox assets <game>                           Editor files, models, textures and sounds of a game
nox inspect <game> <file>                   Size, nodes, bones and clips of a glTF/GLB model
nox new game <name>                         Create games/<name> from templates/game
nox new object <game> <name> [--no-behavior] [--ui]
nox new component <game> <name>
nox new scene <game> <name>
```

`describe` and `check` import the game's TypeScript classes (through tsx) to read their typed
default `properties`, so they always match the code. The same `Project` class powers the MCP
server.

## Asset tools

The MCP server's asset tools live here, as plain functions:

```
src/gltf.ts            inspectModel / describeModel: a model's size, nodes, bones and clips (no renderer)
src/edit.ts            applyEdits: set / merge / add / remove by path (objects[name=Player].position)
src/assets.ts          listAssets, readAsset, editAsset (validated), writeAsset, importFile
src/make-vehicle.ts    makeVehicle: wheels found by node name, facing, mass, seat and door
src/make-character.ts  makeCharacter: clips put in animation slots by name (slotFor)
src/make-furniture.ts  makeFurniture: footprint, height, category, light, solid shapes and interaction
                       areas from a model; addFurnitureZones (presets of the furniture editor)
src/make-building.ts   makeBuilding: rooms as rectangles → walls, rooms, doors, windows, roof (zod plan)
src/make-world.ts      editWorld / describeWorld: terrain steps (zod), water and sky presets, reading and
                       writing the binary files
src/png.ts             8-bit PNG reading and writing (splat maps)
```

They reuse the editors' code instead of copying it: the building editor's room detection
(`@nox/building-editor/plan`) and category guess (`/presets`), the furniture editor's shapes and
zone presets (`@nox/furniture-editor/shapes`), the world editor's store, actions
and brushes (`@nox/world-editor/store`, `/actions`, `/brush`, `/presets`), and editor-kit's
texture-set names (`@nox/editor-kit/textures`). Those modules have no DOM code, so they run in Node.
