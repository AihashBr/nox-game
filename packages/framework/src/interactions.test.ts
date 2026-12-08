import { Object3D, PerspectiveCamera, Scene, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { Controls } from './controls';
import type { Game } from './game';
import { Input } from './input';
import { Interaction, Interactions, insideZone, type InteractionClass, type InteractionEvent } from './interactions';

function setup(scripts: ReadonlyMap<string, InteractionClass> = new Map()) {
  const target = new EventTarget();
  const input = new Input(target as unknown as Window);
  const controls = new Controls({ input, target, container: null, getGamepads: () => [], initialDevice: 'keyboard' });
  const camera = new PerspectiveCamera();
  const scene = new Scene();
  const game = { controls, camera, scene } as unknown as Game;
  const interactions = new Interactions(game, null, scripts);
  const actor = new Object3D();
  interactions.actor = actor;
  const press = (): void => {
    target.dispatchEvent(Object.assign(new Event('keydown'), { code: 'KeyE', repeat: false }));
  };
  const frame = (): void => {
    controls.update(1 / 60);
    interactions.update(1 / 60);
    input.endFrame();
  };
  return { interactions, actor, press, frame, game };
}

describe('Interactions', () => {
  it('tests boxes and round areas in zone space', () => {
    expect(insideZone({ shape: 'box', size: [2, 2, 1] }, new Vector3(0.9, 1, 0.4))).toBe(true);
    expect(insideZone({ shape: 'box', size: [2, 2, 1] }, new Vector3(0.9, 1, 0.6))).toBe(false);
    expect(insideZone({ shape: 'round', size: [2, 2, 0] }, new Vector3(0.7, 0.5, 0.7))).toBe(true);
    expect(insideZone({ shape: 'round', size: [2, 2, 0] }, new Vector3(0.8, 0.5, 0.8))).toBe(false);
  });

  it('runs the script of the zone the player is in, on enter, use and leave', () => {
    const calls: string[] = [];
    class Read extends Interaction {
      override label(): string {
        return 'Read';
      }
      override enter(event: InteractionEvent): void {
        calls.push(`enter ${event.item ?? ''}`);
      }
      override use(event: InteractionEvent): void {
        calls.push(`use ${String(event.data['book'])}`);
      }
      override leave(): void {
        calls.push('leave');
      }
    }
    const { interactions, actor, press, frame } = setup(new Map([['read-book', Read]]));
    const shelf = new Object3D();
    shelf.position.set(10, 0, 0);
    shelf.rotation.y = Math.PI / 2;
    // In front of the shelf: +Z in its space, which its turn makes +X in the world.
    const handle = interactions.add({ id: 'read', action: 'read-book', position: [0, 0, 1], size: [1, 2, 1], data: { book: 'diary' } }, shelf, { item: 'bookshelf' });
    actor.position.set(0, 0, 0);
    frame();
    expect(interactions.focused).toBeNull();
    actor.position.set(11, 0, 0);
    frame();
    expect(interactions.focused).toBe(handle);
    expect(interactions.labelOf(handle)).toBe('Read');
    press();
    frame();
    actor.position.set(0, 0, 0);
    frame();
    expect(calls).toEqual(['enter bookshelf', 'use diary', 'leave']);
    expect(interactions.focused).toBeNull();
  });

  it('prefers higher priority, then the nearest zone, and skips disabled ones', () => {
    const { interactions, frame } = setup();
    const owner = new Object3D();
    const far = interactions.add({ id: 'far', action: 'sit', position: [0.6, 0, 0], size: [4, 2, 4] }, owner);
    const near = interactions.add({ id: 'near', action: 'sit', position: [0.1, 0, 0], size: [4, 2, 4] }, owner);
    const important = interactions.add({ id: 'important', action: 'open', position: [1.5, 0, 0], size: [4, 2, 4], priority: 1 }, owner);
    frame();
    expect(interactions.focused).toBe(important);
    important.enabled = false;
    frame();
    expect(interactions.focused).toBe(near);
    interactions.remove(near);
    frame();
    expect(interactions.focused).toBe(far);
    expect(interactions.labelOf(far)).toBe('Sit');
  });

  it('runs "enter" zones without a key and gives the anchor in world space', () => {
    const anchors: number[][] = [];
    const { interactions, actor, frame } = setup();
    interactions.on('sit', {
      use(event) {
        const anchor = event.anchor();
        if (anchor !== null) anchors.push([...anchor.position.toArray().map((v) => Math.round(v * 100) / 100), Math.round(anchor.rotation * 100) / 100]);
      },
    });
    const chair = new Object3D();
    chair.position.set(5, 0, 5);
    interactions.add({ id: 'sit', action: 'sit', trigger: 'enter', shape: 'round', size: [2, 2, 0], anchor: { position: [0, 0.45, 0.2], rotation: 0 } }, chair);
    actor.position.set(5, 0, 5.5);
    frame();
    frame();
    expect(anchors).toEqual([[5, 0.45, 5.2, 0]]);
  });
});
