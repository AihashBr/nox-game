import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compactScene, describeIssues, parseFormat, stringifyJson } from '@nox/formats';
import type { Plugin, ViteDevServer } from 'vite';
import { hubEntries, hubHtml } from './hub';

export interface SceneEditorOptions {
  /** URL path of the editors page. The scene editor is at `<path>/scene`. Default: `/editor`. */
  path?: string;
}

/** Event sent to pages when the editor saved a scene (the game reloads, the editor does not). */
export const SCENE_SAVED_EVENT = 'nox:scene-saved';

const API = '/__nox/scenes';
const SCENE_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const clientEntry = fileURLToPath(new URL('./client/main.ts', import.meta.url));

function editorHtml(): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Scene editor</title>
  </head>
  <body>
    <div id="editor"></div>
    <script type="module" src="/@fs${clientEntry.startsWith('/') ? '' : '/'}${clientEntry}"></script>
  </body>
</html>`;
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  return Buffer.concat(chunks).toString('utf8');
}

function send(response: ServerResponse, status: number, body: unknown): void {
  response.statusCode = status;
  response.setHeader('Content-Type', 'application/json');
  response.end(JSON.stringify(body));
}

/**
 * Vite plugin: serves the editors page at `/editor` and the scene editor at `/editor/scene` during `vite dev` and lets it save
 * `src/game/scenes/<name>/index.json`. It does nothing in production builds.
 */
export function noxSceneEditor(options: SceneEditorOptions = {}): Plugin {
  const editorPath = options.path ?? '/editor';
  const scenePath = `${editorPath}/scene`;
  const savedByEditor = new Set<string>();
  let scenesDir = '';

  async function handleApi(server: ViteDevServer, request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? '/', 'http://localhost');
    const name = decodeURIComponent(url.pathname.slice(API.length + 1));

    if (request.method === 'GET' && name === '') {
      const entries = await readdir(scenesDir, { withFileTypes: true }).catch(() => []);
      send(response, 200, entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort());
      return;
    }
    if (!SCENE_NAME.test(name)) {
      send(response, 400, { error: 'Scene names use lowercase letters, digits and dashes, e.g. "level-1".' });
      return;
    }
    const file = join(scenesDir, name, 'index.json');

    if (request.method === 'GET') {
      let raw: unknown;
      try {
        raw = JSON.parse(await readFile(file, 'utf8'));
      } catch (error: unknown) {
        const missing = error instanceof Error && 'code' in error && error.code === 'ENOENT';
        send(response, missing ? 404 : 422, {
          error: missing ? `Scene "${name}" does not exist.` : `src/game/scenes/${name}/index.json is not valid JSON.`,
        });
        return;
      }
      const result = parseFormat('scene', raw);
      if (result.ok) send(response, 200, { scene: result.value });
      else send(response, 422, { error: `Invalid scene "${name}":\n${describeIssues(result.issues)}` });
      return;
    }

    if (request.method === 'PUT') {
      let raw: unknown;
      try {
        raw = JSON.parse(await readBody(request));
      } catch {
        send(response, 400, { error: 'The request body is not valid JSON.' });
        return;
      }
      const result = parseFormat('scene', raw);
      if (!result.ok) {
        send(response, 422, { error: `Invalid scene:\n${describeIssues(result.issues)}` });
        return;
      }
      await mkdir(join(scenesDir, name), { recursive: true });
      savedByEditor.add(resolve(file));
      await writeFile(file, stringifyJson(compactScene(result.value)));
      send(response, 200, { saved: `src/game/scenes/${name}/index.json` });
      return;
    }

    if (request.method === 'DELETE') {
      await rm(join(scenesDir, name), { recursive: true, force: true });
      server.ws.send({ type: 'full-reload' });
      send(response, 200, { deleted: name });
      return;
    }

    send(response, 405, { error: `Method ${request.method ?? '?'} not allowed.` });
  }

  return {
    name: 'nox-scene-editor',
    apply: 'serve',

    configResolved(config) {
      scenesDir = join(config.root, 'src', 'game', 'scenes');
    },

    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const url = new URL(request.url ?? '/', 'http://localhost');
        if (url.pathname.startsWith(API)) {
          handleApi(server, request, response).catch((error: unknown) => {
            send(response, 500, { error: error instanceof Error ? error.message : String(error) });
          });
          return;
        }
        if (url.pathname === editorPath || url.pathname === `${editorPath}/`) {
          response.setHeader('Content-Type', 'text/html');
          response.end(hubHtml(hubEntries(editorPath)));
          return;
        }
        if (url.pathname === scenePath || url.pathname === `${scenePath}/`) {
          server
            .transformIndexHtml(url.pathname, editorHtml())
            .then((html) => {
              response.setHeader('Content-Type', 'text/html');
              response.end(html);
            })
            .catch(next);
          return;
        }
        next();
      });
    },

    handleHotUpdate({ file, server }) {
      const path = resolve(file);
      if (!savedByEditor.delete(path)) return undefined;
      // Saved by the editor: the editor already has this state, so skip the usual reload
      // and tell game pages instead.
      server.ws.send({ type: 'custom', event: SCENE_SAVED_EVENT, data: { file: path } });
      return [];
    },
  };
}
