import type { PropertyValue } from '@nox/formats';
import { pascalCase } from './paths';

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

function propertiesLiteral(properties: Readonly<Record<string, PropertyValue>>, indent: string): string {
  const entries = Object.entries(properties);
  if (entries.length === 0) return '{}';
  const lines = entries.map(([key, value]) => {
    const name = IDENTIFIER.test(key) ? key : JSON.stringify(key);
    const text = Array.isArray(value) ? `[${value.join(', ')}]` : typeof value === 'string' ? `'${value.replaceAll("'", "\\'")}'` : String(value);
    return `${indent}  ${name}: ${text},`;
  });
  return `{\n${lines.join('\n')}\n${indent}}`;
}

export interface ObjectTemplateOptions {
  description: string;
  properties: Readonly<Record<string, PropertyValue>>;
}

export function objectFile(name: string, options: ObjectTemplateOptions): string {
  const className = pascalCase(name);
  const hasColor = typeof options.properties['color'] === 'string';
  const color = hasColor ? 'this.properties.color' : "'#9aa5b1'";
  return `import { BoxGeometry, Mesh, MeshStandardMaterial, type Object3D } from 'three';
import { GameObject } from '@nox/framework';

/** ${options.description} */
export default class ${className} extends GameObject {
  override properties = ${propertiesLiteral(options.properties, '  ')};

  render(): Object3D {
    // Placeholder shape: replace it with the real model.
    const mesh = new Mesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial({ color: ${color} }));
    mesh.position.y = 0.5;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }
}
`;
}

export function behaviorFile(name: string): string {
  const className = pascalCase(name);
  return `import { Behavior } from '@nox/framework';
import type ${className} from './${name}.object';

export default class ${className}Behavior extends Behavior<${className}> {
  override start(): void {
    // Runs once, before the first update. Every object of the scene already exists.
  }

  override update(_dt: number): void {
    // Runs every frame. dt = seconds since the previous frame.
  }

  override end(): void {
    // Runs once, when the object is destroyed or the scene changes.
  }
}
`;
}

export function uiFile(name: string): string {
  const className = pascalCase(name);
  return `import { ObjectUI } from '@nox/framework';
import type ${className} from './${name}.object';

export default class ${className}UI extends ObjectUI<${className}> {
  // 'screen': place it with CSS. 'object': follows the object on screen.
  override anchor = 'object' as const;
  override anchorOffset: [number, number, number] = [0, 1.5, 0];

  render(): HTMLElement {
    const element = document.createElement('div');
    element.textContent = this.object.name;
    Object.assign(element.style, {
      padding: '2px 6px',
      borderRadius: '4px',
      background: 'rgba(0, 0, 0, 0.6)',
      color: '#fff',
      font: '12px system-ui, sans-serif',
    });
    return element;
  }

  override update(_dt: number): void {
    // Refresh the element here.
  }
}
`;
}

export interface ComponentTemplateOptions {
  description: string;
  properties: Readonly<Record<string, PropertyValue>>;
}

export function componentFile(name: string, options: ComponentTemplateOptions): string {
  const className = pascalCase(name);
  return `import { Component } from '@nox/framework';

/** ${options.description} */
export default class ${className} extends Component {
  override properties = ${propertiesLiteral(options.properties, '  ')};

  override update(_dt: number): void {
    // Runs every frame for each object that has this component. Remove it if not needed.
  }
}
`;
}
