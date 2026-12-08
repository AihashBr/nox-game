import { Interaction } from '@nox/framework';

const REPLIES = ['Ding-dong! Nobody answers.', 'Ding-dong… still nobody.', 'A neighbor shouts: “They went for a drive!”'];

/**
 * The doorbell of the house (an `interactable` area in front of its door, made in the scene
 * editor). Every zone whose action is `ring-bell` runs this script.
 */
export default class RingBell extends Interaction {
  private rings = 0;

  override use(): void {
    this.rings++;
    this.game.interactions.notify(REPLIES[Math.min(this.rings, REPLIES.length) - 1] ?? '');
  }
}
