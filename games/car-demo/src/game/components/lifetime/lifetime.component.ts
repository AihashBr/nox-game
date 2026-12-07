import { Component } from '@nox/framework';

/** Destroys the object after a number of seconds. */
export default class Lifetime extends Component {
  override properties = {
    seconds: 5,
  };

  private age = 0;

  override update(dt: number): void {
    this.age += dt;
    if (this.age >= this.properties.seconds) this.object.destroy();
  }
}
