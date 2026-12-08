import { mkdir, readdir, stat, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';

/** File names the editors accept: plain names, no folders. */
export const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
/** Models, textures, animations and sounds. */
export const ALLOWED_EXTENSIONS = /\.(glb|gltf|bin|fbx|png|jpg|jpeg|webp|r16|wav|mp3|ogg)$/i;
/** Largest file an editor imports, in bytes. */
export const MAX_FILE_BYTES = 200 * 1024 * 1024;

export function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.statusCode = status;
  response.setHeader('Content-Type', 'application/json');
  response.end(JSON.stringify(body));
}

async function readBytes(request: IncomingMessage): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    total += buffer.length;
    if (total > MAX_FILE_BYTES) return null;
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

/**
 * Serves the asset files of an editor's folder (e.g. `src/game/vehicles`):
 *
 * - `GET  <api>` lists the files.
 * - `POST <api>/<name>` saves the request body as `<dir>/<name>`. An existing file is only
 *   replaced with `?overwrite=1`; otherwise the answer is 409 so the editor can ask first.
 *   `onWrite` is told the path before the file is written.
 */
export async function handleFiles(
  request: IncomingMessage,
  response: ServerResponse,
  api: string,
  directory: string,
  onWrite: (file: string) => void = () => {},
): Promise<void> {
  const url = new URL(request.url ?? '/', 'http://localhost');

  if (request.method === 'GET' && url.pathname === api) {
    const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
    sendJson(response, 200, entries.filter((entry) => entry.isFile()).map((entry) => entry.name).sort());
    return;
  }

  if (request.method === 'POST' && url.pathname.startsWith(`${api}/`)) {
    const name = decodeURIComponent(url.pathname.slice(api.length + 1));
    if (!FILE_NAME.test(name) || !ALLOWED_EXTENSIONS.test(name)) {
      sendJson(response, 400, { error: `"${name}" is not an allowed file. Use a plain name ending in glb, gltf, bin, fbx, png, jpg, webp, r16, wav, mp3 or ogg.` });
      return;
    }
    const target = join(directory, name);
    const exists = await stat(target).then(() => true, () => false);
    if (exists && url.searchParams.get('overwrite') !== '1') {
      sendJson(response, 409, { error: `"${name}" already exists.` });
      return;
    }
    const bytes = await readBytes(request);
    if (bytes === null) {
      sendJson(response, 413, { error: `The file is larger than ${MAX_FILE_BYTES / 1024 / 1024} MB.` });
      return;
    }
    await mkdir(directory, { recursive: true });
    onWrite(target);
    await writeFile(target, bytes);
    sendJson(response, 200, { saved: name });
    return;
  }

  sendJson(response, 405, { error: `Method ${request.method ?? '?'} not allowed.` });
}
