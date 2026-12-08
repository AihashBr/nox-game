import { Interaction } from '@nox/framework';

/** Beds: a short rest. A real game could skip time here (the `sky` component's time of day). */
export default class Sleep extends Interaction {
  override use(): void {
    this.game.interactions.notify('Zzz… You feel rested.');
  }
}
