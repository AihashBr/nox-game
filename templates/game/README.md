# New game

A game made with the [Nox framework](../../packages/framework/README.md).

```sh
npm install          # once, from the repository root
npm run dev          # from this folder: the game at /, the editors at /editor
```

Your game lives in `src/game/`:

- `objects/<name>/` — `<name>.object.ts` (properties + 3D), `<name>.behavior.ts` (code), `<name>.ui.ts` (HTML)
- `components/<name>/<name>.component.ts` — reusable data + logic attached to objects
- `scenes/<name>/index.json` — what each scene contains (edit it with the scene editor)
- `interactions/<action>.interaction.ts` — what happens when the player uses an interaction area
  (the `interactable` component, or furniture areas from the furniture editor). The example
  `hello` area is on the ground, 4 m to the right of the player: walk there and press E.

Create files from the repository root:

```sh
npm run nox -- new object <game> <name> [--ui]
npm run nox -- new component <game> <name>
npm run nox -- new scene <game> <name>
npm run nox -- check <game>
```
