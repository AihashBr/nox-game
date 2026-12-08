# editor-kit

Code shared by the Nox editors:

- `h()` (DOM helper) and `round()`.
- `Fields` (form rows bound to a value: text, numbers, vectors, files with **Import…**, checkboxes),
  `ask()` (dialog), `request()` / `uploadFile()` (talk to the editor's dev-server API).
- `base.css` — the look every editor shares: a dark, dense workbench inspired by desktop game
  engine editors.
- The workbench (`workbench.ts`), building blocks of that layout:
  - `menuBar()` — logo (link to `/editor`), drop-down menus (items can be built when the menu
    opens), the open document's tab with an unsaved-changes mark.
  - `toolbar()`, `toolButton()` (icon, label, `play` / `primary` variants), `toolGroup()`,
    `toolSeparator()`.
  - `dockPanel()` — a panel with a tab (Outliner, Details, Content Browser), tools and a footer.
  - `split()` — two panes with a draggable gutter; sizes are remembered; one side can be collapsed.
  - `viewportBar()` and `pill()` — controls floating over a 3D view; `setActive()` for tool sets.
  - `statusBar()` — messages and info at the bottom.
- `icon(name)` — small original line icons (`icons.ts`).
- `assetEditorPlugin` (`@nox/editor-kit/plugin`) and server helpers (`@nox/editor-kit/server`) for
  editors that save JSON files of a `@nox/formats` format.

Still to move here from the scene editor: viewport, orbit camera, gizmo and undo/redo.
