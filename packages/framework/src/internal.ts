// Lower-level building blocks for tools (scene editor, tests). Games should not need these.
export { applyProperties } from './properties';
export { parseScene } from './registry';
export { installStyles } from './styles';
export { World, type Blueprint, type WorldHost } from './world';
export { loadVehicleModel, type VehicleModel, type WheelVisual } from './vehicle-model';
export {
  distanceToSegment,
  furnitureOf,
  insidePolygon,
  levelBounds,
  levelRise,
  stairsFootprint,
  wallAngle,
  wallDirection,
  wallLength,
  wallRightNormal,
} from './building-model';
export { parseBuilding, parseFurniture } from './registry';
