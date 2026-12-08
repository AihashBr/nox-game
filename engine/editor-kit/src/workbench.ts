import { h } from './dom';
import { icon, type IconName } from './icons';

/** One entry of a menu; `null` draws a separator. */
export interface MenuItem {
  label: string;
  /** Shown on the right, e.g. `Ctrl+S`. It is only a hint: the editor handles the keys itself. */
  shortcut?: string;
  action: () => void;
  /** Checked when the menu opens. */
  disabled?: () => boolean;
}

export interface Menu {
  label: string;
  /** The entries, or a function that builds them each time the menu opens (e.g. recent files). */
  items: readonly (MenuItem | null)[] | (() => readonly (MenuItem | null)[]);
}

export interface MenuBar {
  readonly element: HTMLElement;
  /** Shows the open document as a tab (name, and a dot when it has unsaved changes). */
  setDocument(name: string, dirty: boolean): void;
}

/** The top bar: logo, drop-down menus and the open document's tab. */
export function menuBar(options: { app: string; menus: readonly Menu[]; /** Icon of the document tab. */ icon?: IconName }): MenuBar {
  let open: { button: HTMLButtonElement; list: HTMLElement } | null = null;

  const close = (): void => {
    if (open === null) return;
    open.list.remove();
    open.button.classList.remove('open');
    open = null;
  };

  const show = (menu: Menu, button: HTMLButtonElement): void => {
    close();
    const list = h('div', { class: 'menu-list', attrs: { role: 'menu' } });
    const items = typeof menu.items === 'function' ? menu.items() : menu.items;
    for (const item of items) {
      if (item === null) {
        list.append(h('div', { class: 'menu-separator' }));
        continue;
      }
      const entry = h(
        'button',
        {
          class: 'menu-item',
          attrs: { role: 'menuitem' },
          on: {
            click: () => {
              close();
              item.action();
            },
          },
        },
        h('span', { text: item.label }),
        h('span', { class: 'menu-shortcut', text: item.shortcut ?? '' }),
      );
      entry.disabled = item.disabled?.() ?? false;
      list.append(entry);
    }
    const rect = button.getBoundingClientRect();
    list.style.left = `${rect.left}px`;
    list.style.top = `${rect.bottom}px`;
    document.body.append(list);
    button.classList.add('open');
    open = { button, list };
  };

  const buttons = options.menus.map((menu) => {
    const button = h('button', { class: 'menu-button', text: menu.label });
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      if (open?.button === button) close();
      else show(menu, button);
    });
    // Like desktop menus: once one is open, hovering another opens it.
    button.addEventListener('pointerenter', () => {
      if (open !== null && open.button !== button) show(menu, button);
    });
    return button;
  });
  window.addEventListener('click', close);
  // Capture phase: an Escape that closes a menu must not reach the editor (e.g. clear the selection).
  window.addEventListener(
    'keydown',
    (event) => {
      if (event.code !== 'Escape' || open === null) return;
      event.stopImmediatePropagation();
      close();
    },
    true,
  );
  window.addEventListener('blur', close);

  const tabName = h('span', { class: 'doc-name' });
  const tab = h('div', { class: 'doc-tab', title: 'Open document' }, icon(options.icon ?? 'scene', 14), tabName);
  const element = h(
    'header',
    { class: 'menubar' },
    h('a', { class: 'brand', title: 'All editors', attrs: { href: '/editor' } }, brandMark()),
    ...buttons,
    h('div', { class: 'menubar-spacer' }),
    tab,
    h('span', { class: 'app-name', text: options.app }),
  );
  return {
    element,
    setDocument(name, dirty) {
      tabName.textContent = `${name}${dirty ? '*' : ''}`;
      tab.classList.toggle('dirty', dirty);
    },
  };
}

/** The Nox mark: a rounded hexagon with an "N". */
function brandMark(): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '20');
  svg.setAttribute('height', '20');
  const shape = document.createElementNS(ns, 'path');
  shape.setAttribute('d', 'M12 2l8.7 5v10L12 22l-8.7-5V7z');
  shape.setAttribute('fill', '#e6e6e6');
  const letter = document.createElementNS(ns, 'path');
  letter.setAttribute('d', 'M8.5 16V8h1.4l4.2 5.4V8h1.4v8h-1.4l-4.2-5.4V16z');
  letter.setAttribute('fill', '#151515');
  svg.append(shape, letter);
  return svg;
}

export interface ToolButtonOptions {
  icon?: IconName;
  label?: string;
  title: string;
  onClick: () => void;
  /** `play`: the green Play button; `primary`: blue. */
  variant?: 'play' | 'primary';
}

/** A toolbar button: an icon, an optional label, a tooltip. */
export function toolButton(options: ToolButtonOptions): HTMLButtonElement {
  const button = h('button', {
    class: `tool${options.variant === undefined ? '' : ` ${options.variant}`}${options.label === undefined ? ' icon-only' : ''}`,
    title: options.title,
    on: { click: () => options.onClick() },
  });
  if (options.icon !== undefined) button.append(icon(options.icon));
  if (options.label !== undefined) button.append(h('span', { text: options.label }));
  return button;
}

/** Buttons drawn as one segmented control (e.g. the transform tools). */
export function toolGroup(...children: Node[]): HTMLElement {
  return h('div', { class: 'tool-group' }, ...children);
}

export function toolSeparator(): HTMLElement {
  return h('span', { class: 'tool-separator' });
}

/** The row of buttons under the menus. */
export function toolbar(...children: (Node | null)[]): HTMLElement {
  return h('div', { class: 'main-toolbar' }, ...children);
}

export interface DockPanelOptions {
  title: string;
  icon?: IconName;
  body: HTMLElement;
  /** Buttons on the right of the tab strip. */
  tools?: readonly Node[];
  /** A line under the body, e.g. "12 actors". */
  footer?: HTMLElement;
  class?: string;
}

/** A docked panel with a tab (like Outliner, Details, Content Browser). */
export function dockPanel(options: DockPanelOptions): HTMLElement {
  const tab = h('div', { class: 'dock-tab' });
  if (options.icon !== undefined) tab.append(icon(options.icon, 14));
  tab.append(h('span', { text: options.title }));
  return h(
    'section',
    { class: `dock${options.class === undefined ? '' : ` ${options.class}`}` },
    h('header', { class: 'dock-tabs' }, tab, h('div', { class: 'dock-tools' }, ...(options.tools ?? []))),
    h('div', { class: 'dock-body' }, options.body),
    options.footer ?? null,
  );
}

export interface Split {
  readonly element: HTMLElement;
  /** Hides or shows the fixed-size side (e.g. the content drawer). */
  setCollapsed(collapsed: boolean): void;
  readonly collapsed: boolean;
}

export interface SplitOptions {
  /** `row`: side by side; `column`: one above the other. */
  direction: 'row' | 'column';
  first: HTMLElement;
  second: HTMLElement;
  /** Which side keeps its size when the window is resized. */
  fixed: 'first' | 'second';
  /** Initial size of the fixed side, in pixels. */
  size: number;
  min?: number;
  /** Remembers the size between visits (localStorage) under this id. */
  id?: string;
}

/** Two panes with a draggable gutter between them. */
export function split(options: SplitOptions): Split {
  const { direction, first, second, fixed } = options;
  const min = options.min ?? 120;
  const key = options.id === undefined ? null : `nox-editor-split:${options.id}`;
  let size = options.size;
  if (key !== null) {
    const saved = Number(localStorage.getItem(key));
    if (Number.isFinite(saved) && saved >= min) size = saved;
  }
  const fixedPane = fixed === 'first' ? first : second;
  const flexPane = fixed === 'first' ? second : first;
  const gutter = h('div', { class: `gutter gutter-${direction}` });
  const element = h('div', { class: `split split-${direction}` }, first, gutter, second);
  flexPane.classList.add('pane-flex');
  fixedPane.classList.add('pane-fixed');
  let collapsed = false;

  const apply = (): void => {
    fixedPane.style.flexBasis = `${size}px`;
    fixedPane.hidden = collapsed;
    gutter.hidden = collapsed;
  };
  apply();

  gutter.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    gutter.setPointerCapture(event.pointerId);
    gutter.classList.add('dragging');
    const start = direction === 'row' ? event.clientX : event.clientY;
    const startSize = size;
    const total = direction === 'row' ? element.clientWidth : element.clientHeight;
    const move = (moveEvent: PointerEvent): void => {
      const delta = (direction === 'row' ? moveEvent.clientX : moveEvent.clientY) - start;
      const signed = fixed === 'first' ? delta : -delta;
      size = Math.min(Math.max(startSize + signed, min), Math.max(min, total - min));
      apply();
    };
    const up = (): void => {
      gutter.classList.remove('dragging');
      gutter.removeEventListener('pointermove', move);
      gutter.removeEventListener('pointerup', up);
      if (key !== null) localStorage.setItem(key, String(Math.round(size)));
    };
    gutter.addEventListener('pointermove', move);
    gutter.addEventListener('pointerup', up);
  });

  return {
    element,
    setCollapsed(value) {
      collapsed = value;
      apply();
    },
    get collapsed() {
      return collapsed;
    },
  };
}

export interface StatusBar {
  readonly element: HTMLElement;
  /** Shows a message; `bad` for errors. */
  say(text: string, bad?: boolean): void;
  /** Text on the right (e.g. object count, "Saved"). */
  setInfo(text: string): void;
}

/** The bottom line: optional buttons on the left, the last message, info on the right. */
export function statusBar(...left: Node[]): StatusBar {
  const message = h('span', { class: 'status-message' });
  const info = h('span', { class: 'status-info' });
  const element = h('footer', { class: 'statusbar' }, ...left, h('span', { class: 'status-icon' }, icon('log', 14)), message, info);
  return {
    element,
    say(text, bad = false) {
      message.textContent = text;
      message.title = text;
      message.classList.toggle('bad', bad);
    },
    setInfo(text) {
      info.textContent = text;
    },
  };
}

/** A small bar floating at the top of a 3D view: controls on the left and on the right. */
export function viewportBar(left: readonly Node[], right: readonly Node[]): HTMLElement {
  return h('div', { class: 'viewport-bar' }, h('div', { class: 'viewport-bar-side' }, ...left), h('div', { class: 'viewport-bar-side' }, ...right));
}

/** A rounded label button over the 3D view ("Perspective", "Lit"…). */
export function pill(options: { icon?: IconName; label: string; title: string; onClick?: () => void }): HTMLButtonElement {
  const button = h('button', { class: 'pill', title: options.title });
  if (options.icon !== undefined) button.append(icon(options.icon, 14));
  button.append(h('span', { text: options.label }));
  if (options.onClick !== undefined) button.addEventListener('click', options.onClick);
  return button;
}

/** Marks one button of a set as active. */
export function setActive(buttons: Iterable<HTMLElement>, active: HTMLElement | null): void {
  for (const button of buttons) button.classList.toggle('active', button === active);
}
