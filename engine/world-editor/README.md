# World editor

Visual editor for outdoor worlds: `*.world.json` files (format `world` in `@nox/formats`). It sculpts
and paints the terrain, places grass, trees and rocks with a model brush, and sets up the water, the
sky (atmosphere and volumetric clouds) and the time of day. It is served by the game's dev server
like the other editors: run `npm run dev`, then open `/editor/world` (`/editor` lists all editors).
It is not part of builds.

Files live in `src/game/worlds/`. Next to each world file are:

- the heightmap (`<name>.r16`);
- the painted layer weights (`<name>-splat-<n>.png`);
- the placed models (`<name>.scatter.bin`);
- the texture sets and models you import.

The **Import…** buttons copy files there from your computer. In a game, the framework's `Landscape`
component draws the terrain, foliage and water with colliders, and the `Sky` component draws the sky
and runs the day/night cycle (see `packages/framework/README.md`).

The layout is the same workbench as the other editors:

- the 3D view, with floating view tools (frame, fog, foliage, time of day);
- the toolbar, with the tools and the brush settings;
- the **Landscape** dock under the view: terrain layers and foliage types;
- the **Outliner**: terrain, layers, foliage, water, atmosphere, clouds and time of day;
- **Details** for the part picked in the Outliner.

## Tools

| Tool | Key | What it does |
|---|---|---|
| Navigate | `Esc` | No brush: left drag orbits |
| Raise | `1` | Raises the ground; hold Shift to lower it. Bigger brushes work faster |
| Smooth | `2` | Softens bumps and edges |
| Flatten | `3` | Levels the ground to the height where the stroke starts (for roads, building plots) |
| Noise | `4` | Adds bumps sized after the brush |
| Erode | `5` | Lets slopes steeper than about 40° slide down, rounding sharp ridges (thermal erosion) |
| Paint | `6` | Paints the layer picked in the Layers tab |
| Auto | `7` | Paints by the layers' rules (slope and height) under the brush |
| Models | `8` | Model brush: places the picked foliage types up to their density, keeping their spacing and rules; Shift erases |
| Erase | `9` | Removes the picked foliage types under the brush |
| Place | `0` | Places one model per click |

The brush has a **size** (`[` and `]`), a **strength** (`-` and `=`) and a **falloff** (soft edge),
set in the toolbar. The ring on the terrain shows the brush.

Moving around:

- right drag orbits; middle drag pans; the wheel zooms to the cursor;
- `W` `A` `S` `D` fly over the terrain and `Q` `E` move down and up; Shift goes faster;
- `Home` frames the whole terrain.

Every stroke is one undo step (`Ctrl+Z`, `Ctrl+Y`). Undoing back to the saved state marks the world as saved again.

## Terrain

In **Details → Terrain**:

- size in meters, and resolution (heights per side, 65 to 1025; changing it resamples the heights);
- paint resolution (pixels of the splat maps) and the size the layer textures are loaded at.

**Heights** has these buttons:

- **Generate hills…** makes rolling hills;
- **Flatten all…** sets every height to one value;
- **Import heightmap…** reads a 16-bit `.r16` / `.raw` grid or a grayscale image, with the heights of black and white;
- **Export .r16** downloads the heights.

## Layers (textures)

**Import texture set…** copies the images of a PBR texture set and makes a layer of them. The maps
are recognized by their file names, like in the building editor:

- color: `*_color`, `*_albedo`, `*_basecolor`…;
- normal: `*_normal`, `*_nor_gl`…; DirectX maps (`*_dx`) get a negative normal strength;
- roughness, AO, or a packed ORM map.

A terrain has up to 9 layers.

In Details, each layer has:

- a tint and a tiling size ("Tiles every … m");
- a roughness and a normal strength;
- its maps;
- an optional **auto paint rule**: a range of slope (degrees) and of height (meters).

The first layer is the ground under everything else. **Auto paint everything** (Terrain) or the Auto
brush paints each layer with a rule where both of its ranges fit, with later layers on top. Rock on
steep slopes and sand by the water are two common rules.

## Foliage (model brush)

**Import models…** copies glTF / GLB models (your own grass, flowers, bushes, trees, rocks…) and
makes each a foliage type. The file name and size give the starting settings:

- `grass` / `flower` models: dense, small, swaying, no shadows, hidden after 80 m;
- `tree` models: sparse, with trunk colliders;
- `rock` models: they follow the slope.

Click a type to brush it; Ctrl+click picks several types at once.

In Details:

- **Model brush**:
  - density (instances per m²) and spacing (least distance between instances);
  - max slope;
  - the layers the type may grow on (for example only on grass).
- **Instances**:
  - scale range, random rotation, how much they follow the slope;
  - sink (into the ground), wind sway, shadows;
  - the distance they are visible up to.
- **Collision**: none, or a trunk cylinder (trees, posts, big rocks).
- **Fill terrain** places the type everywhere it may grow, at its density. **Clear** removes all its instances.

The instances are drawn as instanced meshes in 32 m cells, culled by distance, so tens of thousands
of grass tufts stay cheap.

## Water, sky and time

- **Water**: a sheet at a level over the whole terrain (dig below it for lakes). Presets (calm
  lake, sea, storm, tropical, swamp, cartoon) set every value at once; then:
  - **style** realistic or stylized (flat color bands and cartoon foam), **quality** low (flat,
    cheapest), medium (waves, sky reflections, caustics), high (mirror reflection of the world) or
    ultra (also refraction);
  - shallow and deep colors, opacity, clarity (how deep you can see);
  - waves: strength, height, length, choppiness, wind direction, speed;
  - reflections, refraction, sun glints, foam (shore and crests) and its color, caustics (light
    patterns on the ground below), color bands (stylized).
- **Atmosphere**: physically based sky with these settings (presets: clear, fair weather,
  towering cumulus, overcast, storm, cartoon set the atmosphere and the clouds together):
  - style (realistic or stylized bands), haze, blue scattering, sun glow, exposure, saturation, fog;
  - sun size, sunlight, sky light, stars, moonlight.
- **Clouds**: volumetric clouds, ray-marched at a lower resolution and blended over frames:
  - style (realistic or stylized), quality (low … ultra) and resolution;
  - coverage, density, shape size, detail, anvil (towering tops spread out), high cirrus, color;
  - base height and thickness;
  - cloud light: absorption, silver lining, ambient, shadow color, shadows on the ground;
  - wind speed and direction.
- **Time of Day**:
  - the start hour;
  - **Fixed time** (no day/night cycle) or the length of a whole day in real minutes;
  - latitude, month and north, which shape the sun's path.

The time slider in the view shows any hour without changing the file. ▶ plays the cycle at 1× to 240×
speed. `P` toggles it.

## Saving

**Save** (`Ctrl+S`) writes the heightmap, splat maps and scatter file that changed, then the JSON,
with the paths, the height range and the instance counts filled in. The editor page does not reload
after its own saves. Game pages open in other tabs reload by themselves (the `nox:asset-saved`
event).

## Code

```
src/plugin.ts         noxWorldEditor(): the Vite plugin (assetEditorPlugin from editor-kit)
src/client/main.ts    page layout, menus, toolbar, brush settings, keys, open/save
src/client/store.ts   WorldStore: the world, heights, splat maps, scatter lists, undo/redo
src/client/brush.ts   the brushes as plain functions: sculpt, paint, auto paint, scatter (tested)
src/client/actions.ts larger edits: layers, foliage types, resolution, size, fill, generate
src/client/io.ts      reading and writing the world and its binary files
src/client/viewport.ts the 3D view: terrain, brush ring, foliage, water, sky, picking, flying
src/client/catalog.ts the Landscape dock (layers, foliage, imports, thumbnails)
src/client/details.ts the Details panel
src/client/outliner.ts the Outliner
```

Undo keeps JSON snapshots, plus only the rectangle of heights or splat pixels a stroke changed, and
the scatter lists of the foliage types it changed.
