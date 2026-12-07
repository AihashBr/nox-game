# @nox/cli

Project tools, available as `npm run nox -- <command>` from the repository root.

```
nox games                                   List games
nox describe <game>                         Object types, components and scenes (JSON)
nox check [game]                            Validate scenes against the game's code
nox new game <name>                         Create games/<name> from templates/game
nox new object <game> <name> [--no-behavior] [--ui]
nox new component <game> <name>
nox new scene <game> <name>
```

`describe` and `check` import the game's TypeScript classes (through tsx) to read their typed
default `properties`, so they always match the code. The same `Project` class powers the MCP
server.
