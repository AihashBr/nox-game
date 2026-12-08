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

| Action | How |
|---|---|
| Select | Click an object in the view or in the Scene panel |
| Move / rotate / scale | Gizmo; `W` / `E` / `R`; `G` toggles snapping (0.25 m, 15°, 0.1) |
| Add an object | Click a type in "Add object" (placed at the center of the view, in the current folder) |
| Organize | `+ Folder`; drag objects onto folders; `✕` deletes a folder (objects move up) |
| Edit | Inspector: name, folder, transform, properties (typed from the class), components |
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
  - `explorer.ts` — folders and objects; palette of object types
  - `inspector.ts` — editors generated from property defaults
  - `main.ts` — toolbar, keyboard shortcuts, loading and saving
