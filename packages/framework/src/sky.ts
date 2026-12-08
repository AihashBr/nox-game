import type { Atmosphere, Clouds, WorldTime } from '@nox/formats';
import {
  BackSide,
  Color,
  Data3DTexture,
  DirectionalLight,
  FogExp2,
  Group,
  HemisphereLight,
  LinearFilter,
  LinearMipmapLinearFilter,
  MathUtils,
  Mesh,
  RedFormat,
  RepeatWrapping,
  RGFormat,
  ShaderMaterial,
  SphereGeometry,
  Vector2,
  Vector3,
  type Camera,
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
  return texture;
}

/** A tiny placeholder for the noise while the real one is generated. */
function placeholderNoise(): Data3DTexture {
  const texture = new Data3DTexture(new Uint8Array([0]), 1, 1, 1);
  texture.format = RedFormat;
  texture.needsUpdate = true;
  return texture;
}

// --- Shader -------------------------------------------------------------------------------------

const QUALITY: Readonly<Record<Clouds['quality'], [number, number]>> = { low: [24, 3], medium: [40, 5], high: [72, 6] };

const vertexShader = /* glsl */ `
varying vec3 vDirection;
void main() {
  vDirection = position;
  vec4 clip = projectionMatrix * viewMatrix * vec4( cameraPosition + position * 100.0, 1.0 );
  // Always at the far plane: drawn only where nothing else is.
  clip.z = clip.w * 0.99999;
  gl_Position = clip;
}`;

const fragmentShader = /* glsl */ `
precision highp sampler3D;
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
uniform float time;

uniform float cloudsOn;
uniform sampler3D cloudNoise;
uniform float cloudCoverage;
uniform float cloudDensity;
uniform float cloudBase;
uniform float cloudTop;
uniform float cloudScale;
uniform float cloudDetail;
uniform vec2 cloudOffset;
uniform vec3 cloudColor;
uniform vec3 cloudLight;
uniform vec3 cloudLightDirection;
uniform vec3 cloudAmbient;
uniform int cloudSteps;
uniform int cloudLightSteps;

const float PI = 3.141592653589793;

float hash13( vec3 p ) {
  p = fract( p * 0.1031 );
  p += dot( p, p.zyx + 31.32 );
  return fract( ( p.x + p.y ) * p.z );
}

vec3 atmosphere( vec3 dir ) {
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
  // The sun disk.
  float disk = cos( 0.0047 * max( sunSize, 0.0001 ) );
  base += sunE * 19000.0 * fex * smoothstep( disk, disk + 0.00002, cosTheta ) * step( 0.0001, sunSize );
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
  float profile = smoothstep( 0.0, 0.1, h ) * smoothstep( 1.0, 0.4, h );
  float d = remap( shape * profile, 1.0 - coverage, 1.0, 0.0, 1.0 );
  if ( d <= 0.0 ) return 0.0;
  if ( detailed && cloudDetail > 0.0 ) {
    float detail = texture( cloudNoise, q * 7.0 + vec3( 0.0, h * 0.3, 0.0 ) ).g;
    d = remap( d, cloudDetail * ( 1.0 - detail ) * 0.7, 1.0, 0.0, 1.0 );
  }
  return clamp( d, 0.0, 1.0 ) * cloudDensity;
}

float henyeyGreenstein( float c, float g ) {
  float g2 = g * g;
  return ( 1.0 - g2 ) / ( 4.0 * PI * pow( 1.0 + g2 - 2.0 * g * c, 1.5 ) );
}

// Returns the clouds' light (rgb) and how much of the sky behind still shows (a).
vec4 clouds( vec3 origin, vec3 dir ) {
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
  float t = t0 + stepLength * hash13( vec3( gl_FragCoord.xy, time * 0.0 ) );
  float cosTheta = dot( dir, cloudLightDirection );
  float phase = mix( henyeyGreenstein( cosTheta, 0.65 ), henyeyGreenstein( cosTheta, - 0.25 ), 0.35 ) * 4.0 * PI;
  float lightStep = ( cloudTop - cloudBase ) * 0.5 / float( cloudLightSteps );
  vec3 light = vec3( 0.0 );
  float transmittance = 1.0;
  const float SIGMA = 0.012;
  for ( int i = 0; i < 96; i ++ ) {
    if ( i >= cloudSteps ) break;
    vec3 p = origin + dir * t;
    float density = cloudAt( p, true );
    if ( density > 0.002 ) {
      float shade = 0.0;
      for ( int j = 1; j <= 8; j ++ ) {
        if ( j > cloudLightSteps ) break;
        shade += cloudAt( p + cloudLightDirection * lightStep * ( float( j ) - 0.5 ), false );
      }
      float depth = shade * lightStep * SIGMA;
      float direct = exp( - depth ) * 0.7 + exp( - depth * 0.25 ) * 0.3;
      float powder = 1.0 - exp( - density * 6.0 );
      float h = clamp( ( p.y - cloudBase ) / ( cloudTop - cloudBase ), 0.0, 1.0 );
      vec3 radiance = cloudLight * direct * phase * mix( 1.0, powder, 0.6 ) + cloudAmbient * ( 0.45 + 0.75 * h );
      float sampleTransmittance = exp( - density * SIGMA * stepLength );
      light += transmittance * radiance * cloudColor * ( 1.0 - sampleTransmittance );
      transmittance *= sampleTransmittance;
      if ( transmittance < 0.015 ) break;
    }
    t += stepLength;
  }
  // Far clouds fade into the sky.
  float fade = exp( - t0 * 0.000035 ) * smoothstep( 0.0, 0.06, abs( dir.y ) );
  return vec4( light * fade, mix( 1.0, transmittance, fade ) );
}

void main() {
  vec3 dir = normalize( vDirection );
  vec3 up = vec3( dir.x, max( dir.y, 0.0 ), dir.z );
  vec3 color = atmosphere( normalize( up ) ) + nightSky( normalize( up ) ) * nightAmount;
  if ( cloudsOn > 0.5 ) {
    vec4 c = clouds( cameraPosition, dir );
    color = color * c.a + c.rgb;
  }
  // Below the horizon: a darker version of the horizon.
  color *= mix( 1.0, 0.55, smoothstep( 0.0, - 0.25, dir.y ) );
  gl_FragColor = vec4( color, 1.0 );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/**
 * Sky dome (atmosphere, sun, moon, stars, volumetric clouds), the sun or moon light with shadows
 * around the camera, a sky light, fog in the colors of the sky and the day/night cycle. Add
 * {@link root} to the scene, use {@link fog} as the scene's fog, render with ACES filmic tone
 * mapping at {@link exposure} and call {@link update} every frame.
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
  /** Radiance of the sky at the horizon in front of the camera (before tone mapping), e.g. for water. */
  readonly horizon = new Color();
  private data: SkyData;
  private readonly material: ShaderMaterial;
  private readonly cloudOffset = new Vector2();
  private elapsed = 0;
  private readonly scratch = { color: new Color(), dir: new Vector3(), moon: new Vector3() };

  constructor(data: SkyData, options: { lights?: boolean; shadows?: boolean; shadowMapSize?: number } = {}) {
    this.data = data;
    this.hour = data.time.hour;
    this.fixed = data.time.fixed;
    this.root.name = 'sky';
    this.material = new ShaderMaterial({
      vertexShader,
      fragmentShader,
      side: BackSide,
      depthWrite: false,
      uniforms: {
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
        time: { value: 0 },
        cloudsOn: { value: 1 },
        cloudNoise: { value: placeholderNoise() },
        cloudCoverage: { value: 0.45 },
        cloudDensity: { value: 0.6 },
        cloudBase: { value: 1200 },
        cloudTop: { value: 2600 },
        cloudScale: { value: 1 },
        cloudDetail: { value: 0.35 },
        cloudOffset: { value: this.cloudOffset },
        cloudColor: { value: new Color('#ffffff') },
        cloudLight: { value: new Color('#ffffff') },
        cloudLightDirection: { value: new Vector3(0, 1, 0) },
        cloudAmbient: { value: new Color('#8899aa') },
        cloudSteps: { value: 40 },
        cloudLightSteps: { value: 5 },
      },
    });
    this.dome = new Mesh(new SphereGeometry(1, 48, 24), this.material);
    this.dome.name = 'sky dome';
    this.dome.frustumCulled = false;
    // Drawn after the opaque scene so hidden sky pixels are skipped.
    this.dome.renderOrder = 1_000_000;
    this.root.add(this.dome);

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
      const cloudsUniform = this.material.uniforms['cloudNoise'];
      if (cloudsUniform !== undefined) cloudsUniform.value = cloudNoise();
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

  /** Applies new settings (time of day too, unless `keepHour`). */
  setData(data: SkyData, keepHour = false): void {
    this.data = data;
    if (!keepHour) this.hour = data.time.hour;
    this.fixed = data.time.fixed;
    const u = this.material.uniforms;
    const set = (name: string, value: unknown): void => {
      const uniform = u[name];
      if (uniform !== undefined) uniform.value = value;
    };
    const { clouds, atmosphere } = data;
    set('cloudsOn', clouds.enabled ? 1 : 0);
    set('cloudCoverage', clouds.coverage);
    set('cloudDensity', clouds.density);
    set('cloudBase', clouds.base);
    set('cloudTop', clouds.base + clouds.thickness);
    set('cloudScale', clouds.scale);
    set('cloudDetail', clouds.detail);
    set('cloudColor', new Color(clouds.color));
    const [steps, lightSteps] = QUALITY[clouds.quality];
    set('cloudSteps', steps);
    set('cloudLightSteps', lightSteps);
    set('mieG', atmosphere.mieDirection);
    set('sunSize', atmosphere.sunSize);
    set('starBrightness', atmosphere.stars);
  }

  /** Advances the time (unless fixed) and the clouds, and moves the light to follow `camera`. */
  update(dt: number, camera: Camera): void {
    const { time, atmosphere, clouds } = this.data;
    this.elapsed += dt;
    if (!this.fixed) this.hour = (this.hour + (dt * this.timeScale * 24) / (time.dayMinutes * 60) + 24) % 24;
    const wind = MathUtils.degToRad(clouds.windDirection);
    this.cloudOffset.x -= Math.sin(wind) * clouds.windSpeed * dt;
    this.cloudOffset.y += Math.cos(wind) * clouds.windSpeed * dt;

    const sun = sunDirection(this.hour, time, this.sun);
    const state = atmosphereState(sun, atmosphere);
    const moon = this.scratch.moon.copy(sun).negate();
    moon.applyAxisAngle(new Vector3(1, 0, 0), 0.25).normalize();
    const night = MathUtils.smoothstep(-sun.y, -0.05, 0.12);
    const day = MathUtils.smoothstep(sun.y, -0.04, 0.12);
    const moonUp = atmosphere.moon ? MathUtils.smoothstep(moon.y, -0.02, 0.1) : 0;

    const u = this.material.uniforms;
    const setValue = (name: string, value: number): void => {
      const uniform = u[name];
      if (uniform !== undefined) uniform.value = value;
    };
    (u['sunDirection']?.value as Vector3 | undefined)?.copy(sun);
    (u['moonDirection']?.value as Vector3 | undefined)?.copy(moon);
    (u['betaR']?.value as Vector3 | undefined)?.set(...state.betaR);
    (u['betaM']?.value as Vector3 | undefined)?.set(...state.betaM);
    setValue('sunE', state.sunE);
    setValue('sunFade', state.sunFade);
    setValue('nightAmount', night);
    setValue('moonAmount', atmosphere.moon ? 1 : 0);
    setValue('time', this.elapsed);

    // Direct light: the sun by day, the moon by night.
    const color = this.scratch.color;
    const useSun = sun.y > -0.02 || !atmosphere.moon;
    const lightDirection = useSun ? sun : moon;
    if (useSun) {
      sunTransmittance(sun, state, color);
      const max = Math.max(color.r, color.g, color.b, 1e-6);
      color.multiplyScalar(1 / max);
      this.light.color.copy(color);
      this.light.intensity = 3.2 * atmosphere.sunIntensity * MathUtils.smoothstep(sun.y, -0.02, 0.18) * (0.35 + 0.65 * max);
    } else {
      this.light.color.set('#9db4ff');
      this.light.intensity = 0.75 * moonUp;
    }
    const cloudLight = u['cloudLight']?.value as Color | undefined;
    cloudLight?.copy(this.light.color).multiplyScalar(useSun ? this.light.intensity * 0.5 : this.light.intensity * 0.6);
    (u['cloudLightDirection']?.value as Vector3 | undefined)?.copy(lightDirection);

    // Sky light and cloud ambient from the zenith color.
    const zenith = skyRadiance(this.scratch.dir.set(0, 1, 0), sun, state, atmosphere.mieDirection, color);
    const ambientDay = this.scratch.color.clone();
    const ambientCloud = u['cloudAmbient']?.value as Color | undefined;
    ambientCloud?.copy(zenith).multiplyScalar(0.9).add(new Color(0.012, 0.016, 0.03).multiplyScalar(night));
    const peak = Math.max(ambientDay.r, ambientDay.g, ambientDay.b, 1e-6);
    this.ambient.color.copy(ambientDay.multiplyScalar(1 / peak)).lerp(new Color('#3a4a78'), night);
    this.ambient.groundColor.set('#5d5140').lerp(new Color('#222838'), night);
    // Night stays dim but readable: a blue sky light, more with the moon up.
    this.ambient.intensity = atmosphere.ambient * (0.08 + 1.05 * day + (0.3 + 0.35 * moonUp) * night);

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
    const focus = camera.getWorldPosition(this.scratch.dir);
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
    this.light.position.copy(focus).addScaledVector(lightDirection, 300);
  }

  dispose(): void {
    this.dome.geometry.dispose();
    this.material.dispose();
    this.light.dispose();
    this.ambient.dispose();
  }
}
