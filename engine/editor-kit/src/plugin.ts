import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join, resolve } from 'node:path';
import { describeIssues, parseFormat, stringifyJson, type FormatName } from '@nox/formats';
import type { Plugin } from 'vite';
import { handleFiles, sendJson } from './server';

export interface AssetEditorOptions {
  /** Vite plugin name, e.g. `nox-vehicle-editor`. */
  pluginName: string;
  /** The `@nox/formats` format of the files this editor saves. */
  format: AssetFormat;
  /** More file formats kept in the same folder, each with its own JSON API at `/__nox/<api>`. */
  extraFormats?: readonly { format: AssetFormat; api: string }[];
  /** Folder in `src/game/` holding the files and their assets, e.g. `vehicles`. */
  folder: string;
  /** Path of the main JSON API, `/__nox/<api>`. Default: the folder (set it when two editors share a folder). */
  api?: string;
  /** Page of the editor under the editors path, e.g. `vehicle` → `/editor/vehicle`. */
  page: string;
  /** Title of the editor page. */
  title: string;
  /** Absolute path of the editor's client entry file. */
  clientEntry: string;
  /** URL path of the editors page. Default: `/editor`. */
  editorPath?: string;
}

type AssetFormat = Extract<FormatName, 'vehicle' | 'character' | 'building' | 'furniture' | 'world'>;

/** Sent to game pages when an editor saves a file (they reload; the editor itself does not). */
export const ASSET_SAVED_EVENT = 'nox:asset-saved';

const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Vite plugin for an editor that saves `src/game/<folder>/<name>.<format>.json` files: serves the
 * editor page, a JSON API (`/__nox/<folder>`, or `/__nox/<api>`) that lists, reads and saves the files with validation,
 * and a file API (`/__nox/<format>-files`) to import models, sounds and animations into the
 * folder. Development only.
 */
export function assetEditorPlugin(options: AssetEditorOptions): Plugin {
  const { format, folder, pluginName } = options;
  const pagePath = `${options.editorPath ?? '/editor'}/${options.page}`;
  const api = `/__nox/${options.api ?? folder}`;
  const filesApi = `/__nox/${format}-files`;
  const extraApis = (options.extraFormats ?? []).map((item) => ({ format: item.format, api: `/__nox/${item.api}` }));
  let directory = '';
  /** Files this editor just wrote: their change must not reload the editor page. */
  const savedByEditor = new Set<string>();
  const remember = (file: string): void => {
    savedByEditor.add(resolve(file));
  };

  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${options.title}</title>
  </head>
  <body>
    <div id="editor"></div>
    <script type="module" src="/@fs${options.clientEntry.startsWith('/') ? '' : '/'}${options.clientEntry}"></script>
  </body>
</html>`;

  async function handleApi(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? '/', 'http://localhost');
    if (url.pathname === filesApi || url.pathname.startsWith(`${filesApi}/`)) {
      await handleFiles(request, response, filesApi, directory, remember);
      return;
    }

    const extra = extraApis.find((item) => url.pathname === item.api || url.pathname.startsWith(`${item.api}/`));
    await handleJson(request, response, url, extra ?? { format, api });
  }

  async function handleJson(request: IncomingMessage, response: ServerResponse, url: URL, target: { format: AssetFormat; api: string }): Promise<void> {
    const { format, api } = target;
    const suffix = `.${format}.json`;
    const name = decodeURIComponent(url.pathname.slice(api.length + 1));
    if (request.method === 'GET' && name === '') {
      const entries = await readdir(directory).catch(() => [] as string[]);
      sendJson(response, 200, entries.filter((file) => file.endsWith(suffix)).map((file) => file.slice(0, -suffix.length)).sort());
      return;
    }
    if (!NAME.test(name)) {
      sendJson(response, 400, { error: 'Names use lowercase letters, digits and dashes, e.g. "fire-truck".' });
      return;
    }
    const file = join(directory, `${name}${suffix}`);
    const shown = `src/game/${folder}/${name}${suffix}`;

    if (request.method === 'GET') {
      let raw: unknown;
      try {
        raw = JSON.parse(await readFile(file, 'utf8'));
      } catch (error: unknown) {
        const missing = error instanceof Error && 'code' in error && error.code === 'ENOENT';
        sendJson(response, missing ? 404 : 422, { error: missing ? `"${name}" does not exist.` : `${shown} is not valid JSON.` });
        return;
      }
      const result = parseFormat(format, raw);
      if (result.ok) sendJson(response, 200, { value: result.value });
      else sendJson(response, 422, { error: `Invalid ${format} "${name}":\n${describeIssues(result.issues)}` });
      return;
    }

    if (request.method === 'PUT') {
      let raw: unknown;
      try {
        raw = JSON.parse(await readBody(request));
      } catch {
        sendJson(response, 400, { error: 'The request body is not valid JSON.' });
        return;
      }
      const result = parseFormat(format, raw);
      if (!result.ok) {
        sendJson(response, 422, { error: `Invalid ${format}:\n${describeIssues(result.issues)}` });
        return;
      }
      await mkdir(directory, { recursive: true });
      remember(file);
      await writeFile(file, stringifyJson(result.value));
      sendJson(response, 200, { saved: shown });
      return;
    }

    sendJson(response, 405, { error: `Method ${request.method ?? '?'} not allowed.` });
  }

  return {
    name: pluginName,
    apply: 'serve',

    configResolved(config) {
      directory = join(config.root, 'src', 'game', folder);
    },

    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const url = new URL(request.url ?? '/', 'http://localhost');
        const ours = [api, filesApi, ...extraApis.map((item) => item.api)].some((prefix) => url.pathname === prefix || url.pathname.startsWith(`${prefix}/`));
        if (ours) {
          handleApi(request, response).catch((error: unknown) => {
            sendJson(response, 500, { error: error instanceof Error ? error.message : String(error) });
          });
          return;
        }
        if (url.pathname === pagePath || url.pathname === `${pagePath}/`) {
          server
            .transformIndexHtml(url.pathname, html)
            .then((page) => {
              response.setHeader('Content-Type', 'text/html');
              response.end(page);
            })
            .catch(next);
          return;
        }
        next();
      });
    },

    hotUpdate: {
      // Last, so the modules added by other plugins are dropped too: on a new file, Vite's glob
      // plugin adds the registry (it globs every asset in src/game/), which would reload the page.
      order: 'post',
      handler({ file, modules }) {
        const path = resolve(file);
        if (!savedByEditor.has(path)) return undefined;
        // Still invalidated, so game pages that reload get the new state (e.g. a new file in a glob).
        for (const module of modules) this.environment.moduleGraph.invalidateModule(module);
        // Saved by the editor, which already shows this state: skip the usual reload of the editor
        // page and tell game pages instead. Forget the file a little later (one save can be seen
        // as more than one change, e.g. create then update).
        setTimeout(() => savedByEditor.delete(path), 2000);
        this.environment.hot.send({ type: 'custom', event: ASSET_SAVED_EVENT, data: { file: path } });
        return [];
      },
    },
  };
}
