// Public API of the framework. Game code imports from '@nox/framework'.
export { Assets, type Model } from './assets';
export { Behavior, type BehaviorClass } from './behavior';
export { Building, colliderDesc, furnitureColliders, type DoorState } from './building';
export {
  BuildingKit,
  buildingPartOf,
  type BuildingDoor,
  type BuildingModel,
  type BuildingPart,
  type LevelModel,
} from './building-model';
export { Component, type ComponentClass } from './component';
export {
  Controls,
  GamepadBindings,
  KeyboardBindings,
  keyName,
  type ActionDefinition,
  type ActionInfo,
} from './controls';
export { applySensitivity, SENSITIVITY_RANGE } from './controls-math';
export {
  defaultControlSettings,
  sanitizeControlSettings,
  TOUCH_SIZE_RANGE,
  TOUCH_STEERING_MODES,
  type ControlDevice,
  type ControlSettings,
  type TouchPlacement,
  type TouchSteering,
} from './controls-settings';
export { Game, type ComponentSpec, type GameOptions, type SpawnOptions } from './game';
export { GameObject, type GameObjectClass } from './game-object';
export { GAMEPAD_BUTTONS, GAMEPAD_INPUTS, type GamepadInput } from './gamepad';
export { Input } from './input';
export {
  INTERACT_ACTION,
  Interactable,
  Interaction,
  Interactions,
  insideZone,
  ZONE_FLOOR_TOLERANCE,
  zoneOutline,
  type InteractionClass,
  type InteractionEvent,
  type InteractionHandle,
  type InteractionSource,
  type PromptMode,
} from './interactions';
export { Landscape, Sky } from './landscape';
export { loadLandscape, type LandscapeModel } from './landscape-model';
export { Physics, PHYSICS_STEP, type BodyType } from './physics';
export type { Lifecycle } from './lifecycle';
export { ObjectUI, type ObjectUIClass, type UIAnchor } from './object-ui';
export type { Properties, PropertyValue, Vector3Tuple } from './properties';
export { RigidBody } from './rigid-body';
export { CLOUD_QUALITY, formatHour, SkySystem, sunDirection, type SkyData } from './sky';
export { Heightfield } from './terrain';
export { WATER_QUALITY, WaterSurface, type WaterGround } from './water';
export {
  Registry,
  type BuildingFile,
  type ComponentType,
  type FurnitureFile,
  type GameModules,
  type ObjectType,
  type VehicleFile,
  type WorldFile,
} from './registry';
export {
  TouchControls,
  type TouchVisibility,
  type TouchWidgetInfo,
  type TouchWidgetKind,
  type TouchWidgetSpec,
} from './touch-controls';
export { defineVehicleControls, Vehicle, VEHICLE_ACTIONS, VEHICLE_TOUCH_GROUP } from './vehicle';
export { VehicleSimulation, type VehicleInput } from './vehicle-simulation';
