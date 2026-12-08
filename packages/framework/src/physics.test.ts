import { Group } from 'three';
import { describe, expect, it } from 'vitest';
import { GameObject } from './game-object';
import { Physics } from './physics';
import { Registry, type GameModules } from './registry';
import { RigidBody } from './rigid-body';
import { World, type WorldHost } from './world';

class Thing extends GameObject {
  override properties = {};
  render(): Group {
    return new Group();
  }
}

class Body extends RigidBody {}
const modules: GameModules = {
  objects: { '/src/game/objects/thing/thing.object.ts': Thing },
  behaviors: {},
  uis: {},
  components: { '/src/game/components/rigid-body/rigid-body.component.ts': Body },
  scenes: {},
};

async function setup() {
  const physics = await Physics.create();
  const host = { game: { physics }, uiLayer: {} } as unknown as WorldHost;
  const world = new World(Registry.fromModules(modules), host);
  const spawn = (name: string, y: number, properties: Record<string, unknown>) =>
    world.create({
      type: world.registry.objectType('thing'),
      name,
      position: [0, y, 0],
      rotation: undefined,
      scale: undefined,
      properties: {},
      components: [{ type: world.registry.componentType('rigid-body'), properties }],
      children: [],
    });
  return { physics, world, spawn };
}

describe('Physics', () => {
  it('drops a dynamic body onto a fixed one and lets it rest', async () => {
    const { physics, world, spawn } = await setup();
    spawn('Ground', -0.5, { type: 'fixed', size: [20, 1, 20] });
    const crate = spawn('Crate', 5, { size: [1, 1, 1] });
    world.startNewObjects();

    for (let i = 0; i < 180; i++) physics.step(1 / 60);

    // The crate (half-height 0.5) rests on top of the ground (top surface at y = 0).
    expect(crate.node.position.y).toBeGreaterThan(0.45);
    expect(crate.node.position.y).toBeLessThan(0.6);
    physics.dispose();
  });

  it('runs at a fixed step whatever the frame rate', async () => {
    const run = async (frames: number, dt: number) => {
      const { physics, world, spawn } = await setup();
      const body = spawn('Ball', 100, { shape: 'sphere' });
      world.startNewObjects();
      for (let i = 0; i < frames; i++) physics.step(dt);
      const y = body.node.position.y;
      physics.dispose();
      return y;
    };
    expect(await run(60, 1 / 60)).toBeCloseTo(await run(120, 1 / 120), 5);
  });

  it('removes the body when the object is destroyed', async () => {
    const { physics, world, spawn } = await setup();
    const crate = spawn('Crate', 5, {});
    world.startNewObjects();
    expect(physics.world.bodies.len()).toBe(1);
    crate.destroy();
    world.flushDestroyed();
    expect(physics.world.bodies.len()).toBe(0);
    physics.dispose();
  });

  it('rejects an unknown shape', async () => {
    const { world, spawn } = await setup();
    spawn('Bad', 0, { shape: 'torus' });
    expect(() => world.startNewObjects()).toThrow('unknown rigid body shape "torus"');
  });
});

