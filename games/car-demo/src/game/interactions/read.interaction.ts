import { Interaction, type InteractionEvent } from '@nox/framework';

/**
 * Reading (the bookshelf's area, made in the furniture editor). The book's title is a value of the
 * area (`data.book`), so every bookshelf can hold a different one.
 */
export default class Read extends Interaction {
  override label(): string {
    return 'Read';
  }

  override use(event: InteractionEvent): void {
    const book = event.data['book'];
    this.game.interactions.notify(typeof book === 'string' ? `You read “${book}”.` : 'You read a book.');
  }
}
