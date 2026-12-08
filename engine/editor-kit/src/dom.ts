type Listeners = { [E in keyof HTMLElementEventMap]?: (event: HTMLElementEventMap[E]) => void };

export interface ElementProps {
  class?: string;
  text?: string;
  title?: string;
  attrs?: Readonly<Record<string, string>>;
  on?: Listeners;
}

/** Creates an element: `h('button', { class: 'primary', on: { click } }, 'Save')`. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: ElementProps = {},
  ...children: (Node | string | null)[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (props.class !== undefined) element.className = props.class;
  if (props.text !== undefined) element.textContent = props.text;
  if (props.title !== undefined) element.title = props.title;
  for (const [name, value] of Object.entries(props.attrs ?? {})) element.setAttribute(name, value);
  for (const [name, listener] of Object.entries(props.on ?? {})) {
    element.addEventListener(name, listener as EventListener);
  }
  for (const child of children) if (child !== null) element.append(child);
  return element;
}

/** Rounds to 3 decimals to keep scene files readable. */
export function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}
