/**
 * Builds the demo character of the character editor in `src/game/characters/` (original art,
 * CC BY 4.0): a low-poly mannequin rigged in T-pose (`mannequin.glb`), animation-only files that
 * hold just the skeleton and one clip each (`mannequin-*.glb`), a rifle (`rifle.glb`) and
 * `mannequin.character.json`, which uses them with a "rifle" animation set.
 * Run from the repository root: `npm run make-character-model -w @nox/game-car-demo`.
 *
 * The mannequin faces +Z (the glTF convention), its left hand is at +X. Bones have no rotation in
 * the T-pose, so a clip's rotations read as plain angles.
 */
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parseFormat, stringifyJson } from '@nox/formats';
import {
  AnimationClip,
  Bone,
  BoxGeometry,
  CylinderGeometry,
  Euler,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  QuaternionKeyframeTrack,
  Skeleton,
  SkinnedMesh,
  Uint16BufferAttribute,
  Vector3,
  type BufferGeometry,
  type KeyframeTrack,
  type Object3D,
} from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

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

const folder = new URL('../src/game/characters/', import.meta.url);

// --- Skeleton ---------------------------------------------------------------------------------

/** name, parent, position relative to the parent (meters). */
const BONES: readonly [string, string | null, [number, number, number]][] = [
  ['Hips', null, [0, 0.95, 0]],
  ['Spine', 'Hips', [0, 0.12, 0]],
  ['Chest', 'Spine', [0, 0.22, 0]],
  ['Neck', 'Chest', [0, 0.2, 0]],
  ['Head', 'Neck', [0, 0.1, 0]],
  ['LeftUpperArm', 'Chest', [0.2, 0.14, 0]],
  ['LeftLowerArm', 'LeftUpperArm', [0.28, 0, 0]],
  ['LeftHand', 'LeftLowerArm', [0.25, 0, 0]],
  ['RightUpperArm', 'Chest', [-0.2, 0.14, 0]],
  ['RightLowerArm', 'RightUpperArm', [-0.28, 0, 0]],
  ['RightHand', 'RightLowerArm', [-0.25, 0, 0]],
  ['LeftUpperLeg', 'Hips', [0.1, -0.05, 0]],
  ['LeftLowerLeg', 'LeftUpperLeg', [0, -0.42, 0]],
  ['LeftFoot', 'LeftLowerLeg', [0, -0.42, 0]],
  ['RightUpperLeg', 'Hips', [-0.1, -0.05, 0]],
  ['RightLowerLeg', 'RightUpperLeg', [0, -0.42, 0]],
  ['RightFoot', 'RightLowerLeg', [0, -0.42, 0]],
];

function makeSkeleton(): { root: Bone; bones: Bone[] } {
  const byName = new Map<string, Bone>();
  const bones = BONES.map(([name, parent, position]) => {
    const bone = new Bone();
    bone.name = name;
    bone.position.fromArray(position);
    byName.set(name, bone);
    if (parent !== null) byName.get(parent)?.add(bone);
    return bone;
  });
  const root = bones[0];
  if (root === undefined) throw new Error('No bones.');
  root.updateMatrixWorld(true);
  return { root, bones };
}

// --- Mannequin mesh: one box per bone, each fully skinned to its bone --------------------------

/** bone, size, center relative to the bone (meters). */
const PIECES: readonly [string, [number, number, number], [number, number, number]][] = [
  ['Hips', [0.32, 0.16, 0.2], [0, 0.02, 0]],
  ['Spine', [0.3, 0.22, 0.19], [0, 0.11, 0]],
  ['Chest', [0.38, 0.24, 0.22], [0, 0.1, 0]],
  ['Neck', [0.09, 0.1, 0.09], [0, 0.05, 0]],
  ['Head', [0.2, 0.24, 0.22], [0, 0.12, 0.01]],
  ['LeftUpperArm', [0.28, 0.09, 0.09], [0.14, 0, 0]],
  ['LeftLowerArm', [0.25, 0.08, 0.08], [0.125, 0, 0]],
  ['LeftHand', [0.1, 0.05, 0.09], [0.05, 0, 0]],
  ['RightUpperArm', [0.28, 0.09, 0.09], [-0.14, 0, 0]],
  ['RightLowerArm', [0.25, 0.08, 0.08], [-0.125, 0, 0]],
  ['RightHand', [0.1, 0.05, 0.09], [-0.05, 0, 0]],
  ['LeftUpperLeg', [0.13, 0.42, 0.13], [0, -0.21, 0]],
  ['LeftLowerLeg', [0.11, 0.42, 0.11], [0, -0.21, 0]],
  ['LeftFoot', [0.11, 0.06, 0.24], [0, -0.02, 0.05]],
  ['RightUpperLeg', [0.13, 0.42, 0.13], [0, -0.21, 0]],
  ['RightLowerLeg', [0.11, 0.42, 0.11], [0, -0.21, 0]],
  ['RightFoot', [0.11, 0.06, 0.24], [0, -0.02, 0.05]],
];

function makeMannequin(): Group {
  const { root, bones } = makeSkeleton();
  const parts: BufferGeometry[] = PIECES.map(([boneName, size, center]) => {
    const index = bones.findIndex((bone) => bone.name === boneName);
    const bone = bones[index];
    if (bone === undefined) throw new Error(`Unknown bone ${boneName}`);
    const world = bone.getWorldPosition(new Vector3()).add(new Vector3(...center));
    const box = new BoxGeometry(...size).toNonIndexed();
    box.translate(world.x, world.y, world.z);
    const count = box.getAttribute('position').count;
    box.setAttribute('skinIndex', new Uint16BufferAttribute(new Array<number>(count * 4).fill(0).map((_, i) => (i % 4 === 0 ? index : 0)), 4));
    box.setAttribute('skinWeight', new Float32BufferAttribute(new Array<number>(count * 4).fill(0).map((_, i) => (i % 4 === 0 ? 1 : 0)), 4));
    box.deleteAttribute('uv');
    return box;
  });
  const geometry = mergeGeometries(parts);
  if (geometry === null) throw new Error('Could not merge the mannequin.');
  const mesh = new SkinnedMesh(geometry, new MeshStandardMaterial({ name: 'mannequin', color: '#c9b79c', roughness: 0.7 }));
  mesh.name = 'mannequin-body';
  mesh.add(root);
  mesh.bind(new Skeleton(bones));
  const group = new Group();
  group.name = 'mannequin';
  group.add(mesh);
  return group;
}

// --- Animations ---------------------------------------------------------------------------------

/** A rotation from Euler angles in degrees. */
const deg = (x: number, y: number, z: number): Quaternion => new Quaternion().setFromEuler(new Euler((x * Math.PI) / 180, (y * Math.PI) / 180, (z * Math.PI) / 180));

type Pose = Readonly<Record<string, Quaternion>>;

/** Rotations per bone at each time. Bones missing from a pose keep the T-pose. */
function clip(name: string, times: readonly number[], poses: readonly Pose[]): AnimationClip {
  const boneNames = [...new Set(poses.flatMap((pose) => Object.keys(pose)))];
  const tracks: KeyframeTrack[] = boneNames.map((bone) => {
    const values = poses.flatMap((pose) => {
      const q = pose[bone] ?? new Quaternion();
      return [q.x, q.y, q.z, q.w];
    });
    return new QuaternionKeyframeTrack(`${bone}.quaternion`, [...times], values);
  });
  return new AnimationClip(name, times.at(-1) ?? 1, tracks);
}

const UPPER_ARM = 0.28;
const LOWER_ARM = 0.25;
/** Shoulder positions in the T-pose (the spine does not bend in these clips). */
const SHOULDER = { Left: new Vector3(0.2, 1.43, 0), Right: new Vector3(-0.2, 1.43, 0) } as const;

/**
 * Two-bone IK: the rotations of the upper and lower arm that put the wrist at `target` (world, T-pose
 * frame), with the elbow bent towards `pole`. Also returns the hand's world rotation.
 */
function reach(side: 'Left' | 'Right', target: Vector3, pole: Vector3): { upper: Quaternion; lower: Quaternion; hand: Quaternion } {
  const rest = new Vector3(side === 'Left' ? 1 : -1, 0, 0);
  const shoulder = SHOULDER[side];
  const toTarget = target.clone().sub(shoulder);
  const distance = Math.min(Math.max(toTarget.length(), Math.abs(UPPER_ARM - LOWER_ARM) + 1e-3), UPPER_ARM + LOWER_ARM - 1e-3);
  const along = toTarget.normalize();
  const bend = pole.clone().sub(along.clone().multiplyScalar(pole.dot(along))).normalize();
  const cos = (UPPER_ARM ** 2 + distance ** 2 - LOWER_ARM ** 2) / (2 * UPPER_ARM * distance);
  const angle = Math.acos(Math.min(Math.max(cos, -1), 1));
  const upperDirection = along.clone().multiplyScalar(Math.cos(angle)).add(bend.multiplyScalar(Math.sin(angle)));
  const elbow = shoulder.clone().add(upperDirection.clone().multiplyScalar(UPPER_ARM));
  const lowerDirection = shoulder.clone().add(toTarget.normalize().multiplyScalar(distance)).sub(elbow).normalize();
  const upper = new Quaternion().setFromUnitVectors(rest, upperDirection);
  const lower = new Quaternion().setFromUnitVectors(rest, lowerDirection.clone().applyQuaternion(upper.clone().invert()));
  return { upper, lower, hand: upper.clone().multiply(lower) };
}

/** Where the rifle sits in the right hand (hand space): the grip in the palm. */
const GRIP_IN_HAND = new Vector3(-0.06, 0.02, 0);

/**
 * Both hands on a rifle whose grip is at `grip` and that points along `rifle` (world rotation; the
 * rifle model points to +Z). Returns the arm rotations and the rifle's rotation in the right hand.
 */
function holdRifle(grip: Vector3, rifle: Quaternion): { pose: Pose; rifleInHand: Vector3 } {
  // The wrist is a little behind the palm, along the forearm, which points roughly forward.
  const right = reach('Right', grip.clone().add(new Vector3(0, -0.02, -0.06)), new Vector3(-0.7, -1, 0));
  // The left hand holds the handguard, 0.26 m ahead of the grip along the rifle.
  const handguard = grip.clone().add(new Vector3(0, 0.03, 0.26).applyQuaternion(rifle));
  const left = reach('Left', handguard.add(new Vector3(0.03, -0.03, -0.04)), new Vector3(0.4, -1, 0));
  const inHand = right.hand.clone().invert().multiply(rifle);
  const euler = new Euler().setFromQuaternion(inHand);
  return {
    pose: { RightUpperArm: right.upper, RightLowerArm: right.lower, LeftUpperArm: left.upper, LeftLowerArm: left.lower },
    rifleInHand: new Vector3((euler.x * 180) / Math.PI, (euler.y * 180) / Math.PI, (euler.z * 180) / Math.PI),
  };
}

const armsDown: Pose = { LeftUpperArm: deg(0, 0, -78), RightUpperArm: deg(0, 0, 78), LeftLowerArm: deg(0, 0, -6), RightLowerArm: deg(0, 0, 6) };

const idle = clip('idle', [0, 1, 2], [armsDown, { ...armsDown, Head: deg(3, 0, 0) }, armsDown]);

function legs(phase: 1 | -1): Pose {
  return {
    LeftUpperLeg: deg(-28 * phase, 0, 0),
    RightUpperLeg: deg(28 * phase, 0, 0),
    LeftLowerLeg: deg(phase > 0 ? 10 : 35, 0, 0),
    RightLowerLeg: deg(phase > 0 ? 35 : 10, 0, 0),
  };
}
const swingingArms = (phase: 1 | -1): Pose => ({ ...armsDown, LeftUpperArm: deg(24 * phase, 0, -78), RightUpperArm: deg(-24 * phase, 0, 78) });
const walk = clip('walk', [0, 0.5, 1], [{ ...legs(1), ...swingingArms(1) }, { ...legs(-1), ...swingingArms(-1) }, { ...legs(1), ...swingingArms(1) }]);

/** Low ready: rifle at the hip, pointing forward and a little down. */
const lowReady = holdRifle(new Vector3(-0.12, 1.08, 0.2), deg(14, 0, 0));
const lowReadyUp = holdRifle(new Vector3(-0.12, 1.09, 0.2), deg(13, 0, 0));
/** Aiming: the stock at the shoulder, the sights at eye height. */
const aiming = holdRifle(new Vector3(-0.1, 1.42, 0.2), deg(0, 0, 0));
const aimingSway = holdRifle(new Vector3(-0.1, 1.425, 0.2), deg(-1, 0, 0));
const rifleIdle = clip('rifle-idle', [0, 1, 2], [lowReady.pose, lowReadyUp.pose, lowReady.pose]);
const rifleAim = clip('rifle-aim', [0, 1, 2], [{ ...aiming.pose, Head: deg(6, -8, 0) }, { ...aimingSway.pose, Head: deg(6, -8, 0) }, { ...aiming.pose, Head: deg(6, -8, 0) }]);
const rifleWalk = clip('rifle-walk', [0, 0.5, 1], [{ ...legs(1), ...lowReady.pose }, { ...legs(-1), ...lowReadyUp.pose }, { ...legs(1), ...lowReady.pose }]);

const r = (value: number): number => Math.round(value * 10) / 10;
const rotation = (value: Vector3): [number, number, number] => [r(value.x), r(value.y), r(value.z)];

// --- Rifle ---------------------------------------------------------------------------------------

function makeRifle(): Group {
  const metal = new MeshStandardMaterial({ name: 'metal', color: '#2b2f33', metalness: 0.6, roughness: 0.4 });
  const wood = new MeshStandardMaterial({ name: 'wood', color: '#7a4a24', roughness: 0.8 });
  const part = (name: string, geometry: BufferGeometry, material: MeshStandardMaterial, z: number, y = 0): Mesh => {
    const mesh = new Mesh(geometry, material);
    mesh.name = name;
    mesh.position.set(0, y, z);
    return mesh;
  };
  const barrel = new CylinderGeometry(0.015, 0.015, 0.45, 10);
  barrel.rotateX(Math.PI / 2);
  // Along +Z: the grip is at the origin, the barrel points to +Z.
  const rifle = new Group();
  rifle.name = 'rifle';
  rifle.add(
    part('receiver', new BoxGeometry(0.06, 0.09, 0.32), metal, 0.08, 0.04),
    part('barrel', barrel, metal, 0.45, 0.05),
    part('stock', new BoxGeometry(0.05, 0.1, 0.26), wood, -0.2, 0.02),
    part('grip', new BoxGeometry(0.04, 0.11, 0.05), wood, 0, -0.04),
    part('magazine', new BoxGeometry(0.04, 0.12, 0.06), metal, 0.12, -0.04),
    part('handguard', new BoxGeometry(0.065, 0.06, 0.18), wood, 0.28, 0.035),
  );
  return rifle;
}

// --- Write ---------------------------------------------------------------------------------------

async function save(fileName: string, root: Object3D, animations: AnimationClip[] = []): Promise<void> {
  const result = await new GLTFExporter().parseAsync(root, { binary: true, animations });
  if (!(result instanceof ArrayBuffer)) throw new Error('Expected a binary glTF.');
  const target = fileURLToPath(new URL(fileName, folder));
  await writeFile(target, Buffer.from(result));
  console.log(`Wrote ${target} (${result.byteLength} bytes)`);
}

/** An animation-only file: the bones (no mesh) and one clip. */
async function saveAnimation(fileName: string, animation: AnimationClip): Promise<void> {
  const skeleton = new Group();
  skeleton.name = 'skeleton';
  skeleton.add(makeSkeleton().root);
  await save(fileName, skeleton, [animation]);
}

await save('mannequin.glb', makeMannequin());
await saveAnimation('mannequin-idle.glb', idle);
await saveAnimation('mannequin-walk.glb', walk);
await saveAnimation('mannequin-rifle-idle.glb', rifleIdle);
await saveAnimation('mannequin-rifle-aim.glb', rifleAim);
await saveAnimation('mannequin-rifle-walk.glb', rifleWalk);
await save('rifle.glb', makeRifle());

const character = parseFormat('character', {
  format: 'nox.character',
  version: 1,
  name: 'mannequin',
  role: 'player',
  model: 'mannequin.glb',
  animations: {
    idle: { file: 'mannequin-idle.glb' },
    'walk-forward': { file: 'mannequin-walk.glb' },
  },
  stances: {
    rifle: {
      animations: {
        idle: { file: 'mannequin-rifle-idle.glb' },
        aim: { file: 'mannequin-rifle-aim.glb' },
        'walk-forward': { file: 'mannequin-rifle-walk.glb' },
      },
    },
  },
  attachments: [
    {
      id: 'rifle',
      model: 'rifle.glb',
      bone: 'RightHand',
      stance: 'rifle',
      position: [GRIP_IN_HAND.x, GRIP_IN_HAND.y, GRIP_IN_HAND.z],
      // In each rifle animation the hand turns differently: a keyframe turns the rifle back to the front.
      perAnimation: {
        'rifle/idle': { keyframes: [{ time: 0, rotation: rotation(lowReady.rifleInHand) }] },
        'rifle/walk-forward': { keyframes: [{ time: 0, rotation: rotation(lowReady.rifleInHand) }] },
        'rifle/aim': { keyframes: [{ time: 0, rotation: rotation(aiming.rifleInHand) }] },
        // Unarmed animations do not show it (a game would put it on the back).
        idle: { visible: false },
        'walk-forward': { visible: false },
      },
    },
  ],
});
if (!character.ok) throw new Error(JSON.stringify(character.issues));
const json = fileURLToPath(new URL('mannequin.character.json', folder));
await writeFile(json, stringifyJson(character.value));
console.log(`Wrote ${json}`);
