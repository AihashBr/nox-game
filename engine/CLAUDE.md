# CLAUDE.md — engine (tools) context

Context for AI assistants working in `engine/`. Project-wide rules: `../CLAUDE.md`.
The full design and roadmap of every tool is in `README.md` here; keep it up to date.

## Vision (from the project owner)

Tools that make game creation easy, especially the work that is visual or "in the person's
head" and costs an AI many tokens and round trips: placing objects, tuning values, aligning
items to hands in animations, configuring wheels/doors/seats, drawing houses. The person does
that in the editors; the AI writes code. The owner asked for: a scene editor, a character editor
(animation slots, attachments with per-animation keyframes, animation tweaks, player/NPC settings,
routes with stop points), a vehicle editor (4 wheels with suspension, enterable, doors, seats,
enter/exit animations) and a building editor (walls, doors, windows, textures, normal maps; later
also interiors like a life-sim build mode, importable furniture and PBR textures) and a world
editor (sculpt and paint terrain, a 3D model brush for the user's own grass and tree models,
configurable volumetric clouds and atmosphere, day/night cycle or a fixed time), as web tools (a desktop app was considered and dropped). The owner explicitly allowed going beyond.

## Decisions

- Each tool is a web app (TypeScript, three.js, Vite) in its own folder, served by the game's dev
  server and saving files through a dev-server plugin. There is no desktop app (Electron / Nox
  Studio was dropped by the owner).
- Every tool saves JSON in a format from `@nox/formats` (validated, with JSON Schema); the
  runtime reads it through generic components. Tools never generate code people must edit.
- The scene editor shows folders only (no hierarchy): objects build their internal hierarchy
  in `render()`.
- Routes are world positions, so they are edited in the scene editor, not the character editor.
- Every editor uses the same look and layout, inspired by Unreal Engine 5's editor (owner's
  request; own icons and branding): menu bar, toolbar with a green Play, 3D view with floating
  tools, Outliner and Details docked on the right (Content Browser under the view in the scene
  editor), status bar. Build it from `editor-kit`'s workbench (`menuBar`, `toolbar`, `dockPanel`,
  `split`, `viewportBar`, `statusBar`, `icon`) and `base.css`; do not give an editor its own theme.

## Scene editor (`scene-editor/`, working)

Vite plugin (`noxSceneEditor()`, dev only) serving the editors page at `/editor` (`hub.ts`: one card per editor, planned ones marked
"Coming soon"), the scene editor at `/editor/scene` and the `/__nox/scenes` API. A new editor adds
its entry to `hubEntries()`.
The client runs in the game's dev server, uses `Registry.load({ scenes: false })` and a
`World` with host `null` to render real objects without running behaviors. Saves through the
API (validated, `compactScene` + `stringifyJson`); the plugin suppresses the editor's own hot
reload and emits `nox:scene-saved` so game pages reload. See `scene-editor/README.md`.

## Vehicle editor (`vehicle-editor/`, working)

Same pattern: Vite plugin `noxVehicleEditor()` serving `/editor/vehicle` and `/__nox/vehicles`
(`src/game/vehicles/<name>.vehicle.json`, validated with `@nox/formats`). Self-contained client
(own viewport and panel) using `@nox/editor-kit` for fields, dialogs and the server plugin. See its README.

## Character editor (`character-editor/`, working)

Same pattern as the vehicle editor (`assetEditorPlugin` from `@nox/editor-kit/plugin`): serves
`/editor/character`, `/__nox/characters` and `/__nox/character-files`, files in
`src/game/characters/`. The model is the T-pose; animation slots hold animation-only files that
play on it (clip tracks are bound to the model's nodes by name and sampled directly, no mixer).
Weapon animation sets (`stances`), attachments on bones and a timeline: with an animation open, the
gizmo writes keyframes (offsets from the base transform: position added, rotation degrees added,
scale multiplied; bone tracks are relative to the clip pose, or absolute in `replace` mode). Keyframe
sampling and set fallback live in `@nox/formats` (`sampleKeyframes`, `resolveAnimation`) so the
future runtime matches the editor. Demo: `games/car-demo/src/game/characters/mannequin.*`. See its README.

## Building editor (`building-editor/`, working)

Same pattern (`assetEditorPlugin` with `extraFormats` for furniture): serves `/editor/building`,
`/__nox/buildings`, `/__nox/furniture` and `/__nox/building-files`, files in `src/game/buildings/`.
Build-mode inspired (mechanics only; own names and art): levels, wall chains and rooms (closed
walls become rooms: planar-graph faces in `plan.ts`), openings dragged along walls, paint per wall
side (`left` / `right`), furniture catalog (`*.furniture.json`), stairs, roofs, cutaway view,
undo/redo (JSON snapshots). Geometry comes from the framework's `BuildingKit`, which the runtime
`Building` component also uses, so editor and game match. Wall-local space: X along the wall,
Y up, +Z the right side. Demo: `games/car-demo/src/game/buildings/demo-house.*`
(`npm run make-house -w @nox/game-car-demo`). See its README.

## Furniture editor (`furniture-editor/`, working)

Same pattern (`assetEditorPlugin` with `api: 'furniture-items'`, since `/__nox/buildings` and
`/__nox/furniture` belong to the building editor): serves `/editor/furniture`,
`/__nox/furniture-items` and `/__nox/furniture-files`, files in `src/game/buildings/`. Edits an
item's model fit, solid shapes (`colliders`) and interaction areas (`interactions`: box/round,
anchor, data) with a gizmo (the scale tool resizes shapes and areas), undo/redo (JSON snapshots)
and a test player that mirrors the runtime's choice (`store.test()`). The owner's idea: areas are
generic and drawn by eye; what happens is a separate script per action. Rules shared with the AI
tools are in `src/shapes.ts` (`@nox/furniture-editor/shapes`).

## World editor (`world-editor/`, working)

Same pattern (`assetEditorPlugin`): serves `/editor/world`, `/__nox/worlds` and `/__nox/world-files`,
files in `src/game/worlds/`. Edits heights (`Heightfield`), splat maps (`SplatMaps`) and scatter
lists in memory; saves `.r16`, splat PNGs (canvas) and `.scatter.bin` through the files API, then
the JSON with paths, height range and counts. Brushes are pure functions in `brush.ts` (tested).
Undo: JSON snapshots, plus the touched rectangle of heights / splat pixels per stroke, or the
changed scatter lists. Terrain, foliage, water and sky come from the framework (`terrainMaterial`,
`FoliageRenderer`, `WaterSurface`, `SkySystem`), as at runtime (`Landscape`, `Sky`). The scene
editor previews both components. Demo: `games/car-demo/src/game/worlds/demo-world.*`
(`npm run make-world -w @nox/game-car-demo`). See its README.

## Editor logic shared with the AI tools

`@nox/cli` (the MCP server's `make_*`, `edit_world`… tools) imports editor modules so its files
match the editors': `@nox/building-editor/plan` and `/presets`, `@nox/furniture-editor/shapes`, `@nox/world-editor/store`,
`/actions`, `/brush` and `/presets`, `@nox/editor-kit/textures`. Keep those modules free of DOM and
WebGL code (they run in Node), and put new rules the tools should share there, not in the UI files.

## Saving without reloading

`assetEditorPlugin` remembers the files an editor writes and skips Vite's reload for them
(`hotUpdate`), sending `nox:asset-saved` instead; game pages listen to it and reload. The editor
pages import the framework, whose registry globs `src/game/**`, so without this every save would
reload the editor (and lose undo). Editors still keep the open file in the URL (`?world=`,
`?building=`) in case a reload happens.

## Next

Follow the roadmap in `README.md`: finish `editor-kit/` (viewport, gizmo, undo/redo shared by the editors),
the runtime `character` / `npc` components (reading animation sets, attachments and keyframes)
(framework assets, physics, the runtime `Vehicle`, `Building`, `Landscape` and `Sky` components are
done; the scene editor previews vehicles, buildings, terrains and skies).
