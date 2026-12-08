# Contributing

Thanks for helping! Games, framework features, editor improvements, docs and bug reports are
all welcome.

## Setup

```sh
npm install
npm run check        # types, lint and tests must pass
```

## Rules

- **English everywhere**: code, comments, docs, file names, commit messages.
- **TypeScript strict, fully typed**: no `any` (use `unknown` and narrow it), no `@ts-ignore`,
  no non-null assertions (`!`). ESLint enforces this.
- **Original games only**: do not recreate existing games (names, characters, art, levels).
- **Assets**: only add art/sound you made (CC BY 4.0) or whose license allows redistribution;
  credit third-party assets in a `CREDITS.md` (see [LICENSE-ASSETS.md](LICENSE-ASSETS.md)).
- A game must not import another game's files; shared code goes into `packages/framework`.
- Keep the framework small: add features when a real game needs them, with tests.
- Changing a file format in `packages/formats`: update tests, run `npm run schemas`, and bump
  the format `version` if old files would no longer be valid.

## Adding a game

```sh
npm run nox -- new game my-game
npm run nox -- new object my-game enemy --ui
npm run dev -w @nox/game-my-game     # /editor lists the editors; /editor/scene builds scenes
npm run nox -- check my-game
```

Add a `README.md` with the controls and what the game shows.

## Pull requests

1. Create a branch, keep the change focused.
2. Run `npm run check` and `npm run nox -- check`.
3. Describe what changed and how you tested it (screenshots help for visual changes).

CI runs the same checks and builds every game.
