import { animationSlots, type AnimationRef } from '@nox/formats';
import { dockPanel, h, icon, type IconName } from '@nox/editor-kit';
import { sameRef, sameTarget, type CharacterStore, type Target } from './store';

export interface OutlinerHost {
  openAnimation(ref: AnimationRef | null, play: boolean): void;
  /** Bone names of the loaded model. */
  readonly boneNames: readonly string[];
}

/**
 * The outliner of the character editor: the model, the collision capsule, the attached items, the
 * skeleton (click a bone to adjust it in the open animation) and the filled animations of every
 * set (click one to open it in the timeline).
 */
export class CharacterOutliner {
  readonly element: HTMLElement;
  private readonly list = h('div', { class: 'tree' });
  private readonly footer = h('footer', { class: 'dock-footer' });
  private readonly folded = new Set<string>(['skeleton']);

  constructor(
    private readonly store: CharacterStore,
    private readonly host: OutlinerHost,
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

  /** Re-reads the bone list (after the model loaded). */
  render(): void {
    const { character } = this.store;
    const rows: HTMLElement[] = [
      this.targetRow({ kind: 'model' }, 'person', character.model, 'Model', 0),
      this.row('point', `Capsule ${character.height} × ${character.radius} m`, 'Collision', 0, false, 'The collision shape (set in Details)', null),
    ];

    rows.push(this.group('items', 'Attachments', character.attachments.length));
    if (!this.folded.has('items')) {
      for (const item of character.attachments) {
        rows.push(this.targetRow({ kind: 'attachment', id: item.id }, 'weapon', item.id, item.stance === undefined ? `on ${item.bone}` : `${item.stance} · ${item.bone}`, 1));
      }
    }

    const bones = this.host.boneNames;
    rows.push(this.group('skeleton', 'Skeleton', bones.length));
    if (!this.folded.has('skeleton')) {
      const tracked = new Set(this.store.activeAnimation?.boneTracks.map((track) => track.bone) ?? []);
      for (const bone of bones) rows.push(this.targetRow({ kind: 'bone', name: bone }, 'point', bone, tracked.has(bone) ? 'Adjusted' : 'Bone', 1));
    }

    const sets: [string, string | null, string[]][] = [
      ['unarmed', null, [...animationSlots.filter((slot) => character.animations[slot] !== undefined), ...Object.keys(character.customAnimations)]],
      ...Object.entries(character.stances).map(([set, value]): [string, string | null, string[]] => [set, set, animationSlots.filter((slot) => value.animations[slot] !== undefined)]),
    ];
    let filled = 0;
    for (const [label, set, names] of sets) {
      filled += names.length;
      rows.push(this.group(`set:${label}`, `Animations: ${label}`, names.length));
      if (this.folded.has(`set:${label}`)) continue;
      for (const name of names) {
        const ref: AnimationRef = { set, name };
        const active = sameRef(this.store.active, ref);
        rows.push(
          this.row('animation', name, active ? 'Open' : 'Animation', 1, active, 'Open it in the timeline and play it', () =>
            this.host.openAnimation(active ? null : ref, !active),
          ),
        );
      }
    }
    this.list.replaceChildren(...rows);
    this.footer.textContent = `${filled} animations · ${character.attachments.length} items · ${bones.length} bones`;
    this.list.querySelector('.selected')?.scrollIntoView({ block: 'nearest' });
  }

  private group(id: string, label: string, count: number): HTMLElement {
    const open = !this.folded.has(id);
    return h(
      'div',
      {
        class: 'list-row folder',
        on: {
          click: () => {
            if (open) this.folded.add(id);
            else this.folded.delete(id);
            this.render();
          },
        },
      },
      h('span', { class: 'twisty', text: open ? '▾' : '▸' }),
      icon('folder', 14),
      h('span', { class: 'label', text: label }),
      h('span', { class: 'count', text: String(count) }),
    );
  }

  private targetRow(target: Target, iconName: IconName, label: string, kind: string, depth: number): HTMLElement {
    const selected = sameTarget(target, this.store.selection);
    const hint = target.kind === 'bone' ? 'Select it; with an animation open, move it to adjust the pose' : 'Select it to move (W), rotate (E) and scale (R) it';
    return this.row(iconName, label, kind, depth, selected, hint, () => this.store.select(selected ? null : target));
  }

  private row(iconName: IconName, label: string, kind: string, depth: number, selected: boolean, title: string, onClick: (() => void) | null): HTMLElement {
    return h(
      'div',
      {
        class: `list-row${selected ? ' selected' : ''}${onClick === null ? ' empty' : ''}`,
        title,
        attrs: { style: `padding-left:${10 + depth * 16}px` },
        on: onClick === null ? {} : { click: onClick },
      },
      icon(iconName, 14),
      h('span', { class: 'label', text: label }),
      h('span', { class: 'type', text: kind }),
    );
  }
}
