import {
  animationKey,
  animationSlots,
  attachmentVisible,
  KEYFRAME_TOLERANCE,
  parseAnimationKey,
  removeKeyframe,
  sampleKeyframes,
  setKeyframe,
  type AnimationRef,
  type Keyframe,
  type Vec3,
} from '@nox/formats';
import { dockPanel, h, icon, round, toolButton, type IconName } from '@nox/editor-kit';
import { parseTargetId, refLabel, sameTarget, targetId, type CharacterStore, type Target } from './store';
import type { Viewport } from './viewport';

interface Track {
  target: Target;
  label: string;
  icon: IconName;
  keys: Keyframe[];
  /** Extra controls in the track header (visibility, bone mode). */
  extra: HTMLElement | null;
}

interface SelectedKey {
  target: string;
  time: number;
}

const CHANNELS = ['position', 'rotation', 'scale'] as const;
type Channel = (typeof CHANNELS)[number];

/** Distance between ruler ticks: about ten labels over the clip. */
function tickStep(duration: number): number {
  for (const step of [0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10]) if (duration / step <= 10) return step;
  return 20;
}

/**
 * The timeline under the 3D view: opens an animation, plays it, scrubs it, and shows one track per
 * thing that has keyframes in it (the model, each item, each adjusted bone). Moving the selection
 * with the gizmo sets a keyframe at the playhead; ◆ Key stores the selection's current offset.
 */
export class Timeline {
  readonly element: HTMLElement;
  private readonly picker = h('select', { class: 'timeline-picker', title: 'Animation to edit' });
  private readonly playButton: HTMLButtonElement;
  private readonly timeLabel = h('span', { class: 'timeline-time' });
  private readonly names = h('div', { class: 'tl-names' });
  private readonly area = h('div', { class: 'tl-area' });
  private readonly ruler = h('div', { class: 'tl-ruler' });
  private readonly lanes = h('div', { class: 'tl-lanes' });
  private readonly playhead = h('div', { class: 'tl-playhead' });
  private readonly footer = h('footer', { class: 'dock-footer tl-footer' });
  private selectedKey: SelectedKey | null = null;
  private rulerFor = -1;

  constructor(
    private readonly store: CharacterStore,
    private readonly viewport: Viewport,
  ) {
    this.playButton = toolButton({ icon: 'play', title: 'Play / pause (Space)', onClick: () => viewport.togglePlay() });
    this.picker.addEventListener('change', () => {
      const value = this.picker.value;
      this.viewport.openAnimation(value === '' ? null : parseAnimationKey(value), false);
    });
    this.area.append(this.ruler, this.lanes, this.playhead);
    this.element = dockPanel({
      title: 'Timeline',
      icon: 'animation',
      class: 'timeline',
      tools: [
        h('label', { class: 'toolbar-field' }, this.picker),
        toolButton({ icon: 'undo', title: 'Go to the start', onClick: () => viewport.setTime(0) }),
        this.playButton,
        this.timeLabel,
        toolButton({ icon: 'point', label: 'Key', title: 'Store the current offset of the selection at the playhead (K)', onClick: () => this.keySelection() }),
        toolButton({ icon: 'trash', title: 'Delete the selected keyframe (Delete)', onClick: () => this.deleteSelectedKey() }),
      ],
      body: h('div', { class: 'tl-body' }, this.names, this.area),
      footer: this.footer,
    });

    this.ruler.addEventListener('pointerdown', (event) => this.scrub(event));
    this.lanes.addEventListener('pointerdown', (event) => {
      if (event.target === this.lanes || (event.target instanceof HTMLElement && event.target.classList.contains('tl-lane'))) this.scrub(event);
    });
    window.addEventListener('keydown', (event) => this.onKey(event));
    store.subscribe((source) => {
      // A gizmo move in an animation sets a keyframe at the playhead: select it.
      const { active, selection } = this.store;
      if (source === 'viewport' && active !== null && selection !== null) this.selectedKey = { target: targetId(selection), time: round(this.viewport.time) };
      this.render();
    });
    this.render();
  }

  /** Called by the viewport when the time or the open animation changes. */
  refreshTime(): void {
    const { duration, time } = this.viewport;
    this.timeLabel.textContent = this.store.active === null ? 'T-pose' : `${time.toFixed(2)} / ${duration.toFixed(2)} s`;
    this.playhead.hidden = this.store.active === null || duration <= 0;
    this.playhead.style.left = this.position(time);
    if (duration !== this.rulerFor) this.render();
  }

  /** Called by the viewport when playback starts or stops. */
  refreshPlayback(): void {
    this.playButton.replaceChildren(icon(this.viewport.isPlaying ? 'pause' : 'play'));
    this.playButton.classList.toggle('active', this.viewport.isPlaying);
    this.playButton.disabled = this.store.active === null;
  }

  // --- Rendering ---------------------------------------------------------------------------

  private render(): void {
    this.fillPicker();
    const ref = this.store.active;
    const duration = this.viewport.duration;
    this.rulerFor = duration;
    this.renderRuler(duration);
    const tracks = ref === null ? [] : this.tracks(ref);
    if (this.selectedKey !== null && !tracks.some((track) => targetId(track.target) === this.selectedKey?.target && track.keys.some((key) => Math.abs(key.time - (this.selectedKey?.time ?? 0)) <= KEYFRAME_TOLERANCE))) {
      this.selectedKey = null;
    }
    this.names.replaceChildren(h('div', { class: 'tl-name tl-corner', text: ref === null ? 'No animation open' : refLabel(ref) }), ...tracks.map((track) => this.trackName(track)));
    this.lanes.replaceChildren(...tracks.map((track) => this.lane(track, duration)));
    if (ref === null) {
      this.lanes.append(h('p', { class: 'hint tl-empty', text: 'T-pose: the gizmo edits the base position of the model and the items. Open an animation (above, in the Outliner or in Details) to set keyframes.' }));
    } else if (duration <= 0) {
      this.lanes.append(h('p', { class: 'hint tl-empty', text: 'Loading the animation… (it needs the model and the animation file)' }));
    }
    this.renderFooter(tracks);
    this.refreshTime();
    this.refreshPlayback();
  }

  private fillPicker(): void {
    const { character, active } = this.store;
    const option = (ref: AnimationRef): HTMLOptionElement => h('option', { text: ref.name, attrs: { value: animationKey(ref) } });
    const unarmed = [
      ...animationSlots.filter((slot) => character.animations[slot] !== undefined).map((name) => option({ set: null, name })),
      ...Object.keys(character.customAnimations).map((name) => option({ set: null, name })),
    ];
    const sets = Object.entries(character.stances).map(([set, value]) =>
      h('optgroup', { attrs: { label: `${set} set` } }, ...animationSlots.filter((slot) => value.animations[slot] !== undefined).map((name) => option({ set, name }))),
    );
    this.picker.replaceChildren(h('option', { text: 'T-pose (no animation)', attrs: { value: '' } }), h('optgroup', { attrs: { label: 'Unarmed' } }, ...unarmed), ...sets);
    this.picker.value = active === null ? '' : animationKey(active);
  }

  private renderRuler(duration: number): void {
    this.ruler.replaceChildren();
    if (duration <= 0) return;
    const step = tickStep(duration);
    for (let time = 0; time <= duration + 1e-6; time += step) {
      this.ruler.append(h('span', { class: 'tl-tick', text: String(round(time)), attrs: { style: `left:${this.position(time)}` } }));
    }
  }

  /** Every track of an animation: model, items, adjusted bones, and the selected bone. */
  private tracks(ref: AnimationRef): Track[] {
    const { character } = this.store;
    const animation = this.store.activeAnimation;
    const tracks: Track[] = [{ target: { kind: 'model' }, label: 'Model', icon: 'person', keys: this.store.keyframes({ kind: 'model' }, ref), extra: null }];
    for (const item of character.attachments) {
      const target: Target = { kind: 'attachment', id: item.id };
      const shown = attachmentVisible(item, ref);
      const eye = h('button', {
        class: `icon small tl-eye${shown ? '' : ' off'}`,
        title: shown ? 'Shown in this animation: click to hide it here' : 'Hidden in this animation: click to show it',
        on: {
          click: (event) => {
            event.stopPropagation();
            this.store.commit(() => {
              const key = animationKey(ref);
              const adjust = item.perAnimation[key] ?? { keyframes: [] };
              adjust.visible = !shown;
              if (adjust.visible === item.visible && adjust.keyframes.length === 0) delete item.perAnimation[key];
              else item.perAnimation[key] = adjust;
            }, 'panel');
          },
        },
      }, icon('eye', 12));
      tracks.push({ target, label: item.id, icon: 'component', keys: this.store.keyframes(target, ref), extra: eye });
    }
    const bones = new Set((animation?.boneTracks ?? []).map((track) => track.bone));
    const selected = this.store.selection;
    if (selected?.kind === 'bone') bones.add(selected.name);
    for (const bone of bones) {
      const target: Target = { kind: 'bone', name: bone };
      const track = animation?.boneTracks.find((item) => item.bone === bone);
      const mode = h('select', { class: 'tl-mode', title: 'additive: added on top of the clip; replace: overrides the clip' }, h('option', { text: 'add', attrs: { value: 'additive' } }), h('option', { text: 'replace', attrs: { value: 'replace' } }));
      mode.value = track?.mode ?? 'additive';
      mode.disabled = track === undefined;
      mode.addEventListener('click', (event) => event.stopPropagation());
      mode.addEventListener('change', () =>
        this.store.commit(() => {
          if (track !== undefined) track.mode = mode.value === 'replace' ? 'replace' : 'additive';
        }, 'panel'),
      );
      tracks.push({ target, label: bone, icon: 'point', keys: this.store.keyframes(target, ref), extra: mode });
    }
    return tracks;
  }

  private trackName(track: Track): HTMLElement {
    const selected = sameTarget(track.target, this.store.selection);
    return h(
      'div',
      {
        class: `tl-name${selected ? ' selected' : ''}`,
        title: 'Select it to move it with the gizmo',
        on: { click: () => this.store.select(track.target) },
      },
      icon(track.icon, 12),
      h('span', { class: 'label', text: track.label }),
      h('span', { class: 'count', text: track.keys.length === 0 ? '' : String(track.keys.length) }),
      track.extra,
    );
  }

  private lane(track: Track, duration: number): HTMLElement {
    const id = targetId(track.target);
    const lane = h('div', { class: `tl-lane${sameTarget(track.target, this.store.selection) ? ' selected' : ''}` });
    if (duration <= 0) return lane;
    for (const key of track.keys) {
      const selected = this.selectedKey?.target === id && Math.abs(this.selectedKey.time - key.time) <= KEYFRAME_TOLERANCE;
      const channels = CHANNELS.filter((channel) => key[channel] !== undefined).join(', ');
      const diamond = h('span', {
        class: `tl-key${selected ? ' selected' : ''}`,
        title: `${key.time.toFixed(2)} s · ${channels} (drag to move it in time)`,
        attrs: { style: `left:${this.position(key.time)}` },
      });
      diamond.addEventListener('pointerdown', (event) => this.dragKey(event, diamond, track.target, key));
      lane.append(diamond);
    }
    return lane;
  }

  private renderFooter(tracks: Track[]): void {
    const selected = this.selectedKey;
    const track = selected === null ? undefined : tracks.find((item) => targetId(item.target) === selected.target);
    const key = track?.keys.find((item) => selected !== null && Math.abs(item.time - selected.time) <= KEYFRAME_TOLERANCE);
    const ref = this.store.active;
    if (track === undefined || key === undefined || ref === null) {
      const hint =
        ref === null
          ? 'Pick an animation to edit it.'
          : this.store.selection === null
            ? 'Select the model, an item (click it) or a bone (click a joint), pick a time, then move it with the gizmo: that sets a keyframe.'
            : 'Move the selection with the gizmo (W E R) to set a keyframe at the playhead, or press ◆ Key. Click a keyframe to edit its values.';
      this.footer.replaceChildren(h('span', { class: 'hint', text: hint }));
      return;
    }
    const isBoneReplace = track.target.kind === 'bone' && this.store.activeAnimation?.boneTracks.find((item) => item.bone === (track.target.kind === 'bone' ? track.target.name : ''))?.mode === 'replace';
    const time = h('input', { attrs: { type: 'number', step: '0.01', min: '0', value: String(key.time) } });
    time.addEventListener('change', () => {
      const next = time.valueAsNumber;
      if (Number.isFinite(next)) this.moveKey(track.target, key, next);
    });
    const inputs = CHANNELS.map((channel) => this.channelInputs(track.target, ref, key, channel, isBoneReplace));
    this.footer.replaceChildren(
      h('span', { class: 'tl-key-title' }, h('span', { class: 'tl-key selected static' }), h('strong', { text: track.label }), h('span', { text: ' at' })),
      time,
      h('span', { text: 's' }),
      ...inputs,
    );
  }

  /** Three inputs for one channel of a keyframe; empty when the keyframe does not set it. */
  private channelInputs(target: Target, ref: AnimationRef, key: Keyframe, channel: Channel, absolute: boolean): HTMLElement {
    const value = key[channel];
    const neutral: Vec3 = channel === 'scale' ? [1, 1, 1] : [0, 0, 0];
    const inputs = [0, 1, 2].map((index) =>
      h('input', {
        attrs: { type: 'number', step: channel === 'rotation' ? '1' : '0.01', value: value === undefined ? '' : String(value[index]), placeholder: absolute ? '' : String(neutral[index]) },
      }),
    );
    for (const input of inputs) {
      input.addEventListener('change', () => {
        const next = inputs.map((item, index) => (item.value === '' ? (value?.[index] ?? neutral[index] ?? 0) : item.valueAsNumber));
        const [x, y, z] = next;
        if (x === undefined || y === undefined || z === undefined || !next.every(Number.isFinite)) return;
        this.store.commit(() => this.store.setKeyframes(target, ref, setKeyframe(this.store.keyframes(target, ref), { time: key.time, [channel]: [x, y, z] })), 'panel');
      });
    }
    const label = { position: 'Position', rotation: 'Rotation °', scale: 'Scale' }[channel];
    return h('span', { class: 'tl-channel', title: absolute ? `${label} (absolute)` : `${label} offset` }, h('span', { text: label }), h('span', { class: 'vec3' }, ...inputs));
  }

  // --- Editing -------------------------------------------------------------------------------

  /** `left` of something at `time` in the lanes (10 px margins). */
  private position(time: number): string {
    const duration = this.viewport.duration;
    const fraction = duration <= 0 ? 0 : Math.min(Math.max(time / duration, 0), 1);
    return `calc(10px + (100% - 20px) * ${fraction})`;
  }

  private timeAt(clientX: number): number {
    const rect = this.area.getBoundingClientRect();
    const fraction = (clientX - rect.left - 10) / Math.max(1, rect.width - 20);
    // Whole hundredths of a second keep keyframe times readable.
    return Math.round(Math.min(Math.max(fraction, 0), 1) * this.viewport.duration * 100) / 100;
  }

  private scrub(event: PointerEvent): void {
    if (this.store.active === null || this.viewport.duration <= 0) return;
    event.preventDefault();
    const element = event.currentTarget;
    if (!(element instanceof HTMLElement)) return;
    element.setPointerCapture(event.pointerId);
    this.viewport.setTime(this.timeAt(event.clientX));
    const move = (moveEvent: PointerEvent): void => this.viewport.setTime(this.timeAt(moveEvent.clientX));
    const up = (): void => {
      element.removeEventListener('pointermove', move);
      element.removeEventListener('pointerup', up);
    };
    element.addEventListener('pointermove', move);
    element.addEventListener('pointerup', up);
  }

  /** Click a keyframe: select it and its target, jump to it. Drag it: move it in time. */
  private dragKey(event: PointerEvent, diamond: HTMLElement, target: Target, key: Keyframe): void {
    event.preventDefault();
    event.stopPropagation();
    diamond.setPointerCapture(event.pointerId);
    const startX = event.clientX;
    let time = key.time;
    let moved = false;
    const move = (moveEvent: PointerEvent): void => {
      if (!moved && Math.abs(moveEvent.clientX - startX) < 3) return;
      moved = true;
      time = Math.round(this.timeAt(moveEvent.clientX) * 100) / 100;
      diamond.style.left = this.position(time);
      this.viewport.setTime(time);
    };
    const up = (): void => {
      diamond.removeEventListener('pointermove', move);
      diamond.removeEventListener('pointerup', up);
      this.selectedKey = { target: targetId(target), time: moved ? time : key.time };
      if (moved) this.moveKey(target, key, time);
      else this.viewport.setTime(key.time);
      if (!sameTarget(target, this.store.selection)) this.store.select(target);
      else this.render();
    };
    diamond.addEventListener('pointermove', move);
    diamond.addEventListener('pointerup', up);
  }

  private moveKey(target: Target, key: Keyframe, time: number): void {
    const ref = this.store.active;
    if (ref === null) return;
    const clamped = round(Math.min(Math.max(time, 0), this.viewport.duration || time));
    this.selectedKey = { target: targetId(target), time: clamped };
    this.store.commit(() => {
      const others = removeKeyframe(this.store.keyframes(target, ref), key.time);
      this.store.setKeyframes(target, ref, setKeyframe(others, { ...key, time: clamped }));
    }, 'panel');
  }

  /** ◆ Key: stores the selection's offset at the playhead (all three channels). */
  keySelection(): void {
    const ref = this.store.active;
    const target = this.store.selection ?? { kind: 'model' as const };
    if (ref === null) return;
    const time = round(this.viewport.time);
    const current = sampleKeyframes(this.store.keyframes(target, ref), time);
    const round3 = (value: Vec3): Vec3 => [round(value[0]), round(value[1]), round(value[2])];
    this.selectedKey = { target: targetId(target), time };
    this.store.commit(
      () => this.store.setKeyframes(target, ref, setKeyframe(this.store.keyframes(target, ref), { time, position: round3(current.position), rotation: round3(current.rotation), scale: round3(current.scale) })),
      'panel',
    );
  }

  deleteSelectedKey(): void {
    const ref = this.store.active;
    const selected = this.selectedKey;
    if (ref === null || selected === null) return;
    const target = parseTargetId(selected.target);
    if (target === null) return;
    this.selectedKey = null;
    this.store.commit(() => this.store.setKeyframes(target, ref, removeKeyframe(this.store.keyframes(target, ref), selected.time)), 'panel');
  }

  get hasSelectedKey(): boolean {
    return this.selectedKey !== null;
  }

  private onKey(event: KeyboardEvent): void {
    const element = event.target;
    if (element instanceof HTMLInputElement || element instanceof HTMLSelectElement || element instanceof HTMLTextAreaElement) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.code === 'Space' && this.store.active !== null) {
      event.preventDefault();
      this.viewport.togglePlay();
    } else if (event.code === 'KeyK') this.keySelection();
    else if ((event.code === 'Delete' || event.code === 'Backspace') && this.selectedKey !== null) {
      event.preventDefault();
      this.deleteSelectedKey();
    }
  }
}
