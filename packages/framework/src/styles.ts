const STYLE_ID = 'nox-framework-styles';

const CSS = `
.nox-ui { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
.nox-ui > * { pointer-events: auto; }
`;

/** Adds the framework's CSS (UI layer) to the page once. */
export function installStyles(): void {
  if (document.getElementById(STYLE_ID) !== null) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  document.head.append(style);
}
