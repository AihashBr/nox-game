// Public API of the framework. Game code imports from '@nox/framework'.
export { Assets, type Model } from './assets';
export { Behavior, type BehaviorClass } from './behavior';
export { Component, type ComponentClass } from './component';
export { Game, type ComponentSpec, type GameOptions, type SpawnOptions } from './game';
export { GameObject, type GameObjectClass } from './game-object';
export { Input } from './input';
export { Physics, PHYSICS_STEP, type BodyType } from './physics';
export type { Lifecycle } from './lifecycle';
export { ObjectUI, type ObjectUIClass, type UIAnchor } from './object-ui';
export type { Properties, PropertyValue, Vector3Tuple } from './properties';
export { RigidBody } from './rigid-body';
export { Registry, type ComponentType, type GameModules, type ObjectType } from './registry';
