# Car demo

Example game for the [Nox framework](../../packages/framework/README.md): drive a car, drop crates
that spin and disappear, with a follow camera, a name tag above the car and a help panel.

```sh
npm run dev -w @nox/game-car-demo     # from the repository root
```

Then open the game at `/` and the editors at `/editor` (scene editor at `/editor/scene`).

| Key | Action |
|---|---|
| W / ↑ | accelerate |
| S / ↓ | brake / reverse |
| A D / ← → | steer |
| Space | drop a crate |

Shows: objects split into `.object.ts` / `.behavior.ts` / `.ui.ts`, components with and without
logic (`speed`, `spin`, `lifetime`), `game.spawn()` with components, `destroy()`, `find()`, an
object-anchored UI and a screen UI.
