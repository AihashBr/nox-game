import type { PropertyValue, SceneObject, Vec3 } from '@nox/formats';
import type { Registry } from '@nox/framework';
import { dockPanel, icon, type IconName } from '@nox/editor-kit';
import { h } from './dom';
import { objectIcon } from './explorer';
import type { EditorStore } from './store';
import type { Viewport } from './viewport';

const HEX_COLOR = /^#(?:[0-9a-fA-F]{3}){1,2}$/;

function expandHex(color: string): string {
  return color.length === 4 ? `#${[...color.slice(1)].map((c) => c + c).join('')}` : color;
}

/** The Details panel: edits the selected object, or the scene settings when nothing is selected. */
export class Inspector {
  readonly element: HTMLElement;
  private readonly body: HTMLDivElement;
  /** Titles of the categories the person folded; they stay folded across selections. */
  private readonly folded = new Set<string>();
  private transformInputs: { position: HTMLInputElement[]; rotation: HTMLInputElement[]; scale: HTMLInputElement[] } | null = null;

  constructor(
    private readonly store: EditorStore,
    private readonly registry: Registry,
    private readonly viewport: Viewport,
  ) {
    this.body = h('div', { class: 'inspector-body details-body' });
    this.element = dockPanel({ title: 'Details', icon: 'component', class: 'inspector', body: this.body });
    store.subscribe((change) => {
      if (change.kind === 'transform') this.refreshTransform();
      else if (change.kind !== 'status') this.render();
    });
    this.render();
  }

  private render(): void {
    this.transformInputs = null;
    const { selected } = this.store;
    this.body.replaceChildren(...(selected === null ? this.sceneSettings() : this.objectEditor(selected)));
  }

  // --- Scene settings -------------------------------------------------------

  private sceneSettings(): HTMLElement[] {
    const { scene } = this.store;
    return [
      this.header('scene', this.store.sceneName, 'Scene settings'),
      this.section(
        'Settings',
        this.field('background', this.colorInput(scene.background, (value) =>
          this.store.commit(() => (this.store.scene.background = value)),
        )),
        this.field('camera fov', this.numberInput(scene.camera.fov, (value) =>
          this.store.commit(() => (this.store.scene.camera.fov = value)),
        )),
        this.field('camera position', h('span', { class: 'readonly', text: scene.camera.position.join(', ') })),
        this.field('camera look at', h('span', { class: 'readonly', text: scene.camera.lookAt.join(', ') })),
        h('button', {
          text: 'Use current view as start camera',
          on: {
            click: () => {
              const view = this.viewport.currentView();
              this.store.commit(() => {
                this.store.scene.camera.position = view.position;
                this.store.scene.camera.lookAt = view.lookAt;
              });
            },
          },
        }),
      ),
      h('p', { class: 'hint', text: 'Select an object in the view or in the Outliner to edit it.' }),
    ];
  }

  // --- Object editor --------------------------------------------------------

  private objectEditor(object: SceneObject): HTMLElement[] {
    const type = this.safe(() => this.registry.objectType(object.type));
    const folders = ['', ...this.store.folderPaths];

    const folderSelect = h(
      'select',
      {
        on: {
          change: () =>
            this.store.commit(() => {
              if (folderSelect.value === '') delete object.folder;
              else object.folder = folderSelect.value;
            }),
        },
      },
      ...folders.map((path) => {
        const option = h('option', { text: path === '' ? '(scene root)' : path, attrs: { value: path } });
        option.selected = (object.folder ?? '') === path;
        return option;
      }),
    );

    const transform = {
      position: this.vectorInputs(object.position ?? [0, 0, 0], (value) => (object.position = value)),
      rotation: this.vectorInputs(object.rotation ?? [0, 0, 0], (value) => (object.rotation = value)),
      scale: this.vectorInputs(object.scale ?? [1, 1, 1], (value) => (object.scale = value)),
    };
    this.transformInputs = transform;

    const sections: HTMLElement[] = [
      this.header(objectIcon(object), object.name ?? object.type, object.type),
      this.section(
        'Object',
        this.field('name', this.textInput(object.name ?? object.type, (value) =>
          this.store.commit(() => (object.name = value === '' ? undefined : value), { kind: 'object', object }),
        )),
        this.field('folder', folderSelect),
      ),
      this.section(
        'Transform',
        this.field('position', h('div', { class: 'vector' }, ...transform.position)),
        this.field('rotation °', h('div', { class: 'vector' }, ...transform.rotation)),
        this.field('scale', h('div', { class: 'vector' }, ...transform.scale)),
      ),
    ];

    if (type !== null) {
      sections.push(
        this.section(
          'Properties',
          ...this.propertyFields(type.defaults, object.properties, () => ({ kind: 'object', object })),
        ),
      );
    }

    sections.push(this.componentsSection(object));
    if (object.children.length > 0) {
      sections.push(
        h('p', {
          class: 'hint',
          text: `Has ${object.children.length} attached object(s) defined in the scene file.`,
        }),
      );
    }
    sections.push(
      h(
        'div',
        { class: 'actions' },
        h('button', { text: 'Duplicate (Ctrl+D)', on: { click: () => this.duplicate(object) } }),
        h('button', { class: 'danger', text: 'Delete (Del)', on: { click: () => this.remove(object) } }),
      ),
    );
    return sections;
  }

  private componentsSection(object: SceneObject): HTMLElement {
    const items = object.components.map((component, index) => {
      const type = this.safe(() => this.registry.componentType(component.type));
      return h(
        'div',
        { class: 'component' },
        h(
          'div',
          { class: 'component-header' },
          h('strong', { text: component.type }),
          h('button', {
            class: 'icon small',
            text: '✕',
            title: 'Remove component',
            on: {
              click: () =>
                this.store.commit(() => object.components.splice(index, 1), { kind: 'object', object }),
            },
          }),
        ),
        ...(type === null
          ? []
          : this.propertyFields(type.defaults, component.properties, () => ({ kind: 'object', object }))),
      );
    });

    const available = this.registry.componentTypes.filter(
      (type) => !object.components.some((component) => component.type === type.name),
    );
    const addSelect = h(
      'select',
      {
        on: {
          change: () => {
            const name = addSelect.value;
            if (name === '') return;
            this.store.commit(() => object.components.push({ type: name, properties: {} }), {
              kind: 'object',
              object,
            });
          },
        },
      },
      h('option', { text: '+ Add component', attrs: { value: '' } }),
      ...available.map((type) => h('option', { text: type.name, attrs: { value: type.name } })),
    );

    return this.section('Components', ...items, available.length > 0 ? addSelect : h('span'));
  }

  /** One input per property, typed from the class defaults. Overridden values are highlighted. */
  private propertyFields(
    defaults: Readonly<Record<string, PropertyValue>>,
    overrides: Record<string, PropertyValue>,
    change: () => { kind: 'object'; object: SceneObject },
  ): HTMLElement[] {
    const names = Object.keys(defaults);
    if (names.length === 0) return [h('p', { class: 'hint', text: 'No properties.' })];

    return names.map((name) => {
      const fallback = defaults[name];
      if (fallback === undefined) return h('span');
      const value = overrides[name] ?? fallback;
      const set = (next: PropertyValue): void => this.store.commit(() => (overrides[name] = next), change());
      const overridden = Object.hasOwn(overrides, name);

      let input: HTMLElement;
      if (typeof fallback === 'boolean') {
        input = this.checkbox(value === true, set);
      } else if (typeof fallback === 'number') {
        input = this.numberInput(typeof value === 'number' ? value : fallback, set);
      } else if (Array.isArray(fallback)) {
        input = this.textInput(Array.isArray(value) ? value.join(', ') : '', (text) => {
          const numbers = text.split(',').map((part) => Number(part.trim())).filter((n) => !Number.isNaN(n));
          set(numbers);
        });
      } else if (HEX_COLOR.test(fallback)) {
        input = this.colorInput(typeof value === 'string' ? value : fallback, set);
      } else {
        input = this.textInput(typeof value === 'string' ? value : fallback, set);
      }

      const reset = overridden
        ? h('button', {
            class: 'icon small',
            text: '↺',
            title: `Reset to default (${String(fallback)})`,
            on: { click: () => this.store.commit(() => delete overrides[name], change()) },
          })
        : null;
      const field = this.field(name, input, reset);
      if (overridden) field.classList.add('overridden');
      return field;
    });
  }

  // --- Actions --------------------------------------------------------------

  duplicate(object: SceneObject): void {
    const copy: SceneObject = structuredClone(object);
    const [x, y, z] = copy.position ?? [0, 0, 0];
    copy.position = [x + 1, y, z + 1];
    if (copy.name !== undefined) copy.name = `${copy.name} copy`;
    this.store.commit(() => {
      const { objects } = this.store.scene;
      objects.splice(objects.indexOf(object) + 1, 0, copy);
    });
    this.store.select(copy);
  }

  remove(object: SceneObject): void {
    this.store.commit(() => {
      const { objects } = this.store.scene;
      objects.splice(objects.indexOf(object), 1);
      this.store.selected = null;
    });
  }

  // --- Widgets --------------------------------------------------------------

  private refreshTransform(): void {
    const { selected } = this.store;
    if (this.transformInputs === null || selected === null) return;
    const update = (inputs: HTMLInputElement[], value: Vec3 | undefined, fallback: Vec3): void => {
      (value ?? fallback).forEach((n, index) => {
        const input = inputs[index];
        if (input !== undefined && document.activeElement !== input) input.value = String(n);
      });
    };
    update(this.transformInputs.position, selected.position, [0, 0, 0]);
    update(this.transformInputs.rotation, selected.rotation, [0, 0, 0]);
    update(this.transformInputs.scale, selected.scale, [1, 1, 1]);
  }

  private vectorInputs(value: Vec3, assign: (value: Vec3) => void): HTMLInputElement[] {
    const inputs = value.map((n, index) =>
      h('input', {
        class: `axis axis-${'xyz'[index] ?? ''}`,
        attrs: { type: 'number', step: 'any', value: String(n) },
        on: {
          change: () => {
            const next: Vec3 = [Number(inputs[0]?.value), Number(inputs[1]?.value), Number(inputs[2]?.value)];
            if (next.some((part) => Number.isNaN(part))) return;
            const { selected } = this.store;
            if (selected === null) return;
            this.store.commit(() => assign(next), { kind: 'object', object: selected });
          },
        },
      }),
    );
    return inputs;
  }

  private numberInput(value: number, onChange: (value: number) => void): HTMLInputElement {
    const input = h('input', {
      attrs: { type: 'number', step: 'any', value: String(value) },
      on: {
        change: () => {
          const next = Number(input.value);
          if (!Number.isNaN(next)) onChange(next);
        },
      },
    });
    return input;
  }

  private textInput(value: string, onChange: (value: string) => void): HTMLInputElement {
    const input = h('input', {
      attrs: { type: 'text', value },
      on: { change: () => onChange(input.value) },
    });
    return input;
  }

  private colorInput(value: string, onChange: (value: string) => void): HTMLInputElement {
    const input = h('input', {
      attrs: { type: 'color', value: expandHex(value) },
      on: { change: () => onChange(input.value) },
    });
    return input;
  }

  private checkbox(value: boolean, onChange: (value: boolean) => void): HTMLInputElement {
    const input = h('input', { attrs: { type: 'checkbox' }, on: { change: () => onChange(input.checked) } });
    input.checked = value;
    return input;
  }

  private field(label: string, input: HTMLElement, extra: HTMLElement | null = null): HTMLElement {
    return h('label', { class: 'field' }, h('span', { class: 'field-label', text: label }), input, extra);
  }

  /** The top of the panel: icon, name and kind of what is being edited. */
  private header(iconName: IconName, name: string, kind: string): HTMLElement {
    return h(
      'header',
      { class: 'details-header' },
      h('span', { class: 'details-icon' }, icon(iconName, 18)),
      h('span', { class: 'details-name', text: name }),
      h('span', { class: 'type', text: kind }),
    );
  }

  /** A category with a bar that folds it. */
  private section(title: string, ...children: HTMLElement[]): HTMLElement {
    const bar = h('h3', { text: title, title: 'Click to fold or unfold' });
    const section = h('section', { class: `section${this.folded.has(title) ? ' collapsed' : ''}` }, bar, ...children);
    bar.addEventListener('click', () => {
      if (this.folded.has(title)) this.folded.delete(title);
      else this.folded.add(title);
      section.classList.toggle('collapsed', this.folded.has(title));
    });
    return section;
  }

  private safe<T>(get: () => T): T | null {
    try {
      return get();
    } catch {
      return null;
    }
  }
}
