# Scene editor

Visual editor for the scenes of a Nox game (`src/game/scenes/<name>/index.json`).

## Use

It is a Vite plugin, already enabled in every game (`vite.config.ts`):

```ts
import { noxSceneEditor } from '@nox/scene-editor';

export default defineConfig({ plugins: [noxSceneEditor()] });
```

Run the game (`npm run dev` in its folder, or `npm run dev -w @nox/game-<name>` from the root)
and open **`/editor/scene`**, e.g. `http://localhost:5173/editor/scene` (`/editor` is the page that
lists all editors). It only exists in development; it is
not part of builds.

The window follows the layout of desktop game engine editors: menus and toolbar on top, the 3D
view with its floating tool bar, the **Content Browser** under it (toggle with the Content Drawer
button or `Ctrl+Space`), the **Outliner** and **Details** panels on the right, and a status bar.
Panel sizes can be dragged and are remembered.

| Action | How |
|---|---|
| Select | Click an object in the view or in the Outliner (search box filters by name, type or folder) |
| Move / rotate / scale | Gizmo; `W` / `E` / `R`; `G` toggles snapping (0.25 m, 15°, 0.1) |
| Add an object | Content Browser › Objects: click a type (placed at the center of the view) or drag it into the view (placed where it is dropped), in the current folder |
| Add a component | Content Browser › Components: click it to add it to the selected object, or use "+ Add component" in Details |
| Open a scene | The toolbar list, File menu or Content Browser › Scenes; Vehicles opens the vehicle editor |
| Organize | Outliner: `Folder`; drag objects onto folders; `✕` deletes a folder (objects move up) |
| Edit | Details: name, folder, transform, properties (typed from the class), components; click a category bar to fold it |
| Reset a property | `↺` next to an overridden (highlighted) property |
| Duplicate / delete | `Ctrl+D` / `Delete` |
| Undo / redo | `Ctrl+Z` / `Ctrl+Shift+Z` (or `Ctrl+Y`) |
| Focus selection | `F` |
| Save | `Ctrl+S` — the game in another tab reloads by itself |
| Play | Saves and opens the game on this scene (`/?scene=<name>`) |
| Scene settings | With nothing selected: background, field of view, "Use current view as start camera" |

## How it works

- `src/plugin.ts` (Node): serves the editor page and a small API, `/__nox/scenes`, to list, read,
  save (validated with `@nox/formats`) and delete scenes. When the editor saves, the normal hot
  reload is skipped for the editor and a `nox:scene-saved` event tells game pages to reload.
- `src/client/` (browser): runs inside the game's dev server, so it discovers the game's objects
  and components exactly like the game does (`Registry.load()`), and renders them with a `World`
  in edit mode (`render()` runs, behaviors and UIs do not).
  - `store.ts` — scene being edited, selection, undo/redo (snapshots)
  - `viewport.ts` — three.js view, orbit camera, gizmo, picking
  - `explorer.ts` — the Outliner: folders and objects, search
  - `content.ts` — the Content Browser: object types, components, scenes, vehicles
  - `inspector.ts` — the Details panel: editors generated from property defaults
  - `main.ts` — layout (editor-kit workbench), menus, toolbar, keyboard shortcuts, loading and saving
