import { BoxGeometry, Group, Mesh, MeshStandardMaterial, type Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import { Behavior } from './behavior';
import { Component } from './component';
import { GameObject } from './game-object';
import { Registry, type GameModules } from './registry';
import { World, type WorldHost } from './world';

const log: string[] = [];

class Box extends GameObject {
  override properties = { size: 1, color: '#ffffff', tags: [1, 2] };
  render(): Object3D {
    log.push(`render ${this.name} size=${this.properties.size}`);
    return new Group();
  }
}

class BoxBehavior extends Behavior<Box> {
  override start(): void {
    log.push(`start ${this.object.name}`);
  }
  override update(): void {
    log.push(`update ${this.object.name}`);
  }
  override end(): void {
    log.push(`end ${this.object.name}`);
  }
}

class Tick extends Component {
  override properties = { rate: 1 };
  override start(): void {
    log.push(`component start ${this.object.name}`);
  }
  override update(): void {
    log.push(`component update ${this.object.name}`);
  }
  override end(): void {
    log.push(`component end ${this.object.name}`);
  }
}

const modules: GameModules = {
  objects: { '/src/game/objects/box/box.object.ts': Box },
  behaviors: { '/src/game/objects/box/box.behavior.ts': BoxBehavior },
  uis: {},
  components: { '/src/game/components/tick/tick.component.ts': Tick },
  scenes: {
    '/src/game/scenes/main/index.json': {
      objects: [
        {
          type: 'box',
          name: 'Parent',
          properties: { size: 2 },
          components: [{ type: 'tick' }],
          children: [{ type: 'box', name: 'Child' }],
        },
      ],
    },
  },
};

// The world only needs a host object in play mode; the UI layer is unused without UIs.
const host = { game: {}, uiLayer: {} } as unknown as WorldHost;

function loadMain(world: World): void {
  for (const object of world.registry.scene('main').objects) world.create(world.blueprintOf(object));
}

describe('Registry', () => {
  it('indexes types by folder name and reads default properties', () => {
    const registry = Registry.fromModules(modules);
    expect(registry.objectType('box').defaults).toEqual({ size: 1, color: '#ffffff', tags: [1, 2] });
    expect(registry.objectType(Box).behaviorClass).toBe(BoxBehavior);
    expect(registry.componentType('tick').defaults).toEqual({ rate: 1 });
    expect(registry.sceneNames).toEqual(['main']);
  });

  it('rejects files not named after their folder', () => {
    expect(() =>
      Registry.fromModules({ ...modules, objects: { '/src/game/objects/box/crate.object.ts': Box } }),
    ).toThrow('must be named "box.object.ts"');
  });

  it('rejects invalid scenes with every problem listed', () => {
    expect(() =>
      Registry.fromModules({ ...modules, scenes: { '/src/game/scenes/bad/index.json': { objects: [{ name: 'x' }] } } }),
    ).toThrow(/Scene "bad" is invalid:\n- objects\[0\]\.type/);
  });
});

describe('World', () => {
  it('runs the lifecycle in order: components before behaviors, children after parents', () => {
    log.length = 0;
    const world = new World(Registry.fromModules(modules), host);
    loadMain(world);
    world.startNewObjects();
    world.update(0.016);
    world.objects[0]?.destroy();
    expect(log).toEqual([
      'render Parent size=2',
      'render Child size=1',
      'component start Parent',
      'start Parent',
      'start Child',
      'component update Parent',
      'update Parent',
      'update Child',
    ]);

    log.length = 0;
    world.flushDestroyed();
    expect(log).toEqual(['end Child', 'end Parent', 'component end Parent']);
    expect(world.objects).toHaveLength(0);
  });

  it('builds the three.js hierarchy and finds components', () => {
    const world = new World(Registry.fromModules(modules), host);
    loadMain(world);
    const [parent, child] = world.objects;
    expect(child?.parent).toBe(parent);
    expect(child?.node.parent).toBe(parent?.node);
    expect(parent?.requireComponent(Tick).properties.rate).toBe(1);
    expect(child?.getComponent(Tick)).toBeUndefined();
  });

  it('checks property overrides by name and type', () => {
    const world = new World(Registry.fromModules(modules), host);
    const type = world.registry.objectType('box');
    const blueprint = (properties: Record<string, unknown>) => ({
      type,
      name: 'B',
      position: undefined,
      rotation: undefined,
      scale: undefined,
      properties,
      components: [],
      children: [],
    });
    expect(() => world.create(blueprint({ wings: true }))).toThrow('unknown property "wings"');
    expect(() => world.create(blueprint({ size: 'big' }))).toThrow('property "size" must be number');
    expect(() => world.create(blueprint({ tags: [1, 'x'] }))).toThrow('must be number[]');
  });

  it('only renders in edit mode (no behaviors, no game)', () => {
    log.length = 0;
    const world = new World(Registry.fromModules(modules), null);
    loadMain(world);
    world.startNewObjects();
    world.update(0.016);
    expect(log.filter((line) => line.startsWith('start') || line.startsWith('update'))).toEqual([]);
    expect(() => world.objects[0]?.game).toThrow('not available in the editor');
  });

  it('disposes geometries and materials of destroyed objects', () => {
    class Solid extends GameObject {
      override properties = {};
      readonly geometry = new BoxGeometry();
      readonly material = new MeshStandardMaterial();
      render(): Object3D {
        return new Group().add(new Mesh(this.geometry, this.material));
      }
    }
    const solidModules: GameModules = {
      ...modules,
      objects: { ...modules.objects, '/src/game/objects/solid/solid.object.ts': Solid },
    };
    const world = new World(Registry.fromModules(solidModules), host);
    const solid = world.create({
      type: world.registry.objectType('solid'),
      name: 'S',
      position: undefined,
      rotation: undefined,
      scale: undefined,
      properties: {},
      components: [],
      children: [],
    }) as Solid;
    let disposed = 0;
    solid.geometry.addEventListener('dispose', () => disposed++);
    solid.material.addEventListener('dispose', () => disposed++);
    solid.destroy();
    world.flushDestroyed();
    expect(disposed).toBe(2);
  });
});
