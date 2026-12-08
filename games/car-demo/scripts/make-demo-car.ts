/**
 * Builds `src/game/vehicles/demo-car.glb`, the low-poly car of the demo (original art, CC BY 4.0).
 * Run from the repository root: `npx tsx games/car-demo/scripts/make-demo-car.ts`.
 *
 * The car faces -Z. Each wheel is a group named `wheel_<front|rear>_<left|right>` centered on the
 * wheel, so the vehicle editor can auto-detect it and the `vehicle` component can spin it.
 */
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import {
  BoxGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  type BufferGeometry,
  type Material,
} from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';

// GLTFExporter reads blobs with FileReader, which Node does not have.
class NodeFileReader {
  result: ArrayBuffer | string | null = null;
  onloadend: (() => void) | null = null;
  readAsArrayBuffer(blob: Blob): void {
    void blob.arrayBuffer().then((buffer) => {
      this.result = buffer;
      this.onloadend?.();
    });
  }
  readAsDataURL(blob: Blob): void {
    void blob.arrayBuffer().then((buffer) => {
      this.result = `data:${blob.type};base64,${Buffer.from(buffer).toString('base64')}`;
      this.onloadend?.();
    });
  }
}
Object.assign(globalThis, { FileReader: NodeFileReader });

const paint = new MeshStandardMaterial({ name: 'paint', color: '#2a9d8f', metalness: 0.3, roughness: 0.45 });
const trim = new MeshStandardMaterial({ name: 'trim', color: '#1d2228', roughness: 0.8 });
const glass = new MeshStandardMaterial({ name: 'glass', color: '#9ad1f5', metalness: 0.1, roughness: 0.15 });
const headlight = new MeshStandardMaterial({ name: 'headlight', color: '#fff6d5', emissive: '#fff1b8', emissiveIntensity: 0.8 });
const taillight = new MeshStandardMaterial({ name: 'taillight', color: '#d62828', emissive: '#a01010', emissiveIntensity: 0.6 });
const rubber = new MeshStandardMaterial({ name: 'rubber', color: '#202020', roughness: 0.95 });
const rim = new MeshStandardMaterial({ name: 'rim', color: '#c9ccd1', metalness: 0.7, roughness: 0.35 });

function part(name: string, geometry: BufferGeometry, material: Material, x: number, y: number, z: number): Mesh {
  const mesh = new Mesh(geometry, material);
  mesh.name = name;
  mesh.position.set(x, y, z);
  return mesh;
}

const car = new Group();
car.name = 'demo-car';

const body = new Group();
body.name = 'body';
body.add(
  part('chassis', new BoxGeometry(1.76, 0.5, 3.9), paint, 0, 0.62, 0),
  part('hood', new BoxGeometry(1.7, 0.12, 1.2), paint, 0, 0.92, -1.25),
  part('cabin', new BoxGeometry(1.56, 0.58, 1.9), paint, 0, 1.16, 0.3),
  part('windshield', new BoxGeometry(1.44, 0.46, 0.06), glass, 0, 1.18, -0.67),
  part('rear-window', new BoxGeometry(1.44, 0.42, 0.06), glass, 0, 1.18, 1.26),
  part('side-window-left', new BoxGeometry(0.06, 0.4, 1.6), glass, -0.79, 1.2, 0.3),
  part('side-window-right', new BoxGeometry(0.06, 0.4, 1.6), glass, 0.79, 1.2, 0.3),
  part('front-bumper', new BoxGeometry(1.8, 0.24, 0.2), trim, 0, 0.48, -2.0),
  part('rear-bumper', new BoxGeometry(1.8, 0.24, 0.2), trim, 0, 0.48, 2.0),
  part('headlight-left', new BoxGeometry(0.38, 0.14, 0.06), headlight, -0.6, 0.74, -1.96),
  part('headlight-right', new BoxGeometry(0.38, 0.14, 0.06), headlight, 0.6, 0.74, -1.96),
  part('taillight-left', new BoxGeometry(0.34, 0.14, 0.06), taillight, -0.62, 0.76, 1.96),
  part('taillight-right', new BoxGeometry(0.34, 0.14, 0.06), taillight, 0.62, 0.76, 1.96),
);
car.add(body);

const tire = new CylinderGeometry(0.36, 0.36, 0.26, 24);
tire.rotateZ(Math.PI / 2);
const hub = new CylinderGeometry(0.22, 0.22, 0.27, 12);
hub.rotateZ(Math.PI / 2);
const spoke = new BoxGeometry(0.28, 0.06, 0.42);
for (const [side, x] of [
  ['left', -0.82],
  ['right', 0.82],
] as const) {
  for (const [end, z] of [
    ['front', -1.3],
    ['rear', 1.25],
  ] as const) {
    const wheel = new Group();
    wheel.name = `wheel_${end}_${side}`;
    wheel.position.set(x, 0.36, z);
    // The spoke makes the rotation visible.
    wheel.add(part('tire', tire, rubber, 0, 0, 0), part('hub', hub, rim, 0, 0, 0), part('spoke', spoke, rim, 0, 0, 0));
    car.add(wheel);
  }
}

const result = await new GLTFExporter().parseAsync(car, { binary: true });
if (!(result instanceof ArrayBuffer)) throw new Error('Expected a binary glTF.');
const target = fileURLToPath(new URL('../src/game/vehicles/demo-car.glb', import.meta.url));
await writeFile(target, Buffer.from(result));
console.log(`Wrote ${target} (${result.byteLength} bytes)`);
