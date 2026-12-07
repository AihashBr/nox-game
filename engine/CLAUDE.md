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
enter/exit animations) and a building editor (walls, doors, windows, textures, normal maps),
working like VS Code (web tech in a desktop app). The owner explicitly allowed going beyond.

## Decisions

- Each tool is a web app (TypeScript, three.js, Vite) in its own folder, usable in the browser
  during development; **Nox Studio** (`studio/`, Electron) will host all tools in one app.
- Executables are built by CI and published as GitHub Releases, never committed.
- Every tool saves JSON in a format from `@nox/formats` (validated, with JSON Schema); the
  runtime reads it through generic components. Tools never generate code people must edit.
- The scene editor shows folders only (no hierarchy): objects build their internal hierarchy
  in `render()`.
- Routes are world positions, so they are edited in the scene editor, not the character editor.

## Scene editor (`scene-editor/`, working)

Vite plugin (`noxSceneEditor()`, dev only) serving `/editor` and the `/__nox/scenes` API.
The client runs in the game's dev server, uses `Registry.load({ scenes: false })` and a
`World` with host `null` to render real objects without running behaviors. Saves through the
API (validated, `compactScene` + `stringifyJson`); the plugin suppresses the editor's own hot
reload and emits `nox:scene-saved` so game pages reload. See `scene-editor/README.md`.

## Next

Follow the roadmap in `README.md`: framework asset loading + physics, `editor-kit/` extracted
from the scene editor, Nox Studio, then the vehicle, character and building editors.
