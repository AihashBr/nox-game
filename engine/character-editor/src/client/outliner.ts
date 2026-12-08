import { animationSlots, type Animation } from '@nox/formats';
import { dockPanel, h, icon, type IconName } from '@nox/editor-kit';
import type { CharacterStore } from './store';

export interface OutlinerPreview {
  /** Resolves with an error message, or '' when playing. */
  play(file: string, clip: string | undefined, speed: number, loop: boolean): Promise<string>;
}

/**
 * The outliner of the character editor: the model (select it to place it with the gizmo), the
 * collision capsule and the animation slots (click a filled slot to preview it on the model).
 */
export class CharacterOutliner {
  readonly element: HTMLElement;
  private readonly list = h('div', { class: 'tree' });
  private readonly footer = h('footer', { class: 'dock-footer' });

  constructor(
    private readonly store: CharacterStore,
    private readonly preview: OutlinerPreview,
    private readonly say: (text: string, bad?: boolean) => void,
  ) {
    this.element = dockPanel({
      title: 'Outliner',
      icon: 'person',
      class: 'outliner',
      body: h(
        'div',
        { class: 'outliner-body' },
        h('div', { class: 'list-header' }, h('span', { text: 'Item Label' }), h('span', { text: 'Type' })),
        this.list,
      ),
      footer: this.footer,
    });
    store.subscribe(() => this.render());
    this.render();
  }

  private render(): void {
    const { character, modelSelected } = this.store;
    const rows: HTMLElement[] = [
      this.row('person', character.model, 'Model', modelSelected, 'Select to move (W), rotate (E) and scale (R) the model', () =>
        this.store.selectModel(!modelSelected),
      ),
      this.row('point', `Capsule ${character.height} × ${character.radius} m`, 'Collision', false, 'The collision shape (set in Details)', null),
    ];
    const slots: [string, Animation | undefined][] = [
      ...animationSlots.map((slot): [string, Animation | undefined] => [slot, character.animations[slot]]),
      ...Object.entries(character.customAnimations),
    ];
    let filled = 0;
    for (const [name, animation] of slots) {
      if (animation === undefined) {
        rows.push(this.row('animation', name, 'Empty slot', false, 'No animation yet: import one in Details › Animations', null, true));
        continue;
      }
      filled += 1;
      rows.push(
        this.row('animation', name, 'Animation', false, `Preview ${animation.file}${animation.clip === undefined ? '' : ` › ${animation.clip}`}`, () => {
          this.preview.play(animation.file, animation.clip, animation.speed, animation.loop).then(
            (error) => this.say(error === '' ? `Playing "${name}".` : error, error !== ''),
            (error: unknown) => this.say(error instanceof Error ? error.message : String(error), true),
          );
        }),
      );
    }
    this.list.replaceChildren(...rows);
    this.footer.textContent = `${filled} of ${slots.length} animation slots filled`;
  }

  private row(iconName: IconName, label: string, kind: string, selected: boolean, title: string, onClick: (() => void) | null, empty = false): HTMLElement {
    return h(
      'div',
      {
        class: `list-row${selected ? ' selected' : ''}${empty ? ' empty' : ''}`,
        title,
        on: onClick === null ? {} : { click: onClick },
      },
      icon(iconName, 14),
      h('span', { class: 'label', text: label }),
      h('span', { class: 'type', text: kind }),
    );
  }
}
