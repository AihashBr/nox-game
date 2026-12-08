import { describeIssues } from '@nox/formats';
import { gameFile, listAssets } from './assets';
import { describeModel, inspectModel } from './gltf';
import { Project } from './project';

const HELP = `nox — Nox project tools

Usage:
  nox games                                 List games
  nox describe <game>                       Object types, components and scenes of a game (JSON)
  nox check [game]                          Validate scenes against the game's code
  nox assets <game>                         Editor files, models, textures and sounds of a game
  nox inspect <game> <file>                 Size, nodes, bones and clips of a glTF/GLB model
  nox new game <name>                       Create games/<name> from the template
  nox new object <game> <name> [--no-behavior] [--ui]
  nox new component <game> <name>
  nox new scene <game> <name>

Names use lowercase letters, digits and dashes, e.g. "fire-truck".`;

async function run(args: string[]): Promise<number> {
  const project = new Project();
  const flags = new Set(args.filter((arg) => arg.startsWith('--')));
  const [command, ...rest] = args.filter((arg) => !arg.startsWith('--'));

  switch (command) {
    case 'games':
      console.log(project.listGames().join('\n'));
      return 0;

    case 'describe': {
      const game = rest[0];
      if (game === undefined) break;
      console.log(JSON.stringify(await project.describe(game), null, 2));
      return 0;
    }

    case 'check': {
      const results = await project.check(rest[0]);
      let failed = 0;
      for (const { file, issues } of results) {
        if (issues.length === 0) {
          console.log(`✔ ${file}`);
        } else {
          failed += 1;
          console.log(`✘ ${file}\n${describeIssues(issues)}`);
        }
      }
      return failed === 0 ? 0 : 1;
    }

    case 'assets': {
      const game = rest[0];
      if (game === undefined) break;
      console.log(listAssets(project, game));
      return 0;
    }

    case 'inspect': {
      const [game, file] = rest;
      if (game === undefined || file === undefined) break;
      const path = gameFile(project, game, file);
      console.log(describeModel(inspectModel(path), project.relative(path)));
      return 0;
    }

    case 'new': {
      const [kind, first, second] = rest;
      if (kind === 'game' && first !== undefined) {
        console.log(`Created ${project.createGame(first)}\nRun it: npm run dev -w @nox/game-${first}`);
        return 0;
      }
      if (kind === 'object' && first !== undefined && second !== undefined) {
        const files = project.createObject(first, second, {
          behavior: !flags.has('--no-behavior'),
          ui: flags.has('--ui'),
        });
        console.log(`Created:\n${files.map((file) => `  ${file}`).join('\n')}`);
        return 0;
      }
      if (kind === 'component' && first !== undefined && second !== undefined) {
        console.log(`Created ${project.createComponent(first, second)}`);
        return 0;
      }
      if (kind === 'scene' && first !== undefined && second !== undefined) {
        console.log(`Created ${await project.createScene(first, second)}`);
        return 0;
      }
      break;
    }

    default:
      break;
  }

  console.log(HELP);
  return command === undefined || command === 'help' ? 0 : 1;
}

try {
  process.exitCode = await run(process.argv.slice(2));
} catch (error: unknown) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
