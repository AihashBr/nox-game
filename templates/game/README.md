# New game

A game made with the [Nox framework](../../packages/framework/README.md).

```sh
npm install          # once, from the repository root
npm run dev          # from this folder: the game at /, the scene editor at /editor
```

Your game lives in `src/game/`:

- `objects/<name>/` — `<name>.object.ts` (properties + 3D), `<name>.behavior.ts` (code), `<name>.ui.ts` (HTML)
- `components/<name>/<name>.component.ts` — reusable data + logic attached to objects
- `scenes/<name>/index.json` — what each scene contains (edit it with the scene editor)

Create files from the repository root:

```sh
npm run nox -- new object <game> <name> [--ui]
npm run nox -- new component <game> <name>
npm run nox -- new scene <game> <name>
npm run nox -- check <game>
```
