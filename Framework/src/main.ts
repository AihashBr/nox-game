import { Game } from '@framework';

const container = document.getElementById('game');
if (container === null) {
  throw new Error('index.html must contain an element with id="game".');
}

try {
  const game = await Game.create({ container, startScene: 'main' });
  game.start();
} catch (error: unknown) {
  // Show startup errors (e.g. a typo in a scene file) on the page, not only in the console.
  const message = document.createElement('pre');
  message.className = 'nox-error';
  message.textContent = error instanceof Error ? error.message : String(error);
  container.append(message);
  throw error;
}
