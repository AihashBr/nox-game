import { z } from 'zod';
import { assetHeader, assetPath, color, vec2 } from './common';

/** Most terrain texture layers: three RGB splat maps of three layers each. */
export const MAX_TERRAIN_LAYERS = 9;

/** Terrain resolutions: vertices per side (a power of two plus one). */
export const terrainResolutions = [65, 129, 257, 513, 1025] as const;

const id = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'use lowercase letters, digits and dashes');

/**
 * A texture painted on the terrain (grass, rock, sand…). Texture paths are relative to the world
 * file. The textures tile every `size` meters.
 */
export const terrainLayer = z.strictObject({
  id,
  name: z.string().min(1),
  color: color.default('#ffffff').meta({ description: 'Tint; multiplies the color map (or is the color without one).' }),
  map: assetPath.optional().meta({ description: 'Color (albedo) texture.' }),
  normalMap: assetPath.optional().meta({ description: 'Tangent-space normal map (OpenGL style; set normalScale to -1 for DirectX maps).' }),
  normalScale: z.number().default(1),
  roughnessMap: assetPath.optional().meta({ description: 'Roughness (grayscale or the green channel).' }),
  aoMap: assetPath.optional().meta({ description: 'Ambient occlusion (grayscale or the red channel).' }),
  ormMap: assetPath.optional().meta({ description: 'Packed map: AO in red, roughness in green (used when the maps above are not set).' }),
  roughness: z.number().min(0).max(1).default(0.9).meta({ description: 'Used without a roughness map; multiplies it otherwise.' }),
  size: z.number().gt(0).default(4).meta({ description: 'The textures repeat every this many meters.' }),
  auto: z
    .strictObject({
      slope: vec2.default([0, 90]).meta({ description: 'Slope range in degrees.' }),
      height: vec2.default([-10000, 10000]).meta({ description: 'Height range in meters.' }),
    })
    .optional()
    .meta({ description: 'Rule for the editor\'s "Auto paint": this layer covers the terrain inside both ranges.' }),
});
export type TerrainLayer = z.infer<typeof terrainLayer>;

export const terrain = z.strictObject({
  size: z.number().gt(0).default(256).meta({ description: 'Width and depth of the square terrain, meters, centered on the object.' }),
  resolution: z
    .literal(terrainResolutions)
    .default(257)
    .meta({ description: 'Height samples per side.' }),
  heightmap: assetPath.optional().meta({
    description: 'Heights: 16-bit little-endian unsigned grid (.r16), rows from -Z to +Z, resolution × resolution. Missing = flat.',
  }),
  heightRange: vec2.default([0, 0]).meta({ description: 'Heights of the values 0 and 65535 of the heightmap, meters.' }),
  layers: z.array(terrainLayer).max(MAX_TERRAIN_LAYERS).default([]),
  splatmaps: z.array(assetPath).max(3).default([]).meta({
    description: 'RGB PNG images with the weight of each layer: layers 1–3 in the first image, 4–6 in the second, 7–9 in the third. Missing = the first layer everywhere.',
  }),
  textureSize: z.literal([256, 512, 1024, 2048]).default(1024).meta({
    description: 'Layer textures are resized to this size (texture arrays).',
  }),
  castShadows: z.boolean().default(true),
});
export type Terrain = z.infer<typeof terrain>;

/** A kind of model painted with the model brush (grass, trees, rocks…). */
export const foliageType = z.strictObject({
  id,
  name: z.string().min(1),
  model: assetPath.meta({ description: 'glTF/GLB model, relative to the world file.' }),
  count: z.int().min(0).default(0).meta({ description: 'Instances of this type in the scatter file (written by the editor).' }),
  scale: vec2.default([0.8, 1.2]).meta({ description: 'Random scale range.' }),
  randomRotation: z.boolean().default(true),
  alignToSlope: z.number().min(0).max(1).default(0).meta({ description: '0 = upright, 1 = follows the ground.' }),
  sink: z.number().default(0).meta({ description: 'Lowers each instance into the ground, meters (times its scale).' }),
  density: z.number().gt(0).default(0.2).meta({ description: 'Brush: instances per square meter.' }),
  spacing: z.number().min(0).default(1).meta({ description: 'Brush: least distance between instances of this type, meters.' }),
  maxSlope: z.number().min(0).max(90).default(35).meta({ description: 'Brush: no instances on steeper ground, degrees.' }),
  layers: z.array(z.string()).default([]).meta({ description: 'Brush: only where one of these layers is the strongest (empty = anywhere).' }),
  castShadows: z.boolean().default(true),
  cullDistance: z.number().gt(0).default(200).meta({ description: 'Hidden beyond this distance from the camera, meters.' }),
  wind: z.number().min(0).max(1).default(0).meta({ description: 'How much it sways in the wind (grass ~0.6, trees ~0.15).' }),
  collision: z.enum(['none', 'trunk']).default('none').meta({ description: 'trunk: a cylinder collider (trees, posts, rocks).' }),
  trunkRadius: z.number().gt(0).default(0.3).meta({ description: 'Radius of the trunk collider at scale 1, meters.' }),
});
export type FoliageType = z.infer<typeof foliageType>;

/** How costly the sky and the water are to draw: `low` for phones and old computers, `ultra` for strong GPUs. */
export const renderQualities = ['low', 'medium', 'high', 'ultra'] as const;
export type RenderQuality = (typeof renderQualities)[number];

/** `realistic` follows the physics of light; `stylized` gives flat color bands and clean edges (cartoon look). */
export const renderStyles = ['realistic', 'stylized'] as const;
export type RenderStyle = (typeof renderStyles)[number];

export const water = z.strictObject({
  enabled: z.boolean().default(false),
  level: z.number().default(0).meta({ description: 'Height of the water surface, meters.' }),
  style: z.enum(renderStyles).default('realistic'),
  quality: z.enum(renderQualities).default('medium').meta({
    description: 'low: flat surface, sky colors. medium: moving waves, reflected sky and clouds, caustics. high: also mirror reflections of the world and refraction (draws the scene twice more). ultra: all at full resolution.',
  }),
  color: color.default('#2a6f86').meta({ description: 'Color of shallow water.' }),
  deepColor: color.default('#0d2f40').meta({ description: 'Color of deep water.' }),
  opacity: z.number().min(0).max(1).default(0.35).meta({ description: 'How much shallow water hides what is under it (deep water always does).' }),
  clarity: z.number().gt(0).default(3).meta({ description: 'Meters you can see into the water before it takes the deep color.' }),
  waves: z.number().min(0).default(1).meta({ description: 'Size of the small ripples.' }),
  waveHeight: z.number().min(0).default(0.15).meta({ description: 'Height of the big waves, meters (lake ~0.1, sea ~0.8, storm ~2.5).' }),
  waveLength: z.number().gt(0).default(8).meta({ description: 'Distance between big waves, meters.' }),
  choppiness: z.number().min(0).max(1).default(0.5).meta({ description: '0 = round swells, 1 = sharp crests.' }),
  windDirection: z.number().default(30).meta({ description: 'Direction the waves travel, degrees, 0 = towards -Z.' }),
  speed: z.number().min(0).default(1).meta({ description: 'Multiplies the speed of waves and ripples.' }),
  reflections: z.number().min(0).max(1).default(1).meta({ description: 'Strength of the reflections of the sky (and the world, from quality high).' }),
  refraction: z.number().min(0).max(1).default(0.5).meta({ description: 'How much the waves bend the view of what is under the water.' }),
  specular: z.number().min(0).default(1).meta({ description: 'Brightness of the sun glints.' }),
  foam: z.number().min(0).max(1).default(0.5).meta({ description: 'Foam at the shores and on wave crests.' }),
  foamColor: color.default('#f4f8fa'),
  caustics: z.number().min(0).max(1).default(0.4).meta({ description: 'Dancing light on the ground under shallow water (from quality medium).' }),
  bands: z.int().min(2).max(8).default(4).meta({ description: 'stylized: number of color bands from shallow to deep.' }),
});
export type Water = z.infer<typeof water>;

export const atmosphere = z.strictObject({
  style: z.enum(renderStyles).default('realistic').meta({ description: 'stylized: the sky in smooth color bands, a bigger sun with a clean edge.' }),
  turbidity: z.number().min(1).max(20).default(3).meta({ description: 'Haze: 2 = clear mountain air, 10 = hazy summer day.' }),
  rayleigh: z.number().min(0).max(4).default(1).meta({ description: 'Blue sky scattering.' }),
  mie: z.number().min(0).max(10).default(1).meta({ description: 'Glow around the sun.' }),
  mieDirection: z.number().min(0).max(0.999).default(0.8),
  exposure: z.number().gt(0).default(1),
  saturation: z.number().min(0).max(2).default(1).meta({ description: 'Color strength of the sky (1 = natural).' }),
  bands: z.int().min(0).max(12).default(0).meta({ description: 'stylized: color bands from the horizon up (0 = a smooth gradient).' }),
  sunSize: z.number().min(0).default(1),
  sunIntensity: z.number().min(0).default(1).meta({ description: 'Multiplies the sunlight.' }),
  ambient: z.number().min(0).default(1).meta({ description: 'Multiplies the light from the sky.' }),
  fog: z.number().min(0).default(0.0012).meta({ description: 'Fog density (exponential); the fog takes the color of the sky.' }),
  stars: z.number().min(0).max(2).default(1).meta({ description: 'Brightness of the stars at night.' }),
  moon: z.boolean().default(true).meta({ description: 'Moonlight at night.' }),
});
export type Atmosphere = z.infer<typeof atmosphere>;

export const clouds = z.strictObject({
  enabled: z.boolean().default(true),
  style: z.enum(renderStyles).default('realistic').meta({ description: 'stylized: shading in flat bands with a bright rim (cartoon clouds).' }),
  quality: z.enum(renderQualities).default('medium').meta({
    description: 'Ray-marching steps, light bounces and resolution of the clouds (cost on the GPU).',
  }),
  resolution: z.number().min(0.25).max(1).optional().meta({
    description: 'Draws the clouds at this fraction of the screen resolution (cheaper); the quality decides when not set.',
  }),
  coverage: z.number().min(0).max(1).default(0.45).meta({ description: 'How much of the sky is cloudy.' }),
  density: z.number().min(0).default(0.6).meta({ description: 'How thick (opaque) the clouds are.' }),
  base: z.number().default(1200).meta({ description: 'Height of the bottom of the cloud layer, meters.' }),
  thickness: z.number().gt(0).default(1400).meta({ description: 'Height of the cloud layer, meters (tall = towering cumulus).' }),
  scale: z.number().gt(0).default(1).meta({ description: 'Size of the cloud shapes (2 = twice as big).' }),
  detail: z.number().min(0).max(1).default(0.35).meta({ description: 'Erosion of the edges by small-scale noise (wispy edges).' }),
  anvil: z.number().min(0).max(1).default(0).meta({ description: 'Tops spread out like storm clouds.' }),
  absorption: z.number().min(0).default(1).meta({ description: 'How dark the cloud bellies get (higher = darker, stormier).' }),
  silverLining: z.number().min(0).max(1).default(0.6).meta({ description: 'Bright edges when looking towards the sun.' }),
  ambient: z.number().min(0).default(1).meta({ description: 'Sky light filling the shaded sides.' }),
  shadows: z.number().min(0).max(1).default(0.6).meta({ description: 'How much a cloud passing over the sun darkens the world.' }),
  cirrus: z.number().min(0).max(1).default(0.25).meta({ description: 'Thin, high wispy clouds above the main layer.' }),
  windSpeed: z.number().min(0).default(12).meta({ description: 'Meters per second.' }),
  windDirection: z.number().default(30).meta({ description: 'Degrees, 0 = towards -Z.' }),
  color: color.default('#ffffff'),
  shadowColor: color.default('#8a9bb4').meta({ description: 'stylized: color of the shaded sides.' }),
  bands: z.int().min(2).max(6).default(3).meta({ description: 'stylized: number of light bands.' }),
});
export type Clouds = z.infer<typeof clouds>;

export const worldTime = z.strictObject({
  hour: z.number().min(0).max(24).default(15).meta({ description: 'Time of day at the start, hours (13.5 = 1:30 pm).' }),
  fixed: z.boolean().default(false).meta({ description: 'true: the time stays at `hour` (no day/night cycle).' }),
  dayMinutes: z.number().gt(0).default(24).meta({ description: 'Real minutes for a whole day and night.' }),
  latitude: z.number().min(-80).max(80).default(35).meta({ description: 'Degrees; sets how high the sun climbs.' }),
  month: z.int().min(1).max(12).default(6).meta({ description: 'Sets the length of the day (season).' }),
  north: z.number().default(0).meta({ description: 'Direction of north, degrees from -Z (turns the sun path).' }),
});
export type WorldTime = z.infer<typeof worldTime>;

/**
 * An outdoor world: terrain (heights and painted texture layers), models scattered with the
 * model brush (grass, trees, rocks), water, sky (atmosphere, volumetric clouds) and the time of day.
 */
export const world = z
  .strictObject({
    ...assetHeader('nox.world'),
    terrain: terrain.prefault({}),
    foliage: z.array(foliageType).default([]),
    scatter: assetPath.optional().meta({
      description: 'Instances of every foliage type (written by the editor): float32 little-endian x, z, rotation (radians), scale; `count` records per type in order.',
    }),
    water: water.prefault({}),
    atmosphere: atmosphere.prefault({}),
    clouds: clouds.prefault({}),
    time: worldTime.prefault({}),
  })
  .superRefine((value, context) => {
    const layers = new Set<string>();
    value.terrain.layers.forEach((layer, index) => {
      if (layers.has(layer.id)) context.addIssue({ code: 'custom', path: ['terrain', 'layers', index, 'id'], message: `duplicate layer id "${layer.id}"` });
      layers.add(layer.id);
    });
    const [low, high] = value.terrain.heightRange;
    if (high < low) context.addIssue({ code: 'custom', path: ['terrain', 'heightRange'], message: 'the second height must not be lower than the first' });
    const types = new Set<string>();
    value.foliage.forEach((type, index) => {
      if (types.has(type.id)) context.addIssue({ code: 'custom', path: ['foliage', index, 'id'], message: `duplicate foliage id "${type.id}"` });
      types.add(type.id);
      if (type.scale[1] < type.scale[0]) context.addIssue({ code: 'custom', path: ['foliage', index, 'scale'], message: 'the largest scale must not be smaller than the smallest' });
      type.layers.forEach((layer, at) => {
        if (!layers.has(layer)) context.addIssue({ code: 'custom', path: ['foliage', index, 'layers', at], message: `unknown terrain layer "${layer}"` });
      });
    });
    if (value.foliage.some((type) => type.count > 0) && value.scatter === undefined) {
      context.addIssue({ code: 'custom', path: ['scatter'], message: 'foliage has instances but no scatter file is set' });
    }
  });
export type World = z.infer<typeof world>;

/** Bytes of one instance in a scatter file. */
export const SCATTER_RECORD_BYTES = 16;
