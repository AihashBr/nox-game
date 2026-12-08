import type { RenderQuality, Water } from '@nox/formats';
import {
  Color,
  DataTexture,
  DataUtils,
  DepthTexture,
  FloatType,
  HalfFloatType,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  Mesh,
  NoColorSpace,
  NormalBlending,
  PerspectiveCamera,
  Plane,
  PlaneGeometry,
  RedFormat,
  RepeatWrapping,
  RGBAFormat,
  ShaderMaterial,
  UniformsLib,
  UniformsUtils,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderTarget,
  type Camera,
  type IUniform,
  type Object3D,
  type Scene,
  type WebGLRenderer,
} from 'three';
import type { SkySystem } from './sky';

let normals: DataTexture | null = null;

/** A tileable normal map of small ripples (generated once, shared). */
function rippleNormals(size = 256): DataTexture {
  if (normals !== null) return normals;
  const heights = new Float32Array(size * size);
  // A few tileable sine waves in different directions make a soft ripple pattern.
  const waves: [number, number, number, number][] = [];
  let seed = 7;
  const random = (): number => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  for (let index = 0; index < 24; index++) {
    const kx = Math.round((random() - 0.5) * 24);
    const ky = Math.round((random() - 0.5) * 24);
    if (kx === 0 && ky === 0) continue;
    waves.push([kx, ky, random() * Math.PI * 2, 1 / Math.hypot(kx, ky)]);
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let h = 0;
      for (const [kx, ky, phase, amplitude] of waves) h += Math.sin(((kx * x + ky * y) / size) * Math.PI * 2 + phase) * amplitude;
      heights[y * size + x] = h;
    }
  }
  const data = new Uint8Array(size * size * 4);
  const at = (x: number, y: number): number => heights[((y + size) % size) * size + ((x + size) % size)] ?? 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * 0.6;
      const dy = (at(x, y + 1) - at(x, y - 1)) * 0.6;
      const length = Math.hypot(dx, dy, 1);
      const index = (y * size + x) * 4;
      data[index] = Math.round(((-dx / length) * 0.5 + 0.5) * 255);
      data[index + 1] = Math.round(((-dy / length) * 0.5 + 0.5) * 255);
      data[index + 2] = Math.round(((1 / length) * 0.5 + 0.5) * 255);
      // Alpha: the height itself, for foam patterns.
      data[index + 3] = Math.round(Math.min(Math.max(h01(at(x, y)), 0), 1) * 255);
    }
  }
  const texture = new DataTexture(data, size, size, RGBAFormat);
  texture.colorSpace = NoColorSpace;
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  normals = texture;
  return texture;
}

function h01(h: number): number {
  return h * 0.12 + 0.5;
}

/** The ground under the water (a terrain's heightfield fits), in the water's own space. */
export interface WaterGround {
  /** Width and depth of the square area, centered on the water's origin. */
  readonly size: number;
  /** Samples per side. */
  readonly resolution: number;
  heightAt(x: number, z: number): number;
}

interface WaterQuality {
  /** Grid cells per side (moving waves); 1 = a flat plane. */
  readonly segments: number;
  /** Reflects the sky cube (clouds); otherwise only sky colors. */
  readonly skyReflection: boolean;
  /** Mirror reflections of the world and refraction, at this fraction of the screen resolution (0 = none). */
  readonly passes: number;
  readonly caustics: boolean;
}

/** What each water quality costs. */
export const WATER_QUALITY: Readonly<Record<RenderQuality, WaterQuality>> = {
  low: { segments: 1, skyReflection: false, passes: 0, caustics: false },
  medium: { segments: 160, skyReflection: true, passes: 0, caustics: true },
  high: { segments: 256, skyReflection: true, passes: 0.5, caustics: true },
  ultra: { segments: 384, skyReflection: true, passes: 1, caustics: true },
};

const WAVES = 6;
/** Direction offsets (radians), length and weight of each wave, from the main one. */
const WAVE_SHAPES: readonly (readonly [number, number, number])[] = [
  [0, 1, 1],
  [0.55, 0.62, 0.8],
  [-0.48, 0.47, 0.7],
  [1.05, 0.33, 0.45],
  [-1.2, 0.71, 0.5],
  [0.25, 0.22, 0.3],
];

const vertexShader = /* glsl */ `
#include <common>
#include <fog_pars_vertex>
uniform float waterTime;
uniform vec4 waves[ ${WAVES} ];
uniform vec2 waveDirections[ ${WAVES} ];
uniform float waveVertex;
uniform float waveLength;
uniform sampler2D groundMap;
uniform float groundOn;
uniform float groundSize;
uniform float waterLevel;
varying vec3 vWorld;
varying vec2 vRest;
varying float vViewZ;

float groundDepthAt( vec2 xz ) {
  if ( groundOn < 0.5 ) return 1000.0;
  return waterLevel - texture2D( groundMap, xz / groundSize + 0.5 ).r;
}

void main() {
  vec3 transformed = position;
  vRest = position.xz;
  if ( waveVertex > 0.5 ) {
    float damp = smoothstep( 0.0, max( waveLength * 0.12, 0.3 ), groundDepthAt( position.xz ) );
    vec3 offset = vec3( 0.0 );
    for ( int i = 0; i < ${WAVES}; i ++ ) {
      vec4 w = waves[ i ];
      vec2 d = waveDirections[ i ];
      float f = w.y * dot( d, position.xz ) - w.z * waterTime;
      float a = w.x * damp;
      offset += vec3( w.w * a * d.x * cos( f ), a * sin( f ), w.w * a * d.y * cos( f ) );
    }
    transformed += offset;
  }
  vec4 world = modelMatrix * vec4( transformed, 1.0 );
  vWorld = world.xyz;
  vec4 mvPosition = viewMatrix * world;
  vViewZ = mvPosition.z;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const fragmentShader = /* glsl */ `
#include <common>
#include <packing>
#include <fog_pars_fragment>
uniform float waterTime;
uniform vec4 waves[ ${WAVES} ];
uniform vec2 waveDirections[ ${WAVES} ];
uniform float waveLength;
uniform float waveHeight;
uniform float choppiness;
uniform vec2 windDirection;
uniform sampler2D groundMap;
uniform float groundOn;
uniform float groundSize;
uniform float waterLevel;
uniform sampler2D rippleMap;
uniform float rippleSize;
uniform vec3 shallowColor;
uniform vec3 deepColor;
uniform vec3 foamColor;
uniform float opacity;
uniform float clarity;
uniform float reflections;
uniform float refraction;
uniform float specular;
uniform float foam;
uniform float caustics;
uniform float stylized;
uniform float bands;
uniform vec3 sunDirection;
uniform vec3 sunColor;
uniform vec3 ambientColor;
uniform vec3 horizonColor;
uniform vec3 zenithColor;
uniform vec2 screenSize;
#ifdef SKY_CUBE
uniform samplerCube skyCube;
#endif
#ifdef PASSES
uniform sampler2D reflectionMap;
uniform mat4 reflectionMatrix;
uniform sampler2D refractionMap;
uniform sampler2D refractionDepth;
uniform float cameraNear;
uniform float cameraFar;
#endif
varying vec3 vWorld;
varying vec2 vRest;
varying float vViewZ;

float groundDepthAt( vec2 xz ) {
  if ( groundOn < 0.5 ) return 1000.0;
  return waterLevel - texture2D( groundMap, xz / groundSize + 0.5 ).r;
}

float noise2( vec2 p ) {
  vec2 i = floor( p );
  vec2 f = fract( p );
  vec2 u = f * f * ( 3.0 - 2.0 * f );
  float a = fract( sin( dot( i, vec2( 127.1, 311.7 ) ) ) * 43758.5453 );
  float b = fract( sin( dot( i + vec2( 1.0, 0.0 ), vec2( 127.1, 311.7 ) ) ) * 43758.5453 );
  float c = fract( sin( dot( i + vec2( 0.0, 1.0 ), vec2( 127.1, 311.7 ) ) ) * 43758.5453 );
  float d = fract( sin( dot( i + vec2( 1.0, 1.0 ), vec2( 127.1, 311.7 ) ) ) * 43758.5453 );
  return mix( mix( a, b, u.x ), mix( c, d, u.x ), u.y );
}

// Bright, thin, moving lines where light focuses under the waves.
float causticLines( vec2 p, float t ) {
  float a = sin( p.x * 1.7 + t * 1.1 + sin( p.y * 1.3 - t * 0.7 ) * 1.6 );
  float b = sin( p.y * 1.9 - t * 0.9 + sin( p.x * 1.1 + t * 0.6 ) * 1.6 );
  float c = sin( ( p.x + p.y ) * 1.2 + t * 0.8 + sin( p.x * 0.7 - p.y * 0.9 ) * 1.3 );
  return pow( 1.0 - abs( a + b + c ) / 3.0, 7.0 );
}

float causticAt( vec2 p, float t ) {
  return causticLines( p, t ) * 0.6 + causticLines( p * 1.9 + 7.3, t * 1.3 ) * 0.4;
}

vec3 skyAt( vec3 r ) {
  #ifdef SKY_CUBE
  return textureCube( skyCube, r ).rgb;
  #else
  return mix( horizonColor, zenithColor, smoothstep( 0.0, 0.6, r.y ) );
  #endif
}

void main() {
  float groundDepth = groundDepthAt( vRest );
  float damp = smoothstep( 0.0, max( waveLength * 0.12, 0.3 ), groundDepth );

  // Big waves: the analytic normal of the Gerstner waves, per pixel.
  float sx = 0.0;
  float sy = 0.0;
  float sz = 0.0;
  float height = 0.0;
  for ( int i = 0; i < ${WAVES}; i ++ ) {
    vec4 w = waves[ i ];
    vec2 d = waveDirections[ i ];
    float f = w.y * dot( d, vRest ) - w.z * waterTime;
    float a = w.x * damp;
    float wa = w.y * a;
    sx += d.x * wa * cos( f );
    sz += d.y * wa * cos( f );
    sy += w.w * wa * sin( f );
    height += a * sin( f );
  }
  vec3 normal = vec3( - sx, 1.0 - sy, - sz );

  // Small ripples, fading with distance (less shimmer far away).
  float dist = length( cameraPosition - vWorld );
  float scale = 1.0 / max( rippleSize, 0.05 );
  vec2 drift = windDirection * waterTime;
  vec3 ra = texture2D( rippleMap, vRest * 0.045 * scale + drift * 0.011 ).xyz * 2.0 - 1.0;
  vec3 rb = texture2D( rippleMap, vRest * 0.11 * scale - drift.yx * 0.009 ).xyz * 2.0 - 1.0;
  float rippleStrength = min( rippleSize, 1.5 ) * 0.5 / ( 1.0 + dist * 0.012 );
  normal = normalize( normal + vec3( ra.x + rb.x, 0.0, ra.y + rb.y ) * rippleStrength );

  vec3 view = normalize( cameraPosition - vWorld );
  float facing = clamp( dot( normal, view ), 0.0, 1.0 );
  float fresnel = 0.02 + 0.98 * pow( 1.0 - facing, 5.0 );
  vec3 r = reflect( - view, normal );
  r.y = abs( r.y );

  // What the surface reflects.
  vec3 reflected = skyAt( r );
  vec2 screen = gl_FragCoord.xy / screenSize;
  #ifdef PASSES
  vec4 mirror = reflectionMatrix * vec4( vWorld, 1.0 );
  vec2 mirrorUv = mirror.xy / mirror.w + normal.xz * 0.04 * ( 0.3 + refraction );
  reflected = texture2D( reflectionMap, mirrorUv ).rgb;
  #endif
  if ( stylized > 0.5 ) {
    // Clean bands by viewing angle (not by ripple).
    float flatFresnel = 0.02 + 0.98 * pow( 1.0 - clamp( view.y, 0.0, 1.0 ), 5.0 );
    reflected = mix( horizonColor, vec3( 1.0 ), 0.25 );
    fresnel = 0.04 + 0.22 * step( 0.25, flatFresnel ) + 0.2 * step( 0.6, flatFresnel );
  }
  reflected *= reflections;

  // How much water the eye looks through.
  float thickness = groundDepth / max( view.y, 0.08 );
  vec3 behind = vec3( 0.0 );
  bool hasBehind = false;
  #ifdef PASSES
  float sceneDepth = texture2D( refractionDepth, screen ).r;
  float sceneZ = perspectiveDepthToViewZ( sceneDepth, cameraNear, cameraFar );
  thickness = max( vViewZ - sceneZ, 0.0 ) * dist / max( - vViewZ, 1e-3 );
  vec2 bent = screen + normal.xz * 0.06 * refraction * clamp( thickness, 0.0, 1.0 );
  // Only bend towards things that are under the water.
  float bentZ = perspectiveDepthToViewZ( texture2D( refractionDepth, bent ).r, cameraNear, cameraFar );
  if ( bentZ > vViewZ ) bent = screen;
  behind = texture2D( refractionMap, bent ).rgb;
  hasBehind = true;
  #endif
  float absorb = 1.0 - exp( - thickness / max( clarity, 0.01 ) );
  if ( stylized > 0.5 ) absorb = clamp( floor( absorb * bands ) / ( bands - 1.0 ), 0.0, 1.0 );

  vec3 light = ambientColor * 0.55 + sunColor * max( sunDirection.y, 0.0 ) * 0.3;
  vec3 body = mix( shallowColor, deepColor, absorb ) * light;

  // Caustics on the ground under shallow water.
  float under = 0.0;
  if ( caustics > 0.0 && groundDepth < 1000.0 ) {
    vec3 floorPoint = vWorld - view * thickness;
    float c = causticAt( floorPoint.xz * 0.9, waterTime * 1.3 );
    if ( stylized > 0.5 ) c = step( 0.55, c );
    under = c * caustics * ( 1.0 - absorb ) * smoothstep( 0.0, 0.4, groundDepth ) * max( sunDirection.y, 0.0 );
  }

  // Foam: at the shore (lines that come and go) and on steep crests.
  float width = 0.12 + waveHeight * 0.5;
  float shore = 1.0 - smoothstep( 0.0, width, groundDepth );
  float patches = texture2D( rippleMap, vRest * 0.09 + drift * 0.02 ).a * 0.5 + noise2( vRest * 1.3 + drift * 0.3 ) * 0.5;
  // Lines that wash in towards the shore and break up.
  float lines = 0.5 + 0.5 * sin( groundDepth / width * 9.0 - waterTime * 1.8 + patches * 4.0 );
  float shoreFoam = shore * smoothstep( 0.45, 0.8, lines * 0.55 + patches * 0.6 ) + smoothstep( 0.8, 1.0, shore ) * 0.6;
  float crest = smoothstep( 0.45, 0.9, height / max( waveHeight * 0.6, 1e-3 ) ) * choppiness * smoothstep( 0.15, 0.8, waveHeight );
  float crestFoam = crest * smoothstep( 0.4, 0.7, patches );
  float foamAmount = clamp( ( shoreFoam + crestFoam ) * foam * 1.4, 0.0, 1.0 );
  if ( stylized > 0.5 ) foamAmount = step( 0.45, foamAmount );

  // Sun glints: sharp up close, broader (no sparkle) far away.
  float sharpness = mix( 900.0, 120.0, clamp( dist / 250.0, 0.0, 1.0 ) );
  float glint = stylized > 0.5
    ? step( 0.985, dot( r, sunDirection ) ) * 2.0
    : pow( max( dot( r, sunDirection ), 0.0 ), sharpness ) * sharpness / 15.0 + pow( max( dot( r, sunDirection ), 0.0 ), 80.0 ) * 0.6;
  vec3 sun = sunColor * glint * specular * ( 1.0 - foamAmount );

  // Edges fade where the water meets the shore.
  float edge = smoothstep( 0.0, 0.12, hasBehind ? thickness : groundDepth );
  vec3 color;
  float alpha;
  if ( hasBehind ) {
    behind *= mix( vec3( 1.0 ), shallowColor * 1.6, 0.35 );
    behind += sunColor * under * 0.25;
    vec3 water = mix( behind, body, max( absorb, opacity * 0.25 ) );
    color = water * ( 1.0 - fresnel ) + reflected * fresnel + sun;
    alpha = edge;
  } else {
    float bodyAlpha = 1.0 - ( 1.0 - absorb ) * ( 1.0 - opacity );
    // Premultiplied: the body covers part of what is behind, the reflection covers it by fresnel.
    vec3 premultiplied = body * bodyAlpha * ( 1.0 - fresnel ) + reflected * fresnel + sun + sunColor * under * 0.2 * ( 1.0 - bodyAlpha );
    alpha = clamp( bodyAlpha * ( 1.0 - fresnel ) + fresnel, 0.0, 1.0 ) * edge;
    color = premultiplied / max( bodyAlpha * ( 1.0 - fresnel ) + fresnel, 1e-3 );
  }
  color = mix( color, foamColor * ( light * 1.6 + 0.02 ), foamAmount );
  alpha = mix( alpha, smoothstep( 0.0, 0.03, groundDepth ), foamAmount );

  gl_FragColor = vec4( color, alpha );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #ifdef USE_FOG
  #ifdef FOG_EXP2
  float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
  #else
  float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
  #endif
  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
  #endif
  gl_FragColor.rgb *= gl_FragColor.a;
}`;

/** Mirror and refraction targets, with the camera that draws the mirror image. */
interface Passes {
  reflection: WebGLRenderTarget;
  refraction: WebGLRenderTarget;
  readonly mirror: PerspectiveCamera;
}

/**
 * A water surface: moving waves (Gerstner waves on a grid, from quality medium), ripples, colors
 * by depth, foam at the shores and on crests, caustics, sun glints and reflections of the sky,
 * clouds and (from quality high) the world, with refraction. Realistic or stylized (bands of
 * color, clean foam lines). Give it the ground under it ({@link setGround}) for depth, shores and
 * foam, and the sky ({@link setSky}) for reflections and light. Call {@link update} every frame.
 */
export class WaterSurface {
  readonly mesh: Mesh;
  /** Radiance of the sky at the horizon (linear), used when there is no sky ({@link setSky}). */
  readonly skyColor = new Color('#9cc3e6');
  private data: Water;
  private size: number;
  private readonly material: ShaderMaterial;
  private readonly uniforms: Record<string, IUniform>;
  private sky: SkySystem | null = null;
  private groundTexture: DataTexture | null = null;
  private passes: Passes | null = null;
  private rendering = false;
  private time = 0;
  private segments = 0;
  private readonly scratch = { size: new Vector2(), vector: new Vector3(), target: new Vector3(), matrix: new Matrix4(), plane: new Plane(), clip: new Vector4(), q: new Vector4() };

  constructor(water: Water, size: number) {
    this.data = water;
    this.size = size;
    this.uniforms = UniformsUtils.merge([
      UniformsLib.fog,
      {
        waterTime: { value: 0 },
        waves: { value: Array.from({ length: WAVES }, () => new Vector4()) },
        waveDirections: { value: Array.from({ length: WAVES }, () => new Vector2(1, 0)) },
        waveVertex: { value: 0 },
        waveLength: { value: 8 },
        waveHeight: { value: 0.15 },
        choppiness: { value: 0.5 },
        windDirection: { value: new Vector2(0, -1) },
        groundMap: { value: null },
        groundOn: { value: 0 },
        groundSize: { value: size },
        waterLevel: { value: 0 },
        rippleMap: { value: null },
        rippleSize: { value: 1 },
        shallowColor: { value: new Color() },
        deepColor: { value: new Color() },
        foamColor: { value: new Color() },
        opacity: { value: 0.5 },
        clarity: { value: 3 },
        reflections: { value: 1 },
        refraction: { value: 0.5 },
        specular: { value: 1 },
        foam: { value: 0.5 },
        caustics: { value: 0.4 },
        stylized: { value: 0 },
        bands: { value: 4 },
        sunDirection: { value: new Vector3(0.3, 0.8, -0.5).normalize() },
        sunColor: { value: new Color(3, 2.9, 2.7) },
        ambientColor: { value: new Color(0.8, 0.9, 1) },
        horizonColor: { value: new Color() },
        zenithColor: { value: new Color('#5b8fd0') },
        screenSize: { value: new Vector2(1, 1) },
        skyCube: { value: null },
        reflectionMap: { value: null },
        reflectionMatrix: { value: new Matrix4() },
        refractionMap: { value: null },
        refractionDepth: { value: null },
        cameraNear: { value: 0.1 },
        cameraFar: { value: 1000 },
      },
    ]);
    // Shared, not cloned.
    this.uniforms['rippleMap'] = { value: rippleNormals() };
    this.material = new ShaderMaterial({
      vertexShader,
      fragmentShader,
      uniforms: this.uniforms,
      transparent: true,
      premultipliedAlpha: true,
      blending: NormalBlending,
      depthWrite: true,
      fog: true,
    });
    this.mesh = new Mesh(new PlaneGeometry(size, size, 1, 1), this.material);
    this.mesh.name = 'water';
    this.mesh.renderOrder = 1;
    this.mesh.onBeforeRender = (renderer, scene, camera) => this.beforeRender(renderer, scene, camera);
    this.setData(water);
  }

  /** The settings in use. */
  get settings(): Water {
    return this.data;
  }

  /** Applies new settings (level, style, quality, colors, waves…). */
  setData(water: Water): void {
    this.data = water;
    const quality = WATER_QUALITY[water.quality];
    this.mesh.visible = water.enabled;
    this.mesh.position.y = water.level;
    if (quality.segments !== this.segments) {
      this.segments = quality.segments;
      const geometry = new PlaneGeometry(this.size, this.size, quality.segments, quality.segments);
      geometry.rotateX(-Math.PI / 2);
      this.mesh.geometry.dispose();
      this.mesh.geometry = geometry;
    }
    const defines: Record<string, string> = {};
    if (quality.skyReflection) defines['SKY_CUBE'] = '';
    if (quality.passes > 0) defines['PASSES'] = '';
    if (Object.keys(defines).join() !== Object.keys(this.material.defines ?? {}).join()) {
      this.material.defines = defines;
      this.material.needsUpdate = true;
    }
    if (quality.passes === 0) this.disposePasses();

    this.set('waveVertex', quality.segments > 1 ? 1 : 0);
    this.set('waveLength', water.waveLength);
    this.set('waveHeight', water.waveHeight);
    this.set('choppiness', water.choppiness);
    this.set('waterLevel', water.level);
    this.set('rippleSize', water.waves);
    this.colorOf('shallowColor')?.set(water.color);
    this.colorOf('deepColor')?.set(water.deepColor);
    this.colorOf('foamColor')?.set(water.foamColor);
    this.set('opacity', water.opacity);
    this.set('clarity', water.clarity);
    this.set('reflections', water.reflections);
    this.set('refraction', water.refraction);
    this.set('specular', water.specular);
    this.set('foam', water.foam);
    this.set('caustics', quality.caustics ? water.caustics : 0);
    this.set('stylized', water.style === 'stylized' ? 1 : 0);
    this.set('bands', water.bands);

    // Gerstner waves around the wind direction (deep-water speeds).
    const angle = (water.windDirection * Math.PI) / 180;
    const waves = this.uniforms['waves']?.value as Vector4[];
    const directions = this.uniforms['waveDirections']?.value as Vector2[];
    const total = WAVE_SHAPES.reduce((sum, [, length, weight]) => sum + length * weight, 0);
    WAVE_SHAPES.forEach(([turn, length, weight], index) => {
      const wavelength = water.waveLength * length;
      const k = (2 * Math.PI) / wavelength;
      const amplitude = ((water.waveHeight * 0.6 * length * weight) / total) * 1;
      const omega = Math.sqrt(9.81 * k) * water.speed;
      const steepness = amplitude > 0 ? Math.min(water.choppiness / (k * amplitude * WAVES), 1.5) : 0;
      waves[index]?.set(amplitude, k, omega, steepness);
      directions[index]?.set(Math.sin(angle + turn), -Math.cos(angle + turn));
    });
    (this.uniforms['windDirection']?.value as Vector2).set(Math.sin(angle), -Math.cos(angle)).multiplyScalar(water.speed);
  }

  /**
   * The ground under the water, for depth colors, soft shores, foam and caustics. `null`: deep
   * water everywhere.
   */
  setGround(ground: WaterGround | null): void {
    this.groundTexture?.dispose();
    this.groundTexture = null;
    if (ground === null) {
      this.set('groundOn', 0);
      return;
    }
    const resolution = Math.min(ground.resolution, 512);
    const data = new Uint16Array(resolution * resolution);
    const step = ground.size / (resolution - 1);
    for (let row = 0; row < resolution; row++) {
      for (let column = 0; column < resolution; column++) {
        data[row * resolution + column] = DataUtils.toHalfFloat(ground.heightAt(-ground.size / 2 + column * step, -ground.size / 2 + row * step));
      }
    }
    const texture = new DataTexture(data, resolution, resolution, RedFormat, HalfFloatType);
    texture.magFilter = LinearFilter;
    texture.minFilter = LinearFilter;
    texture.needsUpdate = true;
    this.groundTexture = texture;
    this.set('groundMap', texture);
    this.set('groundOn', 1);
    // Texel centers: the grid covers the area edge to edge.
    this.set('groundSize', ground.size * (resolution / (resolution - 1)));
  }

  /** The sky it reflects and is lit by (sun, sky light, the sky cube). */
  setSky(sky: SkySystem | null): void {
    this.sky = sky;
  }

  update(dt: number): void {
    this.time += dt;
    this.set('waterTime', this.time);
    const sky = this.sky;
    if (sky === null) {
      this.colorOf('horizonColor')?.copy(this.skyColor);
      this.colorOf('zenithColor')?.copy(this.skyColor).multiplyScalar(0.7);
      return;
    }
    this.colorOf('horizonColor')?.copy(sky.horizon);
    this.colorOf('zenithColor')?.copy(sky.zenith);
    (this.uniforms['sunDirection']?.value as Vector3).copy(sky.lightDirection);
    this.colorOf('sunColor')?.copy(sky.light.color).multiplyScalar(sky.light.intensity);
    this.colorOf('ambientColor')?.copy(sky.ambient.color).multiplyScalar(sky.ambient.intensity);
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
    this.groundTexture?.dispose();
    this.disposePasses();
  }

  private beforeRender(renderer: WebGLRenderer, scene: Scene, camera: Camera): void {
    if (this.rendering) return;
    const current = renderer.getRenderTarget();
    const size = current === null ? renderer.getDrawingBufferSize(this.scratch.size) : this.scratch.size.set(current.width, current.height);
    (this.uniforms['screenSize']?.value as Vector2).copy(size);
    const quality = WATER_QUALITY[this.data.quality];
    if (quality.skyReflection && this.sky !== null) this.set('skyCube', this.sky.environment(renderer));
    if (quality.passes > 0 && camera instanceof PerspectiveCamera) this.renderPasses(renderer, scene, camera, size, quality.passes);
  }

  /** Draws the mirror image and what is under the water (with depth) for `camera`. */
  private renderPasses(renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera, size: Vector2, scale: number): void {
    const width = Math.max(1, Math.round(size.x * scale));
    const height = Math.max(1, Math.round(size.y * scale));
    let passes = this.passes;
    if (passes === null) {
      const refraction = new WebGLRenderTarget(width, height, { type: HalfFloatType });
      refraction.depthTexture = new DepthTexture(width, height, FloatType);
      passes = { reflection: new WebGLRenderTarget(width, height, { type: HalfFloatType }), refraction, mirror: new PerspectiveCamera() };
      this.passes = passes;
    } else if (passes.reflection.width !== width || passes.reflection.height !== height) {
      passes.reflection.setSize(width, height);
      passes.refraction.setSize(width, height);
    }
    const { scratch } = this;
    const mirror = passes.mirror;
    const level = this.mesh.getWorldPosition(scratch.target).y;

    // The camera mirrored below the water plane.
    camera.updateMatrixWorld();
    const position = scratch.vector.setFromMatrixPosition(camera.matrixWorld);
    mirror.position.set(position.x, 2 * level - position.y, position.z);
    const forward = new Vector3(0, 0, -1).transformDirection(camera.matrixWorld);
    const up = new Vector3(0, 1, 0).transformDirection(camera.matrixWorld);
    forward.y = -forward.y;
    up.y = -up.y;
    mirror.up.copy(up);
    mirror.lookAt(mirror.position.clone().add(forward));
    mirror.far = camera.far;
    mirror.updateMatrixWorld();
    mirror.projectionMatrix.copy(camera.projectionMatrix);
    mirror.projectionMatrix.elements[8] = -(mirror.projectionMatrix.elements[8] ?? 0);
    mirror.projectionMatrix.elements[12] = -(mirror.projectionMatrix.elements[12] ?? 0);
    // Texture matrix: world → mirror image coordinates (0–1).
    const matrix = this.uniforms['reflectionMatrix']?.value as Matrix4;
    matrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
    matrix.multiply(mirror.projectionMatrix).multiply(mirror.matrixWorldInverse);
    // Clip what is below the water (oblique near plane).
    const plane = scratch.plane.setFromNormalAndCoplanarPoint(new Vector3(0, 1, 0), new Vector3(0, level, 0)).applyMatrix4(mirror.matrixWorldInverse);
    const clip = scratch.clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
    const projection = mirror.projectionMatrix.elements;
    const q = scratch.q.set(
      (Math.sign(clip.x) + (projection[8] ?? 0)) / (projection[0] ?? 1),
      (Math.sign(clip.y) + (projection[9] ?? 0)) / (projection[5] ?? 1),
      -1,
      (1 + (projection[10] ?? 0)) / (projection[14] ?? 1),
    );
    clip.multiplyScalar(2 / clip.dot(q));
    projection[2] = clip.x;
    projection[6] = clip.y;
    projection[10] = clip.z + 1;
    projection[14] = clip.w;

    this.rendering = true;
    this.mesh.visible = false;
    const current = renderer.getRenderTarget();
    const xr = renderer.xr.enabled;
    const shadows = renderer.shadowMap.autoUpdate;
    renderer.xr.enabled = false;
    renderer.shadowMap.autoUpdate = false;
    renderer.state.buffers.depth.setMask(true);
    renderer.setRenderTarget(passes.reflection);
    renderer.clear();
    renderer.render(scene, mirror);
    // Under the water: the scene without the sky (its depth tells how deep the water is).
    const skyRoot: Object3D | null = this.sky?.root ?? null;
    const skyVisible = skyRoot?.visible ?? false;
    if (skyRoot !== null) skyRoot.visible = false;
    renderer.setRenderTarget(passes.refraction);
    renderer.clear();
    renderer.render(scene, camera);
    if (skyRoot !== null) skyRoot.visible = skyVisible;
    renderer.setRenderTarget(current);
    renderer.xr.enabled = xr;
    renderer.shadowMap.autoUpdate = shadows;
    this.mesh.visible = true;
    this.rendering = false;

    this.set('reflectionMap', passes.reflection.texture);
    this.set('refractionMap', passes.refraction.texture);
    this.set('refractionDepth', passes.refraction.depthTexture);
    this.set('cameraNear', camera.near);
    this.set('cameraFar', camera.far);
  }

  private disposePasses(): void {
    if (this.passes === null) return;
    this.passes.reflection.dispose();
    this.passes.refraction.depthTexture?.dispose();
    this.passes.refraction.dispose();
    this.passes = null;
  }

  private set(name: string, value: unknown): void {
    const uniform = this.uniforms[name];
    if (uniform !== undefined) uniform.value = value;
  }

  private colorOf(name: string): Color | undefined {
    const value: unknown = this.uniforms[name]?.value;
    return value instanceof Color ? value : undefined;
  }
}
