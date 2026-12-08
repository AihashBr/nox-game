import { Interaction, type InteractionEvent } from '@nox/framework';

/**
 * Sitting on chairs, armchairs and sofas. Their area has an anchor (the seat): a walking character
 * is moved there and turned to face the way the seat faces. The second press stands up.
 */
export default class Sit extends Interaction {
  private seated: { position: [number, number, number]; rotation: number } | null = null;

  override label(): string {
    return this.seated === null ? 'Sit' : 'Stand up';
  }

  override use(event: InteractionEvent): void {
    const { actor } = event;
    if (this.seated !== null) {
      actor.position.fromArray(this.seated.position);
      actor.rotation.y = this.seated.rotation;
      this.seated = null;
      return;
    }
    const seat = event.anchor();
    if (seat === null) return;
    this.seated = { position: actor.position.toArray(), rotation: actor.rotation.y };
    actor.position.copy(seat.position);
    actor.rotation.y = seat.rotation;
    this.game.interactions.notify('You sit down.', 1.5);
  }

  override leave(): void {
    this.seated = null;
  }
}
