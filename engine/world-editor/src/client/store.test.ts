import { describe, expect, it } from 'vitest';
import { Heightfield } from '@nox/framework';
import { SplatMaps } from '@nox/framework/internal';
import { newWorld, WorldStore } from './store';

function store(): WorldStore {
  return new WorldStore('test', newWorld('Test'), new Heightfield(64, 17), SplatMaps.blank(16, 1), []);
}

function raise(target: WorldStore): void {
  target.beginStroke('heights');
  target.field.heights[0] = (target.field.heights[0] ?? 0) + 1;
  target.strokeChanged({ c0: 0, r0: 0, c1: 0, r1: 0 });
  target.endStroke();
}

describe('WorldStore unsaved state', () => {
  it('is saved again when edits are undone back to the saved state', () => {
    const target = store();
    target.load('test', newWorld('Test'), new Heightfield(64, 17), SplatMaps.blank(16, 1), []);
    expect(target.dirty).toBe(false);
    raise(target);
    target.commit(() => (target.world.water.level = 3));
    expect(target.dirty).toBe(true);
    target.undo();
    expect(target.dirty).toBe(true);
    target.undo();
    expect(target.dirty).toBe(false);
    expect(target.field.heights[0]).toBe(0);
    target.redo();
    expect(target.dirty).toBe(true);
  });

  it('follows the state saved in the middle of the history', () => {
    const target = store();
    raise(target);
    target.dirty = false; // saved here
    raise(target);
    expect(target.dirty).toBe(true);
    target.undo();
    expect(target.dirty).toBe(false);
    target.undo();
    expect(target.dirty).toBe(true);
    target.redo();
    expect(target.dirty).toBe(false);
  });

  it('treats merged edits after a save as a new state', () => {
    const target = store();
    target.commit(() => (target.world.water.level = 1), { merge: 'level' });
    target.dirty = false;
    target.commit(() => (target.world.water.level = 2), { merge: 'level' });
    expect(target.dirty).toBe(true);
  });

  it('stays unsaved for a new world until it is saved', () => {
    const target = store();
    target.dirty = true;
    raise(target);
    target.undo();
    expect(target.dirty).toBe(true);
  });
});
