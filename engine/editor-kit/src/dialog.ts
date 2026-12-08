import { h } from './dom';

/**
 * A small dialog (the browser's prompt() and confirm() are not available everywhere).
 * Resolves with the typed text (or '' without an input) on OK, or null on Cancel.
 */
export function ask(message: string, withInput: boolean): Promise<string | null> {
  return new Promise((resolve) => {
    const input = h('input', { attrs: { type: 'text' } });
    const close = (value: string | null): void => {
      overlay.remove();
      resolve(value);
    };
    const ok = h('button', { class: 'primary', text: 'OK', on: { click: () => close(withInput ? input.value.trim() : '') } });
    const cancel = h('button', { text: 'Cancel', on: { click: () => close(null) } });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') ok.click();
      if (event.key === 'Escape') cancel.click();
    });
    const overlay = h('div', { class: 'overlay' }, h('div', { class: 'dialog' }, h('p', { text: message }), withInput ? input : null, h('div', { class: 'buttons' }, ok, cancel)));
    document.body.append(overlay);
    (withInput ? input : ok).focus();
  });
}

/** JSON request that throws the server's `error` message on failure. */
export async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const body: unknown = await response.json();
  if (!response.ok) {
    const message = typeof body === 'object' && body !== null && 'error' in body ? String(body.error) : response.statusText;
    throw new Error(message);
  }
  return body as T;
}

/**
 * Copies a file into an editor's folder through its `<api>/<name>` endpoint. Asks before
 * replacing an existing file. Returns the file name, or null when it was not copied.
 */
export async function uploadFile(api: string, file: File, say: (text: string, bad?: boolean) => void): Promise<string | null> {
  const name = file.name.replace(/\s+/g, '-');
  const send = (overwrite: boolean): Promise<Response> =>
    fetch(`${api}/${encodeURIComponent(name)}${overwrite ? '?overwrite=1' : ''}`, { method: 'POST', body: file });
  let response = await send(false);
  if (response.status === 409) {
    if ((await ask(`"${name}" is already in the folder. Replace it?`, false)) === null) return name;
    response = await send(true);
  }
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => ({}));
    say(typeof body === 'object' && body !== null && 'error' in body ? String(body.error) : response.statusText, true);
    return null;
  }
  say(`Imported ${name}`);
  return name;
}
