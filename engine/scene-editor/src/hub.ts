/** An editor listed on the hub page. `path` is set only when the editor exists. */
export interface HubEntry {
  name: string;
  description: string;
  path?: string;
}

/** Every editor, existing or planned, in the order they are shown. */
export function hubEntries(editorPath: string): HubEntry[] {
  return [
    { name: 'Scene editor', description: 'Place objects and components, organize them in folders, save scenes.', path: `${editorPath}/scene` },
    { name: 'Character editor', description: 'T-pose model, animation slots, movement, camera, player and NPC settings.', path: `${editorPath}/character` },
    { name: 'Vehicle editor', description: 'Wheels, suspension, parts, doors, seats, entry animation, deformation and sound.', path: `${editorPath}/vehicle` },
    { name: 'Building editor', description: 'Walls, doors, windows, textures and normal maps.' },
    { name: 'World editor', description: 'Terrain and the layout of the whole world.' },
  ];
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** The page served at the editor root: one card per editor. */
export function hubHtml(entries: readonly HubEntry[]): string {
  const cards = entries
    .map((entry) => {
      const body = `<h2>${escapeHtml(entry.name)}</h2><p>${escapeHtml(entry.description)}</p>`;
      return entry.path === undefined
        ? `<div class="card soon">${body}<span class="badge">Coming soon</span></div>`
        : `<a class="card" href="${escapeHtml(entry.path)}">${body}<span class="badge ready">Open</span></a>`;
    })
    .join('\n      ');
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Nox editors</title>
    <style>
      :root { color-scheme: dark; }
      body { margin: 0; font: 14px system-ui, sans-serif; background: #1b1d22; color: #e6e6e6; }
      main { max-width: 860px; margin: 0 auto; padding: 48px 24px; }
      h1 { margin: 0 0 4px; font-size: 24px; }
      .lead { margin: 0 0 32px; color: #9aa0aa; }
      .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 16px; }
      .card { display: flex; flex-direction: column; gap: 8px; padding: 16px; border: 1px solid #343842;
              border-radius: 8px; background: #23262d; color: inherit; text-decoration: none; }
      a.card:hover { border-color: #5b8def; background: #282c35; }
      .card h2 { margin: 0; font-size: 16px; }
      .card p { flex: 1; margin: 0; color: #9aa0aa; }
      .soon { opacity: 0.55; }
      .badge { align-self: flex-start; padding: 2px 8px; border-radius: 999px; font-size: 11px; background: #343842; }
      .badge.ready { background: #5b8def; color: #fff; }
    </style>
  </head>
  <body>
    <main>
      <h1>Nox editors</h1>
      <p class="lead">Visual tools for this game. They save straight to the project files.</p>
      <div class="grid">
      ${cards}
      </div>
    </main>
  </body>
</html>`;
}
