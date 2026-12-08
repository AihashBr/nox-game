import { h, round } from './dom';

/** What the form fields need from the editor that owns them. */
export interface FieldHost {
  /** Applies a change to the edited file and tells the editor. */
  commit(change: () => void): void;
  /** Selects a point in the 3D view (the ◎ button of vector fields). */
  select(handleId: string): void;
  /** Copies a file from the user's computer into the editor's folder; returns its name. */
  upload(file: File): Promise<string | null>;
}

/**
 * Form field builders shared by the editors. Every field reads and writes through getter/setter
 * functions, and registers a sync function so the panel can refresh values when something else
 * (the 3D gizmo) changes them.
 */
export class Fields {
  /** Functions that copy the current values into the inputs. */
  readonly syncs: (() => void)[] = [];

  constructor(private readonly host: FieldHost) {}

  /** Forget the fields of a panel that is about to be rebuilt. */
  reset(): void {
    this.syncs.length = 0;
  }

  syncAll(): void {
    for (const sync of this.syncs) sync();
  }

  label(text: string, input: HTMLElement): HTMLElement {
    return h('label', { class: 'row' }, h('span', { text }), input);
  }

  text(key: string, label: string, get: () => string, set: (value: string) => void, list?: string): HTMLElement {
    const input = h('input', { attrs: { type: 'text', name: key } });
    if (list !== undefined) input.setAttribute('list', `list-${list}`);
    const sync = (): void => {
      input.value = get();
    };
    input.addEventListener('input', () => this.host.commit(() => set(input.value)));
    this.syncs.push(sync);
    sync();
    return this.label(label, input);
  }

  number(key: string, label: string, get: () => number, set: (value: number) => void, limits: { min?: number; max?: number; step?: number } = {}): HTMLElement {
    const input = h('input', { attrs: { type: 'number', name: key, step: String(limits.step ?? 0.1) } });
    if (limits.min !== undefined) input.min = String(limits.min);
    if (limits.max !== undefined) input.max = String(limits.max);
    const sync = (): void => {
      input.value = String(round(get()));
    };
    input.addEventListener('input', () => {
      const value = input.valueAsNumber;
      if (Number.isFinite(value)) this.host.commit(() => set(value));
    });
    this.syncs.push(sync);
    sync();
    return this.label(label, input);
  }

  /** A slider with the value next to it. */
  slider(key: string, label: string, get: () => number, set: (value: number) => void, limits: { min: number; max: number; step?: number }): HTMLElement {
    const step = limits.step ?? (limits.max - limits.min) / 100;
    const range = h('input', { attrs: { type: 'range', name: key, min: String(limits.min), max: String(limits.max), step: String(step) } });
    const input = h('input', { attrs: { type: 'number', step: String(step) } });
    const sync = (): void => {
      range.value = String(get());
      input.value = String(round(get()));
    };
    range.addEventListener('input', () => {
      input.value = String(round(range.valueAsNumber));
      this.host.commit(() => set(range.valueAsNumber));
    });
    input.addEventListener('input', () => {
      const value = input.valueAsNumber;
      if (!Number.isFinite(value)) return;
      range.value = String(value);
      this.host.commit(() => set(value));
    });
    this.syncs.push(sync);
    sync();
    return this.label(label, h('div', { class: 'slider' }, range, input));
  }

  check(label: string, get: () => boolean, set: (value: boolean) => void): HTMLElement {
    const input = h('input', { attrs: { type: 'checkbox' } });
    const sync = (): void => {
      input.checked = get();
    };
    input.addEventListener('change', () => this.host.commit(() => set(input.checked)));
    this.syncs.push(sync);
    sync();
    return h('label', { class: 'row' }, input, h('span', { text: label }));
  }

  /** A color picker (hex `#rrggbb`). */
  color(label: string, get: () => string, set: (value: string) => void): HTMLElement {
    const input = h('input', { attrs: { type: 'color' } });
    const sync = (): void => {
      input.value = expandColor(get());
    };
    input.addEventListener('input', () => this.host.commit(() => set(input.value)));
    this.syncs.push(sync);
    sync();
    return this.label(label, input);
  }

  /** Two numbers side by side (e.g. a texture repeat). */
  vec2(label: string, get: () => [number, number], set: (value: [number, number]) => void, step = 0.1): HTMLElement {
    const inputs = [0, 1].map(() => h('input', { attrs: { type: 'number', step: String(step) } }));
    const sync = (): void => inputs.forEach((input, index) => (input.value = String(round(get()[index] ?? 0))));
    for (const input of inputs) {
      input.addEventListener('input', () => {
        const [x, y] = inputs.map((item) => item.valueAsNumber);
        if (x === undefined || y === undefined || !Number.isFinite(x) || !Number.isFinite(y)) return;
        this.host.commit(() => set([x, y]));
      });
    }
    this.syncs.push(sync);
    sync();
    return this.label(label, h('div', { class: 'vec3' }, ...inputs));
  }

  /** A drop-down. `options` are the allowed values. */
  select(label: string, options: readonly string[], get: () => string, set: (value: string) => void, key = ''): HTMLElement {
    const input = h('select', { attrs: { name: key } }, ...options.map((option) => h('option', { text: option, attrs: { value: option } })));
    const sync = (): void => {
      input.value = get();
    };
    input.addEventListener('change', () => this.host.commit(() => set(input.value)));
    this.syncs.push(sync);
    sync();
    return this.label(label, input);
  }

  /** Three numbers; with a handle id, a button that selects the point in the 3D view. */
  vec3(label: string, get: () => [number, number, number], set: (value: [number, number, number]) => void, handleId?: string): HTMLElement {
    const inputs = [0, 1, 2].map(() => h('input', { attrs: { type: 'number', step: '0.05' } }));
    const sync = (): void => inputs.forEach((input, index) => (input.value = String(round(get()[index] ?? 0))));
    for (const input of inputs) {
      input.addEventListener('input', () => {
        const [x, y, z] = inputs.map((item) => item.valueAsNumber);
        if (x === undefined || y === undefined || z === undefined || ![x, y, z].every(Number.isFinite)) return;
        this.host.commit(() => set([x, y, z]));
      });
    }
    this.syncs.push(sync);
    sync();
    const row = h('div', { class: 'vec3' }, ...inputs);
    if (handleId !== undefined) {
      row.append(h('button', { class: 'place', text: '◎', title: 'Show and move in the 3D view', on: { click: () => this.host.select(handleId) } }));
    }
    return this.label(label, row);
  }

  /**
   * A file name field with an Import button: pick files from the computer, they are copied into
   * the editor's folder and the first one that matches `main` is chosen. Other picked files (a
   * .bin or textures for a .gltf) are copied along.
   */
  fileField(key: string, label: string, get: () => string, set: (value: string) => void, list: string, main: RegExp, accept: string, onChosen?: () => void): HTMLElement {
    const input = h('input', { attrs: { type: 'text', name: key, list: `list-${list}` } });
    const sync = (): void => {
      input.value = get();
    };
    input.addEventListener('input', () => this.host.commit(() => set(input.value)));
    input.addEventListener('change', () => onChosen?.());
    const picker = h('input', { attrs: { type: 'file', accept, multiple: '' } });
    picker.hidden = true;
    picker.addEventListener('change', () => {
      const picked = [...(picker.files ?? [])];
      picker.value = '';
      void (async () => {
        let chosen: string | null = null;
        for (const file of picked) {
          const name = await this.host.upload(file);
          if (name !== null && chosen === null && main.test(name)) chosen = name;
        }
        if (chosen === null) return;
        const name = chosen;
        this.host.commit(() => set(name));
        sync();
        onChosen?.();
      })();
    });
    this.syncs.push(sync);
    sync();
    return h(
      'div',
      { class: 'row' },
      h('span', { text: label }),
      h('div', { class: 'file' }, input, h('button', { text: 'Import…', title: 'Copy a file from your computer into the folder', on: { click: () => picker.click() } }), picker),
    );
  }
}

/** `#abc` → `#aabbcc` (the color input needs six digits). */
function expandColor(value: string): string {
  if (/^#[0-9a-fA-F]{3}$/.test(value)) return `#${[...value.slice(1)].map((digit) => digit + digit).join('')}`.toLowerCase();
  return /^#[0-9a-fA-F]{6}$/.test(value) ? value.toLowerCase() : '#ffffff';
}
