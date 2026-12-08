/** An editor listed on the hub page. `path` is set only when the editor exists. */
export interface HubEntry {
  name: string;
  description: string;
  /** Icon drawn on the tile (24×24 line drawing). */
  icon: string;
  path?: string;
}

/** Line icons for the tiles (same drawings as `@nox/editor-kit`'s icons). */
const ICONS = {
  scene: 'M3 19l6-9 4 6 3-4 5 7zM16 5a2 2 0 100 4 2 2 0 000-4',
  person: 'M12 3a3 3 0 100 6 3 3 0 000-6M6 21v-6a6 6 0 0112 0v6',
  car: 'M4 16v-4l2-5h12l2 5v4zM4 12h16M7 16v2M17 16v2M7.5 14h.01M16.5 14h.01',
  building: 'M4 21V8l8-5 8 5v13M9 21v-6h6v6M8 11h2M14 11h2',
  sofa: 'M4 11V8a2 2 0 012-2h12a2 2 0 012 2v3M3 11h4v4h10v-4h4v6H3zM5 17v2M19 17v2',
  world: 'M12 3a9 9 0 100 18 9 9 0 000-18M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18',
  play: 'M8 5l11 7-11 7z',
} as const;

/** Every editor, existing or planned, in the order they are shown. */
export function hubEntries(editorPath: string): HubEntry[] {
  return [
    { name: 'Scene editor', icon: ICONS.scene, description: 'Place objects and components, organize them in folders, save scenes.', path: `${editorPath}/scene` },
    { name: 'Character editor', icon: ICONS.person, description: 'T-pose model, animation slots, movement, camera, player and NPC settings.', path: `${editorPath}/character` },
    { name: 'Vehicle editor', icon: ICONS.car, description: 'Wheels, suspension, parts, doors, seats, entry animation, deformation and sound.', path: `${editorPath}/vehicle` },
    { name: 'Building editor', icon: ICONS.building, description: 'Houses and buildings: walls, rooms, doors, windows, PBR materials, furniture, stairs and roofs.', path: `${editorPath}/building` },
    { name: 'Furniture editor', icon: ICONS.sofa, description: 'Catalog items: model placement, collision shapes and interaction areas (sit, read, open) with their anchors.', path: `${editorPath}/furniture` },
    { name: 'World editor', icon: ICONS.world, description: 'Terrain sculpting and texture painting, a model brush for grass and trees, water, volumetric clouds, atmosphere and the day/night cycle.', path: `${editorPath}/world` },
  ];
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function svg(path: string, size: number): string {
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${escapeHtml(path)}"/></svg>`;
}

/** The page served at the editor root: one tile per editor, in the look of the editors. */
export function hubHtml(entries: readonly HubEntry[]): string {
  const cards = entries
    .map((entry) => {
      const body = `<span class="thumb">${svg(entry.icon, 44)}</span><span class="info"><h2>${escapeHtml(entry.name)}</h2><p>${escapeHtml(entry.description)}</p></span>`;
      return entry.path === undefined
        ? `<div class="card soon">${body}<span class="badge">Coming soon</span></div>`
        : `<a class="card" href="${escapeHtml(entry.path)}">${body}<span class="badge ready">Open</span></a>`;
    })
    .join('\n        ');
  const ready = entries.filter((entry) => entry.path !== undefined).length;
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Nox editors</title>
    <style>
      :root { color-scheme: dark; }
      * { box-sizing: border-box; }
      body { margin: 0; min-height: 100vh; display: flex; flex-direction: column; background: #0b0b0b; color: #c0c0c0;
             font: 12px/1.4 'Segoe UI', Roboto, system-ui, sans-serif; }
      .menubar { display: flex; align-items: center; gap: 10px; height: 30px; padding: 0 10px; background: #121212; border-bottom: 1px solid #0b0b0b; }
      .menubar strong { color: #ececec; font-weight: 600; }
      .menubar .muted { margin-left: auto; color: #7d7d7d; }
      .layout { flex: 1; display: flex; gap: 3px; padding: 3px; min-height: 0; }
      nav { width: 220px; background: #1a1a1a; border-radius: 3px; padding: 10px 0; }
      nav h3 { margin: 0 0 6px; padding: 0 14px; font-size: 11px; color: #7d7d7d; font-weight: 600; }
      nav a, nav span { display: flex; align-items: center; gap: 8px; padding: 6px 14px; color: #c0c0c0; text-decoration: none; }
      nav .current { background: #0070e0; color: #fff; }
      nav a:hover { background: #2f2f2f; }
      main { flex: 1; background: #1a1a1a; border-radius: 3px; padding: 24px 28px; overflow: auto; }
      h1 { margin: 0 0 4px; font-size: 20px; font-weight: 600; color: #ececec; }
      .lead { margin: 0 0 22px; color: #7d7d7d; }
      .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 12px; }
      .card { position: relative; display: flex; flex-direction: column; border: 1px solid transparent; border-radius: 4px;
              background: #242424; color: inherit; text-decoration: none; overflow: hidden; }
      a.card:hover { border-color: #0070e0; background: #2f2f2f; }
      .thumb { display: flex; align-items: center; justify-content: center; height: 120px; background: #141414; color: #d0d0d0;
               box-shadow: inset 0 -3px 0 #0070e0; }
      .soon .thumb { box-shadow: inset 0 -3px 0 #3a3a3a; color: #5a5a5a; }
      .info { padding: 10px 12px 34px; }
      .card h2 { margin: 0 0 4px; font-size: 13px; font-weight: 600; color: #ececec; }
      .card p { margin: 0; color: #8d8d8d; }
      .soon h2, .soon p { color: #6a6a6a; }
      .badge { position: absolute; left: 12px; bottom: 10px; padding: 1px 8px; border-radius: 3px; font-size: 11px; background: #3a3a3a; color: #a0a0a0; }
      .badge.ready { background: #0070e0; color: #fff; }
      footer { display: flex; align-items: center; gap: 12px; height: 26px; padding: 0 10px; background: #121212; color: #7d7d7d; }
      footer a { color: #2fa84f; text-decoration: none; display: flex; align-items: center; gap: 6px; }
      footer a:hover { color: #3cc45e; }
    </style>
  </head>
  <body>
    <header class="menubar">
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M12 2l8.7 5v10L12 22l-8.7-5V7z" fill="#e6e6e6"/><path d="M8.5 16V8h1.4l4.2 5.4V8h1.4v8h-1.4l-4.2-5.4V16z" fill="#151515"/></svg>
      <strong>Nox editors</strong>
      <span class="muted">${ready} of ${entries.length} editors ready</span>
    </header>
    <div class="layout">
      <nav>
        <h3>THIS GAME</h3>
        <span class="current">${svg(ICONS.scene, 14)} Editors</span>
        <a href="/" target="nox-game">${svg(ICONS.play, 14)} Play the game</a>
      </nav>
      <main>
        <h1>Editors</h1>
        <p class="lead">Visual tools for this game. They save straight to the project files.</p>
        <div class="grid">
        ${cards}
        </div>
      </main>
    </div>
    <footer><a href="/" target="nox-game">${svg(ICONS.play, 12)} Play</a><span>Editors run inside the game's dev server.</span></footer>
  </body>
</html>`;
}
