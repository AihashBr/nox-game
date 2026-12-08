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
.nox-interact { position: absolute; left: 0; top: 0; display: flex; align-items: center; gap: 8px;
  padding: 6px 12px 6px 6px; border-radius: 999px; background: rgba(12, 16, 22, 0.72); color: #fff;
  font: 600 15px system-ui, sans-serif; white-space: nowrap; cursor: pointer; user-select: none;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.35); z-index: 2; }
.nox-interact[hidden] { display: none; }
.nox-notice { position: absolute; left: 50%; bottom: 26%; transform: translateX(-50%); max-width: min(80vw, 520px); padding: 8px 14px;
  border-radius: 8px; background: rgba(12, 14, 18, 0.82); color: #fff; font: 15px/1.35 system-ui, sans-serif; text-align: center;
  pointer-events: none; }
.nox-notice[hidden] { display: none; }
.nox-interact.nox-interact-screen { left: 50%; top: auto; bottom: 18%; transform: translateX(-50%); }
.nox-interact-key { min-width: 26px; height: 26px; padding: 0 6px; box-sizing: border-box; border-radius: 6px;
  display: inline-flex; align-items: center; justify-content: center; background: #fff; color: #111;
  font-size: 13px; font-weight: 700; }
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
