/**
 * Contract of everything that has a lifecycle (behaviors and components).
 * The framework calls these methods; all of them are optional to override.
 */
export interface Lifecycle {
  /** Called once, before the first `update()`. All scene objects exist at this point. */
  start(): void;
  /** Called every frame. `dt` is the time since the previous frame, in seconds. */
  update(dt: number): void;
  /** Called once, when the object is destroyed or the scene is unloaded. */
  end(): void;
}
