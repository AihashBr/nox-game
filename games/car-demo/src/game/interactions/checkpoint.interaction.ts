import { Interaction, type InteractionEvent } from '@nox/framework';

/** A walk-in area (trigger `enter`): runs as soon as the player drives in, no key needed. */
export default class Checkpoint extends Interaction {
  private readonly passed = new Set<string>();

  override use(event: InteractionEvent): void {
    const name = event.object?.name ?? 'checkpoint';
    const first = !this.passed.has(name);
    this.passed.add(name);
    this.game.interactions.notify(first ? `Checkpoint: ${name}!` : `${name} again.`, 2);
  }
}
