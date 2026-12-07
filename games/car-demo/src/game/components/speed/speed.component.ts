import { Component } from '@nox/framework';

/** Movement speed settings, in meters per second. */
export default class Speed extends Component {
  override properties = {
    max: 12,
    acceleration: 8,
  };

  /** Current speed. Runtime state, not a property: it is not set from the scene file. */
  current = 0;
}
