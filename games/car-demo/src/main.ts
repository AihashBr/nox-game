import { Game } from '@nox/framework';

const container = document.getElementById('game');
if (container === null) {
  throw new Error('index.html must contain an element with id="game".');
}

// `?scene=level-2` opens another scene (used by the editor's Play button).
const startScene = new URLSearchParams(location.search).get('scene') ?? 'main';

try {
  const game = await Game.create({ container, startScene });
  // Keep the player's control settings (remapped keys, sensitivity, touch layout…) between visits.
  // This demo has no settings screen; a game builds its own with the `game.controls` API.
  game.controls.persist('car-demo-controls');
  game.start();
} catch (error: unknown) {
  // Show startup errors (e.g. a typo in a scene file) on the page, not only in the console.
  const message = document.createElement('pre');
  message.className = 'nox-error';
  message.textContent = error instanceof Error ? error.message : String(error);
  container.append(message);
  throw error;
}

// Reload when an editor saves a scene, vehicle, building, world… (dev only).
import.meta.hot?.on('nox:scene-saved', () => location.reload());
import.meta.hot?.on('nox:asset-saved', () => location.reload());
