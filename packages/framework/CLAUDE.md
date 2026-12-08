# CLAUDE.md — framework context

Context for AI assistants working in `packages/framework/` (`@nox/framework`).
Project-wide rules: `../../CLAUDE.md`. User docs: `README.md` (keep it in sync with the code).

## Files

```
src/
├── index.ts        public API ('@nox/framework')
├── internal.ts     building blocks for tools ('@nox/framework/internal'): World, parseScene…
├── assets.ts       Assets (game.assets): glTF loading with a cache; clones per call
├── physics.ts      Physics (game.physics): Rapier world, fixed 60 Hz step, syncs nodes
├── rigid-body.ts   RigidBody component (dynamic / fixed / kinematic; box, sphere, capsule)
├── game.ts         Game: renderer, camera, input, UI layer, loop, scenes, spawn/find
├── world.ts        World: objects, create/destroy, lifecycle phases; host = null in the editor
├── registry.ts     Registry: discovers src/game/** of the running game via import.meta.glob;
│                   fromModules() for tests and tools; reads class defaults
├── game-object.ts  GameObject (properties + render()), ObjectState
├── behavior.ts     Behavior<T> (start/update/end)
├── component.ts    Component (properties + lifecycle)
├── object-ui.ts    ObjectUI<T> (render(): HTMLElement, update, anchor)
├── lifecycle.ts    Lifecycle interface
├── input.ts        raw keyboard (KeyboardEvent.code)
├── controls.ts     Controls (game.controls): actions over keyboard, gamepad and touch; remapping,
│                   settings (JSON, persist), device detection. No UI: games build their own menus
├── controls-settings.ts  ControlSettings (overrides only) + sanitize (storage may be stale)
├── controls-math.ts      dead zone, sensitivity curve (|v|^(1/s)), tilt angle from gravity
├── gamepad.ts      standard-mapping input names (Xbox), reading with dead zone / sensitivity
├── touch-controls.ts  on-screen controls (button, joystick, steering: buttons/joystick/wheel/tilt),
│                   groups, placement (x, y fractions + size px), layout editing by dragging
├── vehicle.ts      Vehicle component (reads *.vehicle.json) + vehicle actions / touch layout
├── vehicle-model.ts   loads a vehicle's model and wheel pivots (component and scene editor)
├── vehicle-simulation.ts  Rapier ray-cast vehicle: chassis, wheels, engine, brakes, steering
├── building.ts     Building component (reads *.building.json): model, colliders (furniture shapes:
│                   furnitureColliders, colliderDesc), doors, furniture interaction areas
├── interactions.ts Interactions (game.interactions): areas (furniture, Interactable component),
│                   prompt, interact action, scripts (interactions/*.interaction.ts), notify()
├── building-model.ts  BuildingKit: geometry, PBR materials, furniture and lights from a building
│                   file (shared with the building and scene editors); plan helpers
├── terrain.ts      Heightfield (heights grid, heightAt, slopes, Rapier layout), .r16 decoding,
│                   terrain geometry, SplatMaps, layer texture arrays, the terrain material
├── foliage.ts      scatter files, FoliageRenderer (instanced cells, culling, wind)
├── sky.ts          SkySystem: Preetham-style sky, stars, moon, volumetric clouds (low-res pass with
│                   temporal blending, CLOUD_QUALITY), cloud shadows, sun/moon light and fog color,
│                   sun path (sunDirection), environment cube, cloud noise texture
├── water.ts        WaterSurface: Gerstner waves, depth color from a ground height map, foam,
│                   caustics, mirror reflection / refraction passes (WATER_QUALITY), stylized look
├── landscape-model.ts  loadLandscape(): terrain + foliage + water from a world file
├── landscape.ts    Landscape component (colliders, heightAt) and Sky component (time of day)
├── properties.ts   PropertyValue, applyProperties (name + type checked)
├── styles.ts       injects the UI layer CSS
└── world.test.ts   Vitest tests (Registry, lifecycle order, properties, edit mode)
```

## Design decisions

- **Convention over registration**: folder name = type name; each file default-exports a class.
  `Registry.load()` uses lazy `import.meta.glob('/src/game/…')` (paths relative to the game's
  Vite root); lazy loading avoids circular imports between the framework and game files.
- **Object = up to three files**: `.object.ts` (required: `properties`, `render()`),
  `.behavior.ts` (the owner first called it "function"), `.ui.ts` (DOM, anchored to screen or
  object). Components are Unity-like (data + optional lifecycle).
- **Properties** are a typed object of defaults (not a name/value array, the owner's first
  idea) so values are typed; overrides are checked by name and type at runtime. Runtime state
  goes in plain fields.
- **World vs Game**: `World` owns objects and lifecycle and works without a renderer, so the
  scene editor uses it in edit mode (host `null`: only `render()` runs) and tests run in Node.
- **Frame order**: controls.update → start new objects → components.update → behavior.update →
  interactions.update → physics.step (vehicles act in `physics.onStep`) → UIs → flush destroyed (`end()`) → pending
  scene switch → render → input.endFrame.
- **Controls**: actions are 0…1 values (axes are two actions) so keys, triggers, sticks and touch
  all fit, and remapping is one list per action. The owner asked for keyboard remapping,
  gamepad/touch sensitivity, movable touch controls and touch steering types **without any menu**:
  only an API; the game's programmer builds the front-end.
- **Vehicles**: forward is -Z (Rapier's controller is set to +Z, engine forces negated); steering
  angle positive = left; `brakeForce` and `acceleration` are treated as m/s².
- `Registry.load()` also reads `vehicles/*.vehicle.json`, `buildings/*.building.json`,
  `buildings/*.furniture.json`, `worlds/*.world.json`, `interactions/*.interaction.ts` (scripts,
  by action name) and the URLs of every asset file in
  `src/game/` (`files`), so `game.assets` can load project paths in a build.
- **Worlds**: heights are a grid with row 0 at -Z (`.r16`, 16-bit LE with `heightRange`); splat
  PNGs have the top row at -Z; Rapier's heightfield wants the heights column-major (`toRapier()`).
  The terrain shader is `MeshStandardMaterial` + `onBeforeCompile` (texture arrays, up to 9
  layers). Fog color is the ACES-tonemapped horizon (three applies fog after tone mapping).
  `game.physics.hold()` pauses the physics while the terrain loads.
- **Interactions**: an area (data, `@nox/formats` `interactionZone`) only says where and what; the
  script of its action says what happens (one script per action, shared by every area). Zone space
  = owner's world matrix × (position, yaw); the prompt picks the highest priority, then the nearest.
- **Sky and water passes** render inside `onBeforeRender` (the Reflector pattern): save and restore
  the render target, `xr.enabled` and `shadowMap.autoUpdate`. Render targets hold linear HDR
  (HalfFloat, no tone mapping).
- Scenes are validated by `@nox/formats` (zod) when the registry loads them.
- Objects are created only by the framework (scenes, `game.spawn()`), never with `new`.

## Not done yet

Audio, loading of textures on their own, physics extras (joints, raycasts, collision events,
kinematic character controller, nested bodies), mouse look / pointer lock, runtime
`addComponent()`, events between objects, prefabs, the generic `character` / `npc`
runtime pieces, and vehicle seats / doors / sound / deformation.

## Rules

Keep the core small; add features when a real game needs them, with tests. Everything typed
(no `any`, `@ts-ignore`, `!`). Verify in a browser (`npm run dev`), not only with the type checker.
