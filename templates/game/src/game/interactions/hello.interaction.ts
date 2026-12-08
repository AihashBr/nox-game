import { Interaction, type InteractionEvent } from '@nox/framework';

/**
 * Runs when the player presses E (or the gamepad's B) inside an area whose action is `hello`: the
 * `interactable` component on the ground in the main scene. Add a file like this one per action.
 */
export default class Hello extends Interaction {
  override use(event: InteractionEvent): void {
    this.game.interactions.notify(`Hello from ${event.object?.name ?? 'here'}!`);
  }
}
