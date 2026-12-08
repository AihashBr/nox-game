import type { Atmosphere, Clouds, RenderQuality, WorldTime } from '@nox/formats';
import {
  BackSide,
  Color,
  CubeCamera,
  Data3DTexture,
  DirectionalLight,
  FogExp2,
  Group,
  HalfFloatType,
  HemisphereLight,
  LinearFilter,
  LinearMipmapLinearFilter,
  MathUtils,
  Matrix4,
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  RedFormat,
  RepeatWrapping,
  RGFormat,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  Vector2,
  Vector3,
  Vector4,
  WebGLCubeRenderTarget,
  WebGLRenderTarget,
  type Camera,
  type CubeTexture,
  type IUniform,
  type WebGLRenderer,
} from 'three';

/** What the sky needs from a world file. */
export interface SkyData {
  readonly atmosphere: Atmosphere;
  readonly clouds: Clouds;
  readonly time: WorldTime;
}

// --- Sun path -----------------------------------------------------------------------------------

/**
 * Direction towards the sun at `hour` (0–24) for the world's latitude, month and north: +Y up,
 * north towards -Z before turning by `north` degrees. Below the horizon at night.
 */
export function sunDirection(hour: number, time: Pick<WorldTime, 'latitude' | 'month' | 'north'>, target = new Vector3()): Vector3 {
  const latitude = MathUtils.degToRad(time.latitude);
  const day = (time.month - 0.5) * 30.44;
  const declination = MathUtils.degToRad(23.44) * Math.sin((2 * Math.PI * (284 + day)) / 365);
  const angle = MathUtils.degToRad((hour - 12) * 15);
  const east = -Math.cos(declination) * Math.sin(angle);
  const north = Math.cos(latitude) * Math.sin(declination) - Math.sin(latitude) * Math.cos(declination) * Math.cos(angle);
  const up = Math.sin(latitude) * Math.sin(declination) + Math.cos(latitude) * Math.cos(declination) * Math.cos(angle);
  target.set(east, up, -north).normalize();
  return target.applyAxisAngle(new Vector3(0, 1, 0), MathUtils.degToRad(time.north));
}

/** `14.5` → `"14:30"`. */
export function formatHour(hour: number): string {
  const wrapped = ((hour % 24) + 24) % 24;
  const minutes = Math.floor(wrapped * 60 + 1e-6);
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

// --- Atmosphere (single scattering, Preetham-style analytic model) -------------------------------

const TOTAL_RAYLEIGH = [5.804542996261093e-6, 1.3562911419845635e-5, 3.0265902468824876e-5] as const;
const MIE_CONST = [1.8399918514433978e14, 2.7798023919660528e14, 4.0790479543861094e14] as const;
const SUN_ENERGY = 1000;
const CUTOFF = Math.PI / 1.95;
const STEEPNESS = 1.5;

/** Values of the atmosphere that depend only on the sun (the same for every pixel). */
interface AtmosphereState {
  betaR: [number, number, number];
  betaM: [number, number, number];
  sunE: number;
  sunFade: number;
}

function atmosphereState(sun: Vector3, atmosphere: Atmosphere): AtmosphereState {
  const sunFade = 1 - MathUtils.clamp(1 - Math.exp(sun.y), 0, 1);
  const rayleigh = Math.max(atmosphere.rayleigh - (1 - sunFade), 0);
  const mie = 0.434 * (0.2 * atmosphere.turbidity) * 10e-18 * atmosphere.mie * 0.005;
  const zenith = Math.acos(MathUtils.clamp(sun.y, -1, 1));
  return {
    betaR: [TOTAL_RAYLEIGH[0] * rayleigh, TOTAL_RAYLEIGH[1] * rayleigh, TOTAL_RAYLEIGH[2] * rayleigh],
    betaM: [mie * MIE_CONST[0], mie * MIE_CONST[1], mie * MIE_CONST[2]],
    sunE: SUN_ENERGY * Math.max(0, 1 - Math.exp(-((CUTOFF - zenith) / STEEPNESS))),
    sunFade,
  };
}

/** Sky radiance seen along `dir` (CPU copy of the shader, without sun disk, clouds or stars). */
function skyRadiance(dir: Vector3, sun: Vector3, state: AtmosphereState, g: number, out: Color): Color {
  const zenith = Math.acos(Math.max(0, dir.y));
  const inverse = 1 / (Math.cos(zenith) + 0.15 * Math.pow(93.885 - MathUtils.radToDeg(zenith), -1.253));
  const sR = 8.4e3 * inverse;
  const sM = 1.25e3 * inverse;
  const cosTheta = dir.dot(sun);
  const rPhase = (3 / (16 * Math.PI)) * (1 + cosTheta * cosTheta);
  const g2 = g * g;
  const mPhase = ((1 / (4 * Math.PI)) * (1 - g2)) / Math.pow(1 - 2 * g * cosTheta + g2, 1.5);
  const horizonBlend = MathUtils.clamp(Math.pow(1 - sun.y, 5), 0, 1);
  const channel = (i: 0 | 1 | 2): number => {
    const betaR = state.betaR[i];
    const betaM = state.betaM[i];
    const fex = Math.exp(-(betaR * sR + betaM * sM));
    const ratio = (betaR * rPhase + betaM * mPhase) / Math.max(betaR + betaM, 1e-12);
    let lin = Math.pow(state.sunE * ratio * (1 - fex), 1.5);
    lin *= 1 + (Math.pow(state.sunE * ratio * fex, 0.5) - 1) * horizonBlend;
    const value = (lin + 0.1 * fex) * 0.04 + [0, 0.0003, 0.00075][i];
    return Math.pow(value, 1 / (1.2 + 1.2 * state.sunFade));
  };
  return out.setRGB(channel(0), channel(1), channel(2));
}

/** Transmittance of sunlight through the air towards `sun` (the color of direct sunlight). */
function sunTransmittance(sun: Vector3, state: AtmosphereState, out: Color): Color {
  const zenith = Math.acos(MathUtils.clamp(Math.max(sun.y, 0.02), -1, 1));
  const inverse = 1 / (Math.cos(zenith) + 0.15 * Math.pow(93.885 - MathUtils.radToDeg(zenith), -1.253));
  const t = (i: 0 | 1 | 2): number => Math.exp(-(state.betaR[i] * 8.4e3 * inverse + state.betaM[i] * 1.25e3 * inverse));
  return out.setRGB(t(0), t(1), t(2));
}

/** three.js' ACES filmic curve (for fog colors that match the tone-mapped sky). */
function acesFilmic(color: Color, exposure: number): Color {
  const r = color.r * (exposure / 0.6);
  const g = color.g * (exposure / 0.6);
  const b = color.b * (exposure / 0.6);
  const ir = 0.59719 * r + 0.35458 * g + 0.04823 * b;
  const ig = 0.076 * r + 0.90834 * g + 0.01566 * b;
  const ib = 0.0284 * r + 0.13383 * g + 0.83777 * b;
  const fit = (v: number): number => (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.432951) + 0.238081);
  const fr = fit(ir);
  const fg = fit(ig);
  const fb = fit(ib);
  return color.setRGB(
    MathUtils.clamp(1.60475 * fr - 0.53108 * fg - 0.07367 * fb, 0, 1),
    MathUtils.clamp(-0.10208 * fr + 1.10813 * fg - 0.00605 * fb, 0, 1),
    MathUtils.clamp(-0.00327 * fr - 0.07276 * fg + 1.07602 * fb, 0, 1),
  );
}

// --- Cloud noise --------------------------------------------------------------------------------

let noiseTexture: Data3DTexture | null = null;
/** The noise's red channel (cloud shapes), kept for the cloud shadows computed on the CPU. */
let noiseShapes: { data: Uint8Array; size: number } | null = null;

function hash3(x: number, y: number, z: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + z * 2147483647 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

/** Tileable gradient noise in [0, 1] with `period` cells per side. */
function gradientNoise(x: number, y: number, z: number, period: number, seed: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const z0 = Math.floor(z);
  const fx = x - x0;
  const fy = y - y0;
  const fz = z - z0;
  const fade = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);
  const dot = (ix: number, iy: number, iz: number, dx: number, dy: number, dz: number): number => {
    const wrap = (v: number): number => ((v % period) + period) % period;
    const h = hash3(wrap(ix), wrap(iy), wrap(iz), seed);
    const theta = h * Math.PI * 2;
    const phi = Math.acos(hash3(wrap(ix), wrap(iy), wrap(iz), seed + 17) * 2 - 1);
    return Math.sin(phi) * Math.cos(theta) * dx + Math.sin(phi) * Math.sin(theta) * dy + Math.cos(phi) * dz;
  };
  const u = fade(fx);
  const v = fade(fy);
  const w = fade(fz);
  const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
  const x00 = lerp(dot(x0, y0, z0, fx, fy, fz), dot(x0 + 1, y0, z0, fx - 1, fy, fz), u);
  const x10 = lerp(dot(x0, y0 + 1, z0, fx, fy - 1, fz), dot(x0 + 1, y0 + 1, z0, fx - 1, fy - 1, fz), u);
  const x01 = lerp(dot(x0, y0, z0 + 1, fx, fy, fz - 1), dot(x0 + 1, y0, z0 + 1, fx - 1, fy, fz - 1), u);
  const x11 = lerp(dot(x0, y0 + 1, z0 + 1, fx, fy - 1, fz - 1), dot(x0 + 1, y0 + 1, z0 + 1, fx - 1, fy - 1, fz - 1), u);
  return lerp(lerp(x00, x10, v), lerp(x01, x11, v), w) * 0.75 + 0.5;
}

/** Tileable Worley noise (1 = at a feature point), `cells` per side. */
function worley(x: number, y: number, z: number, cells: number, seed: number): number {
  const cx = Math.floor(x);
  const cy = Math.floor(y);
  const cz = Math.floor(z);
  let best = 9;
  for (let k = -1; k <= 1; k++) {
    for (let j = -1; j <= 1; j++) {
      for (let i = -1; i <= 1; i++) {
        const ix = cx + i;
        const iy = cy + j;
        const iz = cz + k;
        const wx = ((ix % cells) + cells) % cells;
        const wy = ((iy % cells) + cells) % cells;
        const wz = ((iz % cells) + cells) % cells;
        const dx = ix + hash3(wx, wy, wz, seed) - x;
        const dy = iy + hash3(wx, wy, wz, seed + 1) - y;
        const dz = iz + hash3(wx, wy, wz, seed + 2) - z;
        const d = dx * dx + dy * dy + dz * dz;
        if (d < best) best = d;
      }
    }
  }
  return 1 - Math.min(Math.sqrt(best), 1);
}

/**
 * The 3D noise the clouds are made of (generated once, shared): red = Perlin-Worley shapes,
 * green = Worley detail. Tiles in every direction.
 */
export function cloudNoise(size = 64): Data3DTexture {
  if (noiseTexture !== null) return noiseTexture;
  const data = new Uint8Array(size * size * size * 2);
  for (let z = 0; z < size; z++) {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const v = y / size;
        const w = z / size;
        let perlin = 0;
        let amplitude = 0.5;
        for (let octave = 0; octave < 4; octave++) {
          const period = 4 << octave;
          perlin += gradientNoise(u * period, v * period, w * period, period, 3 + octave) * amplitude;
          amplitude *= 0.5;
        }
        perlin /= 0.9375;
        const cells = (n: number, seed: number): number => worley(u * n, v * n, w * n, n, seed);
        const shapes = cells(4, 11) * 0.625 + cells(8, 12) * 0.25 + cells(16, 13) * 0.125;
        // Perlin-Worley: Perlin's billows with Worley's round cells.
        const base = MathUtils.clamp((perlin - (shapes - 1)) / (1 - (shapes - 1)) - 0.25, 0, 1) * 1.25;
        const detail = cells(8, 21) * 0.625 + cells(16, 22) * 0.25 + cells(32, 23) * 0.125;
        const at = ((z * size + y) * size + x) * 2;
        data[at] = Math.round(MathUtils.clamp(base, 0, 1) * 255);
        data[at + 1] = Math.round(MathUtils.clamp(detail, 0, 1) * 255);
      }
    }
  }
  const texture = new Data3DTexture(data, size, size, size);
  texture.format = RGFormat;
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.wrapR = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  noiseTexture = texture;
  noiseShapes = { data, size };
  return texture;
}

/** A tiny placeholder for the noise while the real one is generated. */
function placeholderNoise(): Data3DTexture {
  const texture = new Data3DTexture(new Uint8Array([0]), 1, 1, 1);
  texture.format = RedFormat;
  texture.needsUpdate = true;
  return texture;
}

/** Cloud shape noise on the CPU (trilinear, tiling), 0–1. */
function sampleShapes(x: number, y: number, z: number): number {
  const noise = noiseShapes;
  if (noise === null) return 0;
  const { data, size } = noise;
  const fx = x * size - 0.5;
  const fy = y * size - 0.5;
  const fz = z * size - 0.5;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const z0 = Math.floor(fz);
  const at = (i: number, j: number, k: number): number => {
    const wrap = (v: number): number => ((v % size) + size) % size;
    return (data[((wrap(k) * size + wrap(j)) * size + wrap(i)) * 2] ?? 0) / 255;
  };
  const tx = fx - x0;
  const ty = fy - y0;
  const tz = fz - z0;
  const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
  const plane = (k: number): number =>
    lerp(lerp(at(x0, y0, k), at(x0 + 1, y0, k), tx), lerp(at(x0, y0 + 1, k), at(x0 + 1, y0 + 1, k), tx), ty);
  return lerp(plane(z0), plane(z0 + 1), tz);
}

// --- Quality ------------------------------------------------------------------------------------

interface CloudQuality {
  /** Ray-marching samples along the view ray. */
  readonly steps: number;
  /** Samples towards the light at each step. */
  readonly lightSteps: number;
  /** Light bounces (multiple scattering octaves). */
  readonly octaves: number;
  /** Fraction of the screen resolution the clouds are drawn at. */
  readonly resolution: number;
}

/** What each cloud quality costs. Clouds are drawn at a lower resolution and smoothed over frames. */
export const CLOUD_QUALITY: Readonly<Record<RenderQuality, CloudQuality>> = {
  low: { steps: 22, lightSteps: 3, octaves: 1, resolution: 0.35 },
  medium: { steps: 36, lightSteps: 4, octaves: 2, resolution: 0.5 },
  high: { steps: 56, lightSteps: 6, octaves: 3, resolution: 0.7 },
  ultra: { steps: 96, lightSteps: 8, octaves: 4, resolution: 1 },
};

// --- Shaders ------------------------------------------------------------------------------------

/** Cloud density, lighting and ray marching, shared by the sky dome and the cloud pass. */
const cloudChunk = /* glsl */ `
precision highp sampler3D;
uniform sampler3D cloudNoise;
uniform float cloudsOn;
uniform float cloudCoverage;
uniform float cloudDensity;
uniform float cloudBase;
uniform float cloudTop;
uniform float cloudScale;
uniform float cloudDetail;
uniform float cloudAnvil;
uniform float cloudAbsorption;
uniform float cloudSilver;
uniform float cloudAmbientStrength;
uniform float cloudCirrus;
uniform float cloudStylized;
uniform float cloudBands;
uniform vec2 cloudOffset;
uniform vec3 cloudColor;
uniform vec3 cloudShadowColor;
uniform vec3 cloudLight;
uniform vec3 cloudLightDirection;
uniform vec3 cloudAmbient;
uniform vec3 cloudGround;
uniform int cloudSteps;
uniform int cloudLightSteps;
uniform int cloudOctaves;
uniform float time;

const float PI = 3.141592653589793;

float hash13( vec3 p ) {
  p = fract( p * 0.1031 );
  p += dot( p, p.zyx + 31.32 );
  return fract( ( p.x + p.y ) * p.z );
}

// Interleaved gradient noise: a dither that hides banding.
float dither( vec2 pixel, float frame ) {
  pixel += 5.588238 * frame;
  return fract( 52.9829189 * fract( dot( pixel, vec2( 0.06711056, 0.00583715 ) ) ) );
}

float remap( float v, float l0, float h0, float l1, float h1 ) {
  return l1 + ( v - l0 ) * ( h1 - l1 ) / ( h0 - l0 );
}

float cloudAt( vec3 p, bool detailed ) {
  float h = ( p.y - cloudBase ) / ( cloudTop - cloudBase );
  if ( h <= 0.0 || h >= 1.0 ) return 0.0;
  vec3 q = ( p + vec3( cloudOffset.x, 0.0, cloudOffset.y ) ) / ( 6000.0 * cloudScale );
  float shape = texture( cloudNoise, q ).r;
  float weather = texture( cloudNoise, vec3( q.xz * 0.21, 0.37 ) ).r;
  float coverage = clamp( cloudCoverage * ( 0.55 + 0.9 * weather ), 0.0, 1.0 );
  // Anvils: the tops spread out.
  coverage = mix( coverage, sqrt( coverage ), cloudAnvil * smoothstep( 0.55, 0.9, h ) );
  float profile = smoothstep( 0.0, 0.08, h ) * smoothstep( 1.0, mix( 0.4, 0.9, cloudAnvil ), h );
  float d = remap( shape * profile, 1.0 - coverage, 1.0, 0.0, 1.0 );
  if ( d <= 0.0 ) return 0.0;
  if ( detailed && cloudDetail > 0.0 ) {
    float detail = texture( cloudNoise, q * 7.0 + vec3( time * 0.0015, h * 0.3, 0.0 ) ).g;
    // Wispy at the bottom, billowing at the top.
    float erode = mix( detail, 1.0 - detail, smoothstep( 0.1, 0.6, h ) );
    d = remap( d, cloudDetail * erode, 1.0, 0.0, 1.0 );
  }
  // Dense inside, with defined edges.
  d = cloudStylized > 0.5 ? smoothstep( 0.0, 0.1, d ) : d * 2.5;
  return clamp( d, 0.0, 1.0 ) * cloudDensity;
}

float henyeyGreenstein( float c, float g ) {
  float g2 = g * g;
  return ( 1.0 - g2 ) / ( 4.0 * PI * pow( 1.0 + g2 - 2.0 * g * c, 1.5 ) );
}

// Two lobes: bright edges towards the sun (silver lining) and a soft back glow. 1 = no direction.
float cloudPhase( float c, float eccentricity ) {
  float forward = henyeyGreenstein( c, mix( 0.3, 0.85, cloudSilver ) * eccentricity );
  float back = henyeyGreenstein( c, - 0.25 * eccentricity );
  return mix( forward, back, 0.35 ) * 4.0 * PI;
}

float luminance3( vec3 c ) {
  return dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
}

// The main layer: light (rgb) and how much of what is behind still shows (a).
vec4 cumulus( vec3 origin, vec3 dir, float jitter ) {
  float t0;
  float t1;
  if ( origin.y < cloudBase ) {
    if ( dir.y <= 0.002 ) return vec4( 0.0, 0.0, 0.0, 1.0 );
    t0 = ( cloudBase - origin.y ) / dir.y;
    t1 = ( cloudTop - origin.y ) / dir.y;
  } else if ( origin.y > cloudTop ) {
    if ( dir.y >= - 0.002 ) return vec4( 0.0, 0.0, 0.0, 1.0 );
    t0 = ( cloudTop - origin.y ) / dir.y;
    t1 = ( cloudBase - origin.y ) / dir.y;
  } else {
    t0 = 0.0;
    t1 = dir.y > 0.002 ? ( cloudTop - origin.y ) / dir.y : dir.y < - 0.002 ? ( cloudBase - origin.y ) / dir.y : 30000.0;
  }
  if ( t0 > 80000.0 ) return vec4( 0.0, 0.0, 0.0, 1.0 );
  t1 = min( t1, t0 + 25000.0 );
  float stepLength = ( t1 - t0 ) / float( cloudSteps );
  float t = t0 + stepLength * jitter;
  float cosTheta = dot( dir, cloudLightDirection );
  float phases[ 4 ];
  float eccentricity = 1.0;
  for ( int k = 0; k < 4; k ++ ) {
    phases[ k ] = cloudPhase( cosTheta, eccentricity );
    eccentricity *= 0.55;
  }
  float lightStep = ( cloudTop - cloudBase ) * 0.4 / float( cloudLightSteps );
  vec3 light = vec3( 0.0 );
  float transmittance = 1.0;
  float sigma = cloudStylized > 0.5 ? 0.03 : 0.012;
  for ( int i = 0; i < 128; i ++ ) {
    if ( i >= cloudSteps ) break;
    vec3 p = origin + dir * t;
    float density = cloudAt( p, true );
    if ( density > 0.002 ) {
      float shade = 0.0;
      for ( int j = 1; j <= 10; j ++ ) {
        if ( j > cloudLightSteps ) break;
        shade += cloudAt( p + cloudLightDirection * lightStep * ( float( j ) - 0.5 ), false );
      }
      float depth = shade * lightStep * 0.012 * cloudAbsorption;
      float h = clamp( ( p.y - cloudBase ) / ( cloudTop - cloudBase ), 0.0, 1.0 );
      vec3 ambient = mix( cloudGround, cloudAmbient, h ) * cloudAmbientStrength;
      vec3 radiance;
      if ( cloudStylized > 0.5 ) {
        float lit = exp( - depth * 0.3 );
        float band = clamp( floor( lit * cloudBands ) / max( cloudBands - 1.0, 1.0 ), 0.0, 1.0 );
        vec3 bright = cloudColor * ( cloudLight * 0.8 + ambient );
        vec3 dark = cloudShadowColor * ( luminance3( cloudLight ) * 0.45 + luminance3( ambient ) * 1.2 );
        radiance = mix( dark, bright, band );
        radiance += cloudLight * cloudSilver * pow( max( cosTheta, 0.0 ), 6.0 ) * ( 1.0 - band ) * 0.9;
      } else {
        // Multiple scattering (octaves of ever softer, less directional light).
        float direct = 0.0;
        float a = 1.0;
        float b = 0.7;
        for ( int k = 0; k < 4; k ++ ) {
          if ( k >= cloudOctaves ) break;
          direct += b * phases[ k ] * exp( - depth * a );
          a *= 0.25;
          b *= 0.45;
        }
        if ( cloudOctaves == 1 ) direct /= 0.7;
        // Powder: the dark edges of dense clouds seen with the sun behind the viewer.
        float powder = 1.0 - exp( - density * 6.0 );
        powder = mix( powder, 1.0, 0.6 + 0.4 * clamp( cosTheta * 0.5 + 0.5, 0.0, 1.0 ) );
        radiance = ( cloudLight * direct * powder + ambient * ( 0.4 + 0.75 * h ) ) * cloudColor;
      }
      float sampleTransmittance = exp( - density * sigma * stepLength );
      light += transmittance * radiance * ( 1.0 - sampleTransmittance );
      transmittance *= sampleTransmittance;
      if ( transmittance < 0.01 ) break;
    }
    t += stepLength;
  }
  // Far clouds fade into the sky.
  float fade = exp( - t0 * 0.000035 ) * smoothstep( 0.0, 0.06, abs( dir.y ) );
  return vec4( light * fade, mix( 1.0, transmittance, fade ) );
}

// Thin, high clouds (a flat layer of streaks).
vec4 cirrus( vec3 origin, vec3 dir ) {
  if ( cloudCirrus <= 0.0 || dir.y <= 0.01 ) return vec4( 0.0 );
  float height = cloudTop + 4000.0;
  if ( origin.y > height ) return vec4( 0.0 );
  float t = ( height - origin.y ) / dir.y;
  vec2 p = ( origin.xz + dir.xz * t + cloudOffset * 1.6 ) / ( 26000.0 * cloudScale );
  float streaks = texture( cloudNoise, vec3( p.x * 0.5, 0.53, p.y * 2.4 ) ).g;
  float wisps = texture( cloudNoise, vec3( p * 3.3, 0.17 ) ).g;
  float c = smoothstep( 1.0 - cloudCirrus * 0.55, 1.05, streaks * 0.8 + wisps * 0.35 );
  c *= smoothstep( 0.01, 0.18, dir.y ) * exp( - t * 0.000012 );
  if ( cloudStylized > 0.5 ) c = smoothstep( 0.2, 0.3, c );
  float alpha = c * 0.65;
  vec3 color = ( cloudLight * cloudPhase( dot( dir, cloudLightDirection ), 0.8 ) * 0.5 + cloudAmbient * 1.1 ) * cloudColor;
  return vec4( color * alpha, alpha );
}

// Both layers: light (rgb) and what still shows of the sky behind (a).
vec4 allClouds( vec3 origin, vec3 dir, float jitter ) {
  vec4 low = cumulus( origin, dir, jitter );
  vec4 high = cirrus( origin, dir );
  return vec4( low.rgb + low.a * high.rgb, low.a * ( 1.0 - high.a ) );
}
`;

const domeVertexShader = /* glsl */ `
varying vec3 vDirection;
void main() {
  vDirection = position;
  vec4 clip = projectionMatrix * viewMatrix * vec4( cameraPosition + position * 100.0, 1.0 );
  // Always at the far plane: drawn only where nothing else is.
  clip.z = clip.w * 0.99999;
  gl_Position = clip;
}`;

const domeFragmentShader = /* glsl */ `
varying vec3 vDirection;

uniform vec3 sunDirection;
uniform vec3 moonDirection;
uniform vec3 betaR;
uniform vec3 betaM;
uniform float sunE;
uniform float sunFade;
uniform float mieG;
uniform float sunSize;
uniform float nightAmount;
uniform float starBrightness;
uniform float moonAmount;
uniform float skySaturation;
uniform float skyBands;
uniform float frame;
#ifdef CLOUD_TEXTURE
uniform sampler2D cloudTexture;
uniform vec2 cloudViewport;
#endif
${cloudChunk}

vec3 atmosphere( vec3 dir, bool disk ) {
  float zenith = acos( max( 0.0, dir.y ) );
  float inverse = 1.0 / ( cos( zenith ) + 0.15 * pow( 93.885 - degrees( zenith ), - 1.253 ) );
  float sR = 8.4e3 * inverse;
  float sM = 1.25e3 * inverse;
  vec3 fex = exp( - ( betaR * sR + betaM * sM ) );
  float cosTheta = dot( dir, sunDirection );
  float rPhase = 3.0 / ( 16.0 * PI ) * ( 1.0 + cosTheta * cosTheta );
  float g2 = mieG * mieG;
  float mPhase = 1.0 / ( 4.0 * PI ) * ( 1.0 - g2 ) / pow( 1.0 - 2.0 * mieG * cosTheta + g2, 1.5 );
  vec3 ratio = ( betaR * rPhase + betaM * mPhase ) / max( betaR + betaM, vec3( 1e-12 ) );
  vec3 lin = pow( sunE * ratio * ( 1.0 - fex ), vec3( 1.5 ) );
  lin *= mix( vec3( 1.0 ), pow( sunE * ratio * fex, vec3( 0.5 ) ), clamp( pow( 1.0 - sunDirection.y, 5.0 ), 0.0, 1.0 ) );
  vec3 base = vec3( 0.1 ) * fex;
  if ( disk ) {
    float edge = cos( 0.0047 * max( sunSize, 0.0001 ) );
    base += sunE * 19000.0 * fex * smoothstep( edge, edge + 0.00002, cosTheta ) * step( 0.0001, sunSize );
  }
  vec3 color = ( lin + base ) * 0.04 + vec3( 0.0, 0.0003, 0.00075 );
  return pow( color, vec3( 1.0 / ( 1.2 + 1.2 * sunFade ) ) );
}

vec3 nightSky( vec3 dir ) {
  vec3 color = vec3( 0.006, 0.010, 0.024 ) * ( 0.6 + 0.4 * ( 1.0 - max( dir.y, 0.0 ) ) );
  // Stars: one candidate per cell of a grid around the camera.
  vec3 p = dir * 260.0;
  vec3 cell = floor( p );
  float h = hash13( cell );
  if ( h > 0.985 ) {
    vec3 center = cell + vec3( hash13( cell + 1.7 ), hash13( cell + 4.3 ), hash13( cell + 9.1 ) );
    float d = length( p - center );
    float twinkle = 0.75 + 0.25 * sin( time * ( 2.0 + h * 7.0 ) + h * 100.0 );
    float size = 0.08 + 0.1 * hash13( cell + 2.9 );
    vec3 tint = mix( vec3( 1.0, 0.85, 0.7 ), vec3( 0.75, 0.85, 1.0 ), hash13( cell + 5.5 ) );
    color += tint * smoothstep( size, 0.0, d ) * ( h - 0.985 ) / 0.015 * 1.6 * twinkle * starBrightness * smoothstep( 0.0, 0.15, dir.y );
  }
  // The moon.
  float m = dot( dir, moonDirection );
  if ( moonAmount > 0.0 ) {
    float disk = smoothstep( 0.99994, 0.99996, m );
    float craters = 0.75 + 0.25 * hash13( floor( dir * 2400.0 ) );
    color += vec3( 0.9, 0.92, 1.0 ) * disk * craters * 1.4 * moonAmount;
    color += vec3( 0.25, 0.3, 0.45 ) * pow( max( m, 0.0 ), 600.0 ) * 0.25 * moonAmount;
  }
  return color;
}

void main() {
  vec3 dir = normalize( vDirection );
  vec3 up = normalize( vec3( dir.x, max( dir.y, 0.0 ), dir.z ) );
  vec3 skyDir = up;
  if ( skyBands > 0.5 ) {
    // Stylized: the gradient in flat bands from the horizon up.
    float elevation = asin( clamp( up.y, 0.0, 1.0 ) ) / ( 0.5 * PI );
    float banded = ( floor( pow( elevation, 0.6 ) * skyBands ) + 0.5 ) / skyBands;
    float y = sin( pow( banded, 1.0 / 0.6 ) * 0.5 * PI );
    float across = length( up.xz );
    vec2 around = across > 1e-4 ? up.xz / across : vec2( 1.0, 0.0 );
    float r = sqrt( max( 1.0 - y * y, 0.0 ) );
    skyDir = vec3( around.x * r, y, around.y * r );
  }
  vec3 color = atmosphere( skyDir, false );
  // The sun disk (only near the sun).
  if ( dot( up, sunDirection ) > cos( 0.0047 * max( sunSize, 0.0001 ) ) - 0.001 ) color = max( color, atmosphere( up, true ) );
  color += nightSky( up ) * nightAmount;
  color = max( mix( vec3( luminance3( color ) ), color, skySaturation ), 0.0 );
  if ( cloudsOn > 0.5 ) {
    #ifdef CLOUD_TEXTURE
    vec4 c = texture2D( cloudTexture, gl_FragCoord.xy / cloudViewport );
    #else
    vec4 c = allClouds( cameraPosition, dir, dither( gl_FragCoord.xy, frame ) );
    #endif
    color = color * c.a + c.rgb;
  }
  // Below the horizon: a darker version of the horizon.
  color *= mix( 1.0, 0.55, smoothstep( 0.0, - 0.25, dir.y ) );
  gl_FragColor = vec4( color, 1.0 );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const passVertexShader = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4( position.xy, 0.0, 1.0 );
}`;

/** The clouds alone, at a lower resolution, blended with the last frames (reprojected by direction). */
const passFragmentShader = /* glsl */ `
varying vec2 vUv;
uniform vec4 passProjection;
uniform mat4 passCameraMatrix;
uniform vec3 passCameraPosition;
uniform mat4 passPrevious;
uniform sampler2D passHistory;
uniform float passHistoryWeight;
uniform float frame;
${cloudChunk}

void main() {
  // The pixel's ray from the projection's x and y rows (works with oblique near planes too).
  vec2 ndc = vUv * 2.0 - 1.0;
  vec3 view = vec3( ( ndc.x + passProjection.z ) / passProjection.x, ( ndc.y + passProjection.w ) / passProjection.y, - 1.0 );
  vec3 dir = normalize( ( passCameraMatrix * vec4( view, 0.0 ) ).xyz );
  vec4 current = allClouds( passCameraPosition, dir, dither( gl_FragCoord.xy, frame ) );
  if ( passHistoryWeight > 0.0 ) {
    // Clouds are far away: where this direction was on the last frame's screen.
    vec4 clip = passPrevious * vec4( dir, 0.0 );
    if ( clip.w > 0.0 ) {
      vec2 uv = clip.xy / clip.w * 0.5 + 0.5;
      if ( all( greaterThanEqual( uv, vec2( 0.0 ) ) ) && all( lessThanEqual( uv, vec2( 1.0 ) ) ) ) {
        current = mix( current, texture2D( passHistory, uv ), passHistoryWeight );
      }
    }
  }
  gl_FragColor = current;
}`;

// --- Sky ----------------------------------------------------------------------------------------

/** The cloud pass of one camera: two targets read and written in turn. */
interface CloudTargets {
  read: WebGLRenderTarget;
  write: WebGLRenderTarget;
  /** Projection × rotation of the camera at the last pass. */
  readonly previous: Matrix4;
  fresh: boolean;
}

/** Shared settings of the sky dome, the cloud pass and the sky cube. */
type Uniforms = Record<string, IUniform>;

/**
 * Sky dome (atmosphere, sun, moon, stars, volumetric clouds with high cirrus), the sun or moon
 * light with shadows around the camera (dimmed by clouds passing over the sun), a sky light, fog in
 * the colors of the sky and the day/night cycle. Add {@link root} to the scene, use {@link fog} as
 * the scene's fog, render with ACES filmic tone mapping at {@link exposure} and call {@link update}
 * every frame. Water reflects {@link environment}.
 */
export class SkySystem {
  readonly root = new Group();
  readonly dome: Mesh;
  /** The sun by day, the moon by night. Casts shadows. */
  readonly light = new DirectionalLight('#ffffff', 3);
  readonly ambient = new HemisphereLight('#bcd4ff', '#5d5140', 1);
  readonly fog = new FogExp2('#c8d8ea', 0.0012);
  /** Time of day, hours (0–24). */
  hour: number;
  /** When true, {@link hour} does not advance. */
  fixed: boolean;
  /** Multiplies the speed of the day cycle. */
  timeScale = 1;
  /** Shadows cover this many meters around the camera. */
  shadowDistance = 60;
  /** Direction towards the sun. */
  readonly sun = new Vector3();
  /** Direction of the light (the sun, or the moon at night). */
  readonly lightDirection = new Vector3(0, 1, 0);
  /** Radiance of the sky at the horizon in front of the camera (before tone mapping), e.g. for water. */
  readonly horizon = new Color();
  /** Radiance of the sky straight up (before tone mapping). */
  readonly zenith = new Color();
  /** 1 = the sun is clear, lower while a cloud covers it (for the camera's position). */
  sunVisibility = 1;
  private data: SkyData;
  private readonly uniforms: Uniforms;
  private readonly material: ShaderMaterial;
  private readonly cloudOffset = new Vector2();
  private elapsed = 0;
  private frameCount = 0;
  private readonly scratch = { color: new Color(), dir: new Vector3(), moon: new Vector3(), size: new Vector2(), matrix: new Matrix4() };
  private readonly targets = new WeakMap<Camera, CloudTargets>();
  private readonly allTargets: CloudTargets[] = [];
  private readonly pass: { scene: Scene; camera: OrthographicCamera; material: ShaderMaterial; mesh: Mesh };
  private cube: { target: WebGLCubeRenderTarget; camera: CubeCamera; scene: Scene; material: ShaderMaterial; time: number } | null = null;
  private readonly cameraPosition = new Vector3();

  constructor(data: SkyData, options: { lights?: boolean; shadows?: boolean; shadowMapSize?: number } = {}) {
    this.data = data;
    this.hour = data.time.hour;
    this.fixed = data.time.fixed;
    this.root.name = 'sky';
    const clouds: Uniforms = {
      cloudNoise: { value: placeholderNoise() },
      cloudsOn: { value: 1 },
      cloudCoverage: { value: 0.45 },
      cloudDensity: { value: 0.6 },
      cloudBase: { value: 1200 },
      cloudTop: { value: 2600 },
      cloudScale: { value: 1 },
      cloudDetail: { value: 0.35 },
      cloudAnvil: { value: 0 },
      cloudAbsorption: { value: 1 },
      cloudSilver: { value: 0.6 },
      cloudAmbientStrength: { value: 1 },
      cloudCirrus: { value: 0.25 },
      cloudStylized: { value: 0 },
      cloudBands: { value: 3 },
      cloudOffset: { value: this.cloudOffset },
      cloudColor: { value: new Color('#ffffff') },
      cloudShadowColor: { value: new Color('#8a9bb4') },
      cloudLight: { value: new Color('#ffffff') },
      cloudLightDirection: { value: this.lightDirection },
      cloudAmbient: { value: new Color('#8899aa') },
      cloudGround: { value: new Color('#445566') },
      cloudSteps: { value: 36 },
      cloudLightSteps: { value: 4 },
      cloudOctaves: { value: 2 },
      time: { value: 0 },
      frame: { value: 0 },
    };
    this.uniforms = {
      ...clouds,
      sunDirection: { value: new Vector3(0, 1, 0) },
      moonDirection: { value: new Vector3(0, -1, 0) },
      betaR: { value: new Vector3() },
      betaM: { value: new Vector3() },
      sunE: { value: 0 },
      sunFade: { value: 1 },
      mieG: { value: 0.8 },
      sunSize: { value: 1 },
      nightAmount: { value: 0 },
      starBrightness: { value: 1 },
      moonAmount: { value: 1 },
      skySaturation: { value: 1 },
      skyBands: { value: 0 },
      cloudTexture: { value: null },
      cloudViewport: { value: new Vector2(1, 1) },
    };
    this.material = new ShaderMaterial({
      vertexShader: domeVertexShader,
      fragmentShader: domeFragmentShader,
      side: BackSide,
      depthWrite: false,
      uniforms: this.uniforms,
      defines: { CLOUD_TEXTURE: '' },
    });
    this.dome = new Mesh(new SphereGeometry(1, 48, 24), this.material);
    this.dome.name = 'sky dome';
    this.dome.frustumCulled = false;
    // Drawn after the opaque scene so hidden sky pixels are skipped.
    this.dome.renderOrder = 1_000_000;
    this.dome.onBeforeRender = (renderer, _scene, camera) => this.renderClouds(renderer, camera);
    this.root.add(this.dome);

    const passMaterial = new ShaderMaterial({
      vertexShader: passVertexShader,
      fragmentShader: passFragmentShader,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        ...clouds,
        passProjection: { value: new Vector4() },
        passCameraMatrix: { value: new Matrix4() },
        passCameraPosition: { value: new Vector3() },
        passPrevious: { value: new Matrix4() },
        passHistory: { value: null },
        passHistoryWeight: { value: 0 },
      },
    });
    const passMesh = new Mesh(new PlaneGeometry(2, 2), passMaterial);
    passMesh.frustumCulled = false;
    const passScene = new Scene();
    passScene.add(passMesh);
    this.pass = { scene: passScene, camera: new OrthographicCamera(-1, 1, 1, -1, 0, 1), material: passMaterial, mesh: passMesh };

    if (options.lights !== false) {
      this.light.castShadow = options.shadows !== false;
      const size = options.shadowMapSize ?? 2048;
      this.light.shadow.mapSize.set(size, size);
      this.light.shadow.bias = -0.0004;
      this.light.shadow.normalBias = 0.04;
      this.light.shadow.camera.near = 1;
      this.light.shadow.camera.far = 600;
      this.root.add(this.light, this.light.target, this.ambient);
    }
    this.setData(data);
    // The cloud noise takes a moment to build: do it after the first frame.
    setTimeout(() => {
      const noise = this.uniforms['cloudNoise'];
      if (noise !== undefined) noise.value = cloudNoise();
    }, 0);
  }

  /** Renderer exposure to use with ACES filmic tone mapping. */
  get exposure(): number {
    return this.data.atmosphere.exposure * 0.5;
  }

  /** True between dusk and dawn. */
  get isNight(): boolean {
    return this.sun.y < -0.05;
  }

  /** The settings in use. */
  get settings(): SkyData {
    return this.data;
  }

  /** Applies new settings (time of day too, unless `keepHour`). */
  setData(data: SkyData, keepHour = false): void {
    this.data = data;
    if (!keepHour) this.hour = data.time.hour;
    this.fixed = data.time.fixed;
    const { clouds, atmosphere } = data;
    const quality = CLOUD_QUALITY[clouds.quality];
    const stylizedSky = atmosphere.style === 'stylized';
    this.set('cloudsOn', clouds.enabled ? 1 : 0);
    this.set('cloudCoverage', clouds.coverage);
    this.set('cloudDensity', clouds.density);
    this.set('cloudBase', clouds.base);
    this.set('cloudTop', clouds.base + clouds.thickness);
    this.set('cloudScale', clouds.scale);
    this.set('cloudDetail', clouds.detail);
    this.set('cloudAnvil', clouds.anvil);
    this.set('cloudAbsorption', clouds.absorption);
    this.set('cloudSilver', clouds.silverLining);
    this.set('cloudAmbientStrength', clouds.ambient);
    this.set('cloudCirrus', clouds.cirrus);
    this.set('cloudStylized', clouds.style === 'stylized' ? 1 : 0);
    this.set('cloudBands', clouds.bands);
    this.colorOf('cloudColor')?.set(clouds.color);
    this.colorOf('cloudShadowColor')?.set(clouds.shadowColor);
    this.set('cloudSteps', quality.steps);
    this.set('cloudLightSteps', quality.lightSteps);
    this.set('cloudOctaves', quality.octaves);
    this.set('mieG', atmosphere.mieDirection);
    this.set('sunSize', atmosphere.sunSize * (stylizedSky ? 2.2 : 1));
    this.set('starBrightness', atmosphere.stars);
    this.set('skySaturation', atmosphere.saturation * (stylizedSky ? 1.15 : 1));
    this.set('skyBands', stylizedSky ? atmosphere.bands : 0);
    for (const targets of this.allTargets) targets.fresh = true;
  }

  /** Advances the time (unless fixed) and the clouds, and moves the light to follow `camera`. */
  update(dt: number, camera: Camera): void {
    const { time, atmosphere, clouds } = this.data;
    this.elapsed += dt;
    if (!this.fixed) this.hour = (this.hour + (dt * this.timeScale * 24) / (time.dayMinutes * 60) + 24) % 24;
    const wind = MathUtils.degToRad(clouds.windDirection);
    this.cloudOffset.x -= Math.sin(wind) * clouds.windSpeed * dt;
    this.cloudOffset.y += Math.cos(wind) * clouds.windSpeed * dt;
    camera.getWorldPosition(this.cameraPosition);

    const sun = sunDirection(this.hour, time, this.sun);
    const state = atmosphereState(sun, atmosphere);
    const moon = this.scratch.moon.copy(sun).negate();
    moon.applyAxisAngle(new Vector3(1, 0, 0), 0.25).normalize();
    const night = MathUtils.smoothstep(-sun.y, -0.05, 0.12);
    const day = MathUtils.smoothstep(sun.y, -0.04, 0.12);
    const moonUp = atmosphere.moon ? MathUtils.smoothstep(moon.y, -0.02, 0.1) : 0;

    this.vectorOf('sunDirection')?.copy(sun);
    this.vectorOf('moonDirection')?.copy(moon);
    this.vectorOf('betaR')?.set(...state.betaR);
    this.vectorOf('betaM')?.set(...state.betaM);
    this.set('sunE', state.sunE);
    this.set('sunFade', state.sunFade);
    this.set('nightAmount', night);
    this.set('moonAmount', atmosphere.moon ? 1 : 0);
    this.set('time', this.elapsed);

    // Direct light: the sun by day, the moon by night.
    const color = this.scratch.color;
    const useSun = sun.y > -0.02 || !atmosphere.moon;
    this.lightDirection.copy(useSun ? sun : moon);
    let intensity: number;
    if (useSun) {
      sunTransmittance(sun, state, color);
      const max = Math.max(color.r, color.g, color.b, 1e-6);
      color.multiplyScalar(1 / max);
      this.light.color.copy(color);
      intensity = 3.2 * atmosphere.sunIntensity * MathUtils.smoothstep(sun.y, -0.02, 0.18) * (0.35 + 0.65 * max);
    } else {
      this.light.color.set('#9db4ff');
      intensity = 0.75 * moonUp;
    }
    this.colorOf('cloudLight')?.copy(this.light.color).multiplyScalar(useSun ? intensity * 1.2 : intensity * 0.6);
    // Clouds passing over the sun dim it (smoothly).
    const visibility = this.cloudShadow(this.cameraPosition, this.lightDirection);
    this.sunVisibility += (visibility - this.sunVisibility) * Math.min(1, dt * 1.5 + (this.frameCount === 0 ? 1 : 0));
    this.light.intensity = intensity * this.sunVisibility;

    // Sky light and cloud ambient from the zenith color.
    const zenith = skyRadiance(this.scratch.dir.set(0, 1, 0), sun, state, atmosphere.mieDirection, color);
    this.zenith.copy(zenith);
    const ambientDay = this.scratch.color.clone();
    const cloudAmbient = this.colorOf('cloudAmbient');
    cloudAmbient?.copy(zenith).multiplyScalar(0.9).add(new Color(0.012, 0.016, 0.03).multiplyScalar(night));
    if (cloudAmbient !== undefined) this.colorOf('cloudGround')?.copy(cloudAmbient).multiply(new Color(0.5, 0.47, 0.44));
    const peak = Math.max(ambientDay.r, ambientDay.g, ambientDay.b, 1e-6);
    this.ambient.color.copy(ambientDay.multiplyScalar(1 / peak)).lerp(new Color('#3a4a78'), night);
    this.ambient.groundColor.set('#5d5140').lerp(new Color('#222838'), night);
    // Night stays dim but readable: a blue sky light, more with the moon up. Overcast skies are flatter.
    const overcast = clouds.enabled ? clouds.coverage * clouds.coverage * 0.25 : 0;
    this.ambient.intensity = atmosphere.ambient * (0.08 + 1.05 * day + (0.3 + 0.35 * moonUp) * night) * (1 - overcast * 0.5) * (1 + (1 - this.sunVisibility) * 0.25);

    // Fog: the tone-mapped color of the horizon in front of the camera.
    const forward = camera.getWorldDirection(this.scratch.dir);
    forward.y = 0;
    if (forward.lengthSq() < 1e-6) forward.set(0, 0, -1);
    forward.normalize();
    forward.y = 0.04;
    forward.normalize();
    skyRadiance(forward, sun, state, atmosphere.mieDirection, color);
    color.add(new Color(0.006, 0.01, 0.024).multiplyScalar(night));
    this.horizon.copy(color);
    acesFilmic(color, this.exposure);
    this.fog.color.copy(color);
    this.fog.density = atmosphere.fog;

    // Keep the shadow area around the camera.
    const focus = this.scratch.dir.copy(this.cameraPosition);
    const area = this.shadowDistance;
    const shadow = this.light.shadow.camera;
    shadow.left = -area;
    shadow.right = area;
    shadow.top = area;
    shadow.bottom = -area;
    shadow.updateProjectionMatrix();
    const texel = (area * 2) / this.light.shadow.mapSize.x;
    focus.set(Math.round(focus.x / texel) * texel, Math.round(focus.y / texel) * texel, Math.round(focus.z / texel) * texel);
    this.light.target.position.copy(focus);
    this.light.position.copy(focus).addScaledVector(this.lightDirection, 300);
    this.frameCount++;
  }

  /**
   * A small cube map of the sky and its clouds (linear radiance), refreshed a few times per second
   * around the camera. Water reflects it.
   */
  environment(renderer: WebGLRenderer): CubeTexture {
    let cube = this.cube;
    if (cube === null) {
      const target = new WebGLCubeRenderTarget(96, { type: HalfFloatType, generateMipmaps: true, minFilter: LinearMipmapLinearFilter });
      const camera = new CubeCamera(1, 1000, target);
      const material = new ShaderMaterial({
        vertexShader: domeVertexShader,
        fragmentShader: domeFragmentShader,
        side: BackSide,
        depthWrite: false,
        // The same settings, but fewer cloud samples (the cube is small and soft).
        uniforms: { ...this.uniforms, cloudSteps: { value: 18 }, cloudLightSteps: { value: 3 }, cloudOctaves: { value: 2 } },
      });
      const scene = new Scene();
      const mesh = new Mesh(this.dome.geometry, material);
      mesh.frustumCulled = false;
      scene.add(mesh, camera);
      cube = { target, camera, scene, material, time: -Infinity };
      this.cube = cube;
    }
    if (this.elapsed - cube.time > 0.4 || this.elapsed < cube.time) {
      cube.time = this.elapsed;
      cube.camera.position.copy(this.cameraPosition);
      const shadows = renderer.shadowMap.autoUpdate;
      renderer.shadowMap.autoUpdate = false;
      cube.camera.update(renderer, cube.scene);
      renderer.shadowMap.autoUpdate = shadows;
    }
    return cube.target.texture;
  }

  dispose(): void {
    this.dome.geometry.dispose();
    this.material.dispose();
    this.pass.material.dispose();
    this.pass.mesh.geometry.dispose();
    for (const targets of this.allTargets) {
      targets.read.dispose();
      targets.write.dispose();
    }
    this.allTargets.length = 0;
    if (this.cube !== null) {
      this.cube.target.dispose();
      this.cube.material.dispose();
      this.cube = null;
    }
    this.light.dispose();
    this.ambient.dispose();
  }

  /** Draws the clouds for `camera` into a small texture that the dome then shows. */
  private renderClouds(renderer: WebGLRenderer, camera: Camera): void {
    const { clouds } = this.data;
    if (!clouds.enabled) return;
    const current = renderer.getRenderTarget();
    const size = current === null ? renderer.getDrawingBufferSize(this.scratch.size) : this.scratch.size.set(current.width, current.height);
    const scale = clouds.resolution ?? CLOUD_QUALITY[clouds.quality].resolution;
    const width = Math.max(1, Math.round(size.x * scale));
    const height = Math.max(1, Math.round(size.y * scale));
    let targets = this.targets.get(camera);
    if (targets === undefined) {
      const make = (): WebGLRenderTarget => new WebGLRenderTarget(width, height, { type: HalfFloatType, depthBuffer: false, magFilter: LinearFilter, minFilter: LinearFilter });
      targets = { read: make(), write: make(), previous: new Matrix4(), fresh: true };
      this.targets.set(camera, targets);
      this.allTargets.push(targets);
    } else if (targets.read.width !== width || targets.read.height !== height) {
      targets.read.setSize(width, height);
      targets.write.setSize(width, height);
      targets.fresh = true;
    }

    const u = this.pass.material.uniforms;
    const setPass = (name: string, value: unknown): void => {
      const uniform = u[name];
      if (uniform !== undefined) uniform.value = value;
    };
    camera.updateMatrixWorld();
    const p = camera.projectionMatrix.elements;
    (u['passProjection']?.value as Vector4 | undefined)?.set(p[0] ?? 1, p[5] ?? 1, p[8] ?? 0, p[9] ?? 0);
    (u['passCameraMatrix']?.value as Matrix4 | undefined)?.copy(camera.matrixWorld);
    (u['passCameraPosition']?.value as Vector3 | undefined)?.setFromMatrixPosition(camera.matrixWorld);
    (u['passPrevious']?.value as Matrix4 | undefined)?.copy(targets.previous);
    setPass('passHistory', targets.read.texture);
    // Smooth over frames: low quality leans on the history more (fewer samples per frame).
    setPass('passHistoryWeight', targets.fresh ? 0 : clouds.quality === 'ultra' ? 0.6 : 0.82);
    this.set('frame', this.frameCount % 64);

    const xr = renderer.xr.enabled;
    const shadows = renderer.shadowMap.autoUpdate;
    renderer.xr.enabled = false;
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(targets.write);
    renderer.render(this.pass.scene, this.pass.camera);
    renderer.setRenderTarget(current);
    renderer.xr.enabled = xr;
    renderer.shadowMap.autoUpdate = shadows;

    // This frame's rotation and projection, to find the same directions on the next one.
    const rotation = this.scratch.matrix.extractRotation(camera.matrixWorld).invert();
    targets.previous.multiplyMatrices(camera.projectionMatrix, rotation);
    targets.fresh = false;
    [targets.read, targets.write] = [targets.write, targets.read];
    this.set('cloudTexture', targets.read.texture);
    this.vector2Of('cloudViewport')?.copy(size);
  }

  /**
   * How much sunlight gets through the clouds to `position` (1 = clear), from the cloud shapes on
   * the CPU (without the small detail).
   */
  private cloudShadow(position: Vector3, toLight: Vector3): number {
    const { clouds } = this.data;
    if (!clouds.enabled || clouds.shadows <= 0 || toLight.y <= 0.03 || noiseShapes === null) return 1;
    const base = clouds.base;
    const top = clouds.base + clouds.thickness;
    if (position.y > top) return 1;
    const t0 = Math.max(0, (base - position.y) / toLight.y);
    const t1 = (top - position.y) / toLight.y;
    const steps = 10;
    const step = (t1 - t0) / steps;
    const scale = 6000 * clouds.scale;
    let depth = 0;
    for (let i = 0; i < steps; i++) {
      const t = t0 + step * (i + 0.5);
      const x = position.x + toLight.x * t + this.cloudOffset.x;
      const y = position.y + toLight.y * t;
      const z = position.z + toLight.z * t + this.cloudOffset.y;
      const h = (y - base) / (top - base);
      const shape = sampleShapes(x / scale, y / scale, z / scale);
      const weather = sampleShapes((x / scale) * 0.21, (z / scale) * 0.21, 0.37);
      let coverage = MathUtils.clamp(clouds.coverage * (0.55 + 0.9 * weather), 0, 1);
      coverage += (Math.sqrt(coverage) - coverage) * clouds.anvil * MathUtils.smoothstep(h, 0.55, 0.9);
      const profile = MathUtils.smoothstep(h, 0, 0.08) * (1 - MathUtils.smoothstep(h, 0.4 + 0.5 * clouds.anvil, 1));
      const density = MathUtils.clamp((shape * profile - (1 - coverage)) / Math.max(coverage, 1e-4), 0, 1) * clouds.density;
      depth += density * step * 0.012 * clouds.absorption;
    }
    return 1 - clouds.shadows * (1 - Math.exp(-depth * 0.35));
  }

  private set(name: string, value: unknown): void {
    const uniform = this.uniforms[name];
    if (uniform !== undefined) uniform.value = value;
  }

  private colorOf(name: string): Color | undefined {
    const value: unknown = this.uniforms[name]?.value;
    return value instanceof Color ? value : undefined;
  }

  private vectorOf(name: string): Vector3 | undefined {
    const value: unknown = this.uniforms[name]?.value;
    return value instanceof Vector3 ? value : undefined;
  }

  private vector2Of(name: string): Vector2 | undefined {
    const value: unknown = this.uniforms[name]?.value;
    return value instanceof Vector2 ? value : undefined;
  }
}
