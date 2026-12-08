/** Recognizing the maps of a PBR texture set from file names (shared by the editors). */

export type MapSlot = 'map' | 'normalMap' | 'roughnessMap' | 'metalnessMap' | 'aoMap' | 'ormMap' | 'bumpMap' | 'emissiveMap';

/** Words in texture file names, as exported by common PBR tools and libraries. */
const SLOT_WORDS: readonly [MapSlot, RegExp][] = [
  ['ormMap', /(^|[^a-z])(orm|arm|occlusionroughnessmetal(lic|ness)?)([^a-z]|$)/],
  ['normalMap', /(^|[^a-z])(normal|normals|nor|nrm|nml|norm|normalgl|normaldx|nor_gl|nor_dx)([^a-z]|$)/],
  ['roughnessMap', /(^|[^a-z])(roughness|rough|rgh)([^a-z]|$)/],
  ['metalnessMap', /(^|[^a-z])(metalness|metallic|metal|mtl)([^a-z]|$)/],
  ['aoMap', /(^|[^a-z])(ao|ambientocclusion|ambient_occlusion|occlusion|occ)([^a-z]|$)/],
  ['bumpMap', /(^|[^a-z])(height|disp|displacement|bump)([^a-z]|$)/],
  ['emissiveMap', /(^|[^a-z])(emissive|emission|emit|glow)([^a-z]|$)/],
  ['map', /(^|[^a-z])(basecolor|base_color|albedo|diffuse|diff|color|col)([^a-z]|$)/],
];

/** Which map a texture file is, from its name (`brick_normal_gl.png` → normalMap), or null. */
export function mapSlotOf(fileName: string): MapSlot | null {
  const name = fileName.toLowerCase().replace(/\.[a-z0-9]+$/, '');
  for (const [slot, pattern] of SLOT_WORDS) if (pattern.test(name)) return slot;
  return null;
}

/** Whether a normal map file is DirectX style (green flipped), from its name (`_dx`, `directx`). */
export function isDirectXNormal(fileName: string): boolean {
  return /(^|[^a-z])dx([^a-z]|$)|directx/i.test(fileName.replace(/\.[a-z0-9]+$/i, ''));
}

/** An id from the file names of a texture set: their common start, e.g. `oak-floor` from oak-floor_color.png… */
export function textureSetId(files: readonly string[], fallback = 'material'): string {
  const names = files.map((file) => file.toLowerCase().replace(/\.[a-z0-9]+$/, ''));
  let prefix = names[0] ?? fallback;
  for (const name of names) while (!name.startsWith(prefix)) prefix = prefix.slice(0, -1);
  const id = prefix
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-(\d+k|\d+x\d+)$/, '');
  return id === '' ? fallback : id;
}
