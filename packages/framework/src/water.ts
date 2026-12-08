import type { Water } from '@nox/formats';
import { Color, DataTexture, LinearMipmapLinearFilter, Mesh, MeshStandardMaterial, NoColorSpace, PlaneGeometry, RepeatWrapping, RGBAFormat, Vector2, type IUniform } from 'three';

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
      data[index + 3] = 255;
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

/**
 * A flat water surface with moving ripples and a sky reflection (set {@link skyColor} every frame
 * to the color of the horizon, e.g. `SkySystem.horizon`).
 */
export class WaterSurface {
  readonly mesh: Mesh;
  /** Radiance of the sky the water reflects (linear, before tone mapping). */
  readonly skyColor = new Color('#9cc3e6');
  private readonly material: MeshStandardMaterial;
  private readonly uniforms: { readonly [name: string]: IUniform; waterTime: IUniform<number>; waterScale: IUniform<number>; skyColor: IUniform<Color>; deepColor: IUniform<Color> };

  constructor(water: Water, size: number) {
    const geometry = new PlaneGeometry(size, size, 1, 1);
    geometry.rotateX(-Math.PI / 2);
    this.material = new MeshStandardMaterial({ color: water.color, roughness: 0.06, metalness: 0, transparent: true, opacity: water.opacity, normalMap: rippleNormals(), normalScale: new Vector2(1, 1) });
    this.uniforms = { waterTime: { value: 0 }, waterScale: { value: water.waves }, skyColor: { value: this.skyColor }, deepColor: { value: new Color(water.deepColor) } };
    const uniforms = this.uniforms;
    this.material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vWaterXZ;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWaterXZ = position.xz;');
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
varying vec2 vWaterXZ;
uniform float waterTime;
uniform float waterScale;
uniform vec3 skyColor;
uniform vec3 deepColor;`,
        )
        .replace(
          '#include <normal_fragment_maps>',
          `{
  float scale = 1.0 / max( waterScale, 0.05 );
  vec3 a = texture2D( normalMap, vWaterXZ * 0.045 * scale + waterTime * vec2( 0.011, 0.007 ) ).xyz * 2.0 - 1.0;
  vec3 b = texture2D( normalMap, vWaterXZ * 0.11 * scale - waterTime * vec2( 0.008, 0.013 ) ).xyz * 2.0 - 1.0;
  vec3 ripple = normalize( vec3( a.xy + b.xy, a.z * b.z ) );
  vec3 tangent = normalize( ( viewMatrix * vec4( 1.0, 0.0, 0.0, 0.0 ) ).xyz );
  vec3 bitangent = cross( normal, tangent );
  normal = normalize( tangent * ripple.x * 0.6 + bitangent * ripple.y * 0.6 + normal * ripple.z );
}`,
        )
        .replace(
          '#include <opaque_fragment>',
          `{
  float facing = clamp( dot( normal, normalize( vViewPosition ) ), 0.0, 1.0 );
  float fresnel = 0.02 + 0.98 * pow( 1.0 - facing, 5.0 );
  outgoingLight = mix( outgoingLight + deepColor * 0.02, skyColor, fresnel * 0.85 );
  diffuseColor.a = mix( diffuseColor.a, 1.0, fresnel );
}
#include <opaque_fragment>`,
        );
    };
    this.material.customProgramCacheKey = () => 'nox-water';
    this.mesh = new Mesh(geometry, this.material);
    this.mesh.name = 'water';
    this.mesh.position.y = water.level;
    this.mesh.receiveShadow = true;
    this.mesh.renderOrder = 1;
  }

  /** Applies new settings (level, colors, opacity, ripples). */
  setData(water: Water): void {
    this.mesh.visible = water.enabled;
    this.mesh.position.y = water.level;
    this.material.color.set(water.color);
    this.material.opacity = water.opacity;
    this.uniforms.waterScale.value = water.waves;
    this.uniforms.deepColor.value.set(water.deepColor);
  }

  update(dt: number): void {
    this.uniforms.waterTime.value += dt;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}
