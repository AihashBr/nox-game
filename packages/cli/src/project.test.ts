import { describe, expect, it } from 'vitest';
import { parseFormat } from '@nox/formats';
import { pascalCase, NAME_PATTERN } from './paths';
import { checkSceneAgainst, Project, type GameDescription } from './project';

const game: GameDescription = {
  name: 'test',
  path: 'games/test',
  objects: [
    { type: 'car', files: { object: '', behavior: null, ui: null }, properties: { color: '#fff', speed: 1 } },
  ],
  components: [{ type: 'spin', file: '', properties: { speed: 90 } }],
  scenes: [],
  errors: [],
};

function check(data: unknown) {
  const parsed = parseFormat('scene', data);
  if (!parsed.ok) throw new Error('invalid scene in test');
  return checkSceneAgainst(parsed.value, game);
}

describe('checkSceneAgainst', () => {
  it('accepts known types, components and properties', () => {
    expect(check({ objects: [{ type: 'car', properties: { speed: 3 }, components: [{ type: 'spin' }] }] })).toEqual([]);
  });

  it('reports unknown types, components, properties and wrong value types', () => {
    const issues = check({
      objects: [
        { type: 'tank' },
        {
          type: 'car',
          properties: { speed: 'fast', wings: 2 },
          components: [{ type: 'fly' }, { type: 'spin', properties: { speed: true } }],
          children: [{ type: 'boat' }],
        },
      ],
    });
    expect(issues.map((issue) => issue.path)).toEqual([
      'objects[0].type',
      'objects[1].properties.speed',
      'objects[1].properties.wings',
      'objects[1].components[0].type',
      'objects[1].components[1].properties.speed',
      'objects[1].children[0].type',
    ]);
  });
});

describe('names', () => {
  it('uses kebab-case names and PascalCase classes', () => {
    expect(NAME_PATTERN.test('fire-truck')).toBe(true);
    expect(NAME_PATTERN.test('FireTruck')).toBe(false);
    expect(NAME_PATTERN.test('fire_truck')).toBe(false);
    expect(pascalCase('fire-truck-2')).toBe('FireTruck2');
  });
});

describe('Project', () => {
  it('describes the example game from its source files', async () => {
    const description = await new Project().describe('car-demo');
    expect(description.errors).toEqual([]);
    expect(description.objects.find((item) => item.type === 'crate')?.properties).toEqual({
      size: 1,
      color: '#b5835a',
    });
    expect(description.components.map((item) => item.type)).toContain('vehicle');
    expect(description.scenes).toContain('main');
  });

  it('finds no problems in the example game', async () => {
    const results = await new Project().check('car-demo');
    expect(results.flatMap((result) => result.issues)).toEqual([]);
  });
});
