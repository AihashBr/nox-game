/** Small line icons for the editors (24×24 viewBox, drawn with `currentColor`). Original drawings. */
const PATHS = {
  save: 'M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6',
  folder: 'M3 6h6l2 2h10v11H3z',
  plus: 'M12 5v14M5 12h14',
  play: 'M8 5l11 7-11 7z',
  pause: 'M8 5v14M16 5v14',
  weapon: 'M3 14h10l2-3h6v3h-4l-1 2h-3l-1 4H9l1-4H3z',
  undo: 'M9 7L4 12l5 5M4 12h11a5 5 0 010 10h-3',
  redo: 'M15 7l5 5-5 5M20 12H9a5 5 0 000 10h3',
  select: 'M6 3l12 9-5.5 1.2L16 20l-2.5 1-3.4-6.6L6 18z',
  move: 'M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3',
  rotate: 'M20 12a8 8 0 11-2.3-5.7M20 4v5h-5',
  scale: 'M4 20h9v-9H4zM13 11l7-7M15 4h5v5',
  grid: 'M4 4h16v16H4zM4 10h16M4 15h16M10 4v16M15 4v16',
  camera: 'M3 7h4l2-3h6l2 3h4v12H3zM12 10a3.5 3.5 0 100 7 3.5 3.5 0 000-7',
  focus: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5M12 9a3 3 0 100 6 3 3 0 000-6',
  search: 'M10 4a6 6 0 100 12 6 6 0 000-12M15 15l5 5',
  cube: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9',
  scene: 'M3 19l6-9 4 6 3-4 5 7zM16 5a2 2 0 100 4 2 2 0 000-4',
  car: 'M4 16v-4l2-5h12l2 5v4zM4 12h16M7 16v2M17 16v2M7.5 14h.01M16.5 14h.01',
  person: 'M12 3a3 3 0 100 6 3 3 0 000-6M6 21v-6a6 6 0 0112 0v6',
  component: 'M9 3h6v6H9zM3 15h6v6H3zM15 15h6v6h-6zM12 9v3M6 15v-3h12v3',
  close: 'M6 6l12 12M18 6L6 18',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  copy: 'M8 8h12v12H8zM4 16V4h12',
  home: 'M3 11l9-7 9 7M5 10v10h5v-6h4v6h5V10',
  log: 'M5 4h14v16H5zM8 8h8M8 12h8M8 16h5',
  drawer: 'M3 14h18v6H3zM6 17h4M3 14l3-9h12l3 9',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 100 6 3 3 0 000-6',
  building: 'M4 21V8l8-5 8 5v13M9 21v-6h6v6M8 11h2M14 11h2',
  wheel: 'M12 3a9 9 0 100 18 9 9 0 000-18M12 9a3 3 0 100 6 3 3 0 000-6M12 3v6M12 15v6M3 12h6M15 12h6',
  door: 'M6 3h12v18H6zM14 12h.01',
  seat: 'M7 4v9h10M7 13v7M17 13v7M10 13V8',
  point: 'M12 8a4 4 0 100 8 4 4 0 000-8',
  animation: 'M4 6h16v12H4zM9 9l6 3-6 3z',
  wall: 'M3 6h18v12H3zM3 10h18M3 14h18M9 6v4M15 6v4M6 10v4M12 10v4M18 10v4M9 14v4M15 14v4',
  room: 'M4 4h16v16H4zM4 12h7v8M14 4v5',
  window: 'M5 4h14v16H5zM12 4v16M5 12h14',
  paint: 'M4 4h12v5H4zM16 6h3v6h-8v3M10 15h2v6h-2z',
  sofa: 'M4 11V8a2 2 0 012-2h12a2 2 0 012 2v3M3 11h4v4h10v-4h4v6H3zM5 17v2M19 17v2',
  stairs: 'M3 20h5v-4h4v-4h4V8h5V4',
  roof: 'M2 12l10-8 10 8M5 10v10h14V10',
  erase: 'M8 20h12M5 15l9-9 5 5-8 8H8z',
  sun: 'M12 8a4 4 0 100 8 4 4 0 000-8M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2',
  walk: 'M13 4a2 2 0 100 4 2 2 0 000-4M9 21l2-6 2 2v4M7 12l3-3 4 1 2 3M11 15l-1-5',
  layers: 'M12 3l9 5-9 5-9-5zM3 13l9 5 9-5',
  image: 'M4 5h16v14H4zM4 16l5-5 4 4 2-2 5 5M15 9h.01',
} as const;

export type IconName = keyof typeof PATHS;

const SVG = 'http://www.w3.org/2000/svg';

/** An icon as an inline SVG element (inherits the text color). */
export function icon(name: IconName, size = 16): SVGSVGElement {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.7');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('icon-svg');
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('d', PATHS[name]);
  svg.append(path);
  return svg;
}
