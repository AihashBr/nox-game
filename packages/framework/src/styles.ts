const STYLE_ID = 'nox-framework-styles';

const CSS = `
.nox-ui { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
.nox-ui > * { pointer-events: auto; }
.nox-touch { position: absolute; inset: 0; overflow: hidden; pointer-events: none; z-index: 1;
  user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
.nox-touch-widget { position: absolute; transform: translate(-50%, -50%); pointer-events: auto;
  touch-action: none; box-sizing: border-box; color: rgba(255, 255, 255, 0.9);
  font: 600 14px system-ui, sans-serif; display: flex; align-items: center; justify-content: center; }
.nox-touch-round, .nox-touch-pedal, .nox-touch-arrow, .nox-touch-stick, .nox-touch-wheel-rim {
  background: rgba(255, 255, 255, 0.18); border: 2px solid rgba(255, 255, 255, 0.45); }
.nox-touch-round, .nox-touch-stick, .nox-touch-wheel, .nox-touch-wheel-rim { border-radius: 50%; }
.nox-touch-pedal { border-radius: 14px; }
.nox-touch-arrows { justify-content: space-between; }
.nox-touch-arrow { height: 100%; aspect-ratio: 1; border-radius: 50%; display: flex; align-items: center;
  justify-content: center; font-size: 28px; }
.nox-touch-active.nox-touch-round, .nox-touch-active.nox-touch-pedal, .nox-touch-arrow.nox-touch-active {
  background: rgba(255, 255, 255, 0.4); }
.nox-touch-knob { position: absolute; left: 50%; top: 50%; width: 45%; height: 45%; border-radius: 50%;
  transform: translate(-50%, -50%); background: rgba(255, 255, 255, 0.55); }
.nox-touch-wheel-rim { position: absolute; inset: 0; border-width: 10px; }
.nox-touch-wheel-rim::after { content: ''; position: absolute; left: 50%; top: -10px; width: 10px; height: 24%;
  transform: translateX(-50%); background: rgba(255, 255, 255, 0.85); border-radius: 4px; }
.nox-touch-editing { outline: 2px dashed #ffd166; outline-offset: 4px; cursor: move; }
`;

/** Adds the framework's CSS (UI layer) to the page once. */
export function installStyles(): void {
  if (document.getElementById(STYLE_ID) !== null) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  document.head.append(style);
}
