/**
 * Keyboard input. Keys are identified by `KeyboardEvent.code`
 * (layout independent): `"KeyW"`, `"ArrowUp"`, `"Space"`, `"ShiftLeft"`...
 */
export class Input {
  private readonly down = new Set<string>();
  private readonly pressed = new Set<string>();
  private readonly released = new Set<string>();

  /** Keys whose default browser action (scrolling) is blocked. */
  private static readonly blockedKeys = new Set([
    'ArrowUp',
    'ArrowDown',
    'ArrowLeft',
    'ArrowRight',
    'Space',
  ]);

  constructor(private readonly target: Window) {
    target.addEventListener('keydown', this.onKeyDown);
    target.addEventListener('keyup', this.onKeyUp);
    target.addEventListener('blur', this.onBlur);
  }

  /** `true` while the key is held down. */
  isDown(code: string): boolean {
    return this.down.has(code);
  }

  /** `true` only in the frame the key was pressed. */
  wasPressed(code: string): boolean {
    return this.pressed.has(code);
  }

  /** `true` only in the frame the key was released. */
  wasReleased(code: string): boolean {
    return this.released.has(code);
  }

  /**
   * Returns -1, 0 or 1 from two sets of keys.
   * Example: `input.axis(['KeyA', 'ArrowLeft'], ['KeyD', 'ArrowRight'])`.
   */
  axis(negative: string | readonly string[], positive: string | readonly string[]): number {
    return (this.anyDown(positive) ? 1 : 0) - (this.anyDown(negative) ? 1 : 0);
  }

  /** @internal Called by the framework at the end of every frame. */
  endFrame(): void {
    this.pressed.clear();
    this.released.clear();
  }

  /** @internal */
  dispose(): void {
    this.target.removeEventListener('keydown', this.onKeyDown);
    this.target.removeEventListener('keyup', this.onKeyUp);
    this.target.removeEventListener('blur', this.onBlur);
  }

  private anyDown(codes: string | readonly string[]): boolean {
    return typeof codes === 'string' ? this.isDown(codes) : codes.some((code) => this.isDown(code));
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (Input.blockedKeys.has(event.code)) event.preventDefault();
    if (event.repeat) return;
    this.down.add(event.code);
    this.pressed.add(event.code);
  };

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    this.down.delete(event.code);
    this.released.add(event.code);
  };

  private readonly onBlur = (): void => {
    for (const code of this.down) this.released.add(code);
    this.down.clear();
  };
}
