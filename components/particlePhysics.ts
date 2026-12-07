import { PARTICLE_PHYSICS_WASM_BASE64 } from './particlePhysics.wasm';

/**
 * Per-frame particle physics.
 *
 * The hot loop lives in WebAssembly (see wasm/particle-physics.ts). The buffers
 * are allocated inside the WASM linear memory, so the renderer reads the
 * positions straight out of that memory: no copies per frame, no GC pressure.
 * If WebAssembly is unavailable the exact same maths runs in JS.
 */

export const PHYSICS_CONSTANTS = {
  gatherK: 0.06,
  scatterK: 0.022,
  damping: 0.88,
  brown: 0.028,
  swirl: 0.012,
  orbit: 0.0006,
} as const;

export interface ParticlePhysics {
  readonly count: number;
  readonly backend: 'wasm' | 'js';
  /** Interleaved xyz, updated in place. Safe to hand to a BufferAttribute. */
  readonly positions: Float32Array;
  readonly velocities: Float32Array;
  /** Advances one frame and returns the largest per-particle speed squared. */
  step(pinch: number): number;
}

const decodeBase64 = (base64: string) => {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
};

/**
 * The module is under 1 KB, so it can be compiled synchronously on the main
 * thread (browsers only block synchronous compilation above 4 KB).
 */
const instantiate = (): WebAssembly.Exports | null => {
  try {
    const module = new WebAssembly.Module(decodeBase64(PARTICLE_PHYSICS_WASM_BASE64));
    return new WebAssembly.Instance(module, {}).exports;
  } catch (error) {
    console.warn('Particle physics WASM unavailable, using the JS fallback.', error);
    return null;
  }
};

const createWasmPhysics = (
  count: number,
  targetTree: Float32Array,
  targetDust: Float32Array,
  seeds: Float32Array,
  constants: typeof PHYSICS_CONSTANTS
): ParticlePhysics | null => {
  const wasm = instantiate();
  if (!wasm) return null;

  const alloc = wasm.alloc as (bytes: number) => number;
  const step = wasm.step as (...args: number[]) => number;
  const seedRandom = wasm.seedRandom as (seed: number) => void;
  const memory = wasm.memory as WebAssembly.Memory;

  const floats = count * 3;
  const byteLength = floats * 4;
  const posPtr = alloc(byteLength);
  const velPtr = alloc(byteLength);
  const treePtr = alloc(byteLength);
  const dustPtr = alloc(byteLength);
  const stiffPtr = alloc(count * 4);

  // Every allocation is done by now, so the views stay valid: growing the
  // memory would detach the underlying ArrayBuffer.
  const buffer = memory.buffer;
  const positions = new Float32Array(buffer, posPtr, floats);
  const velocities = new Float32Array(buffer, velPtr, floats);
  const tree = new Float32Array(buffer, treePtr, floats);
  const dust = new Float32Array(buffer, dustPtr, floats);
  const stiffness = new Float32Array(buffer, stiffPtr, count);

  tree.set(targetTree);
  dust.set(targetDust);
  for (let i = 0; i < count; i++) stiffness[i] = 0.7 + 0.6 * seeds[i];
  positions.set(targetDust);
  velocities.fill(0);
  seedRandom((Math.random() * 0xffffffff) >>> 0);

  const { gatherK, scatterK, damping, brown, swirl, orbit } = constants;

  return {
    count,
    backend: 'wasm',
    positions,
    velocities,
    step: (pinch: number) =>
      step(
        count,
        posPtr,
        velPtr,
        treePtr,
        dustPtr,
        stiffPtr,
        pinch,
        gatherK,
        scatterK,
        damping,
        brown,
        swirl,
        orbit
      ),
  };
};

const createJsPhysics = (
  count: number,
  targetTree: Float32Array,
  targetDust: Float32Array,
  seeds: Float32Array,
  constants: typeof PHYSICS_CONSTANTS
): ParticlePhysics => {
  const positions = Float32Array.from(targetDust);
  const velocities = new Float32Array(count * 3);
  const stiffness = new Float32Array(count);
  for (let i = 0; i < count; i++) stiffness[i] = 0.7 + 0.6 * seeds[i];

  const { gatherK, scatterK, damping, brown, swirl, orbit } = constants;

  return {
    count,
    backend: 'js',
    positions,
    velocities,
    step(pinch: number) {
      const free = 1 - pinch;
      const gk = gatherK * pinch;
      const sk = scatterK * free;
      const drifting = free > 0.01;
      const drift = drifting ? brown * free : 0;
      const swirlK = swirl * pinch;
      const orbitK = orbit * free;
      let maxSpeedSq = 0;

      for (let i = 0; i < count; i++) {
        const i3 = i * 3;
        const x = positions[i3];
        const y = positions[i3 + 1];
        const z = positions[i3 + 2];
        const k = stiffness[i];

        let vx = velocities[i3];
        let vy = velocities[i3 + 1];
        let vz = velocities[i3 + 2];

        if (gk > 0) {
          const kTree = gk * k;
          const dtx = targetTree[i3] - x;
          const dty = targetTree[i3 + 1] - y;
          const dtz = targetTree[i3 + 2] - z;
          vx += dtx * kTree;
          vy += dty * kTree;
          vz += dtz * kTree;
          vx -= dtz * swirlK;
          vz += dtx * swirlK;
        }

        if (sk > 0) {
          const kDust = sk * k;
          vx += (targetDust[i3] - x) * kDust;
          vy += (targetDust[i3 + 1] - y) * kDust;
          vz += (targetDust[i3 + 2] - z) * kDust;
        }

        if (drifting) {
          vx += (Math.random() - 0.5) * drift;
          vy += (Math.random() - 0.5) * drift;
          vz += (Math.random() - 0.5) * drift;
          vx -= z * orbitK;
          vz += x * orbitK;
        }

        vx *= damping;
        vy *= damping;
        vz *= damping;

        velocities[i3] = vx;
        velocities[i3 + 1] = vy;
        velocities[i3 + 2] = vz;

        positions[i3] = x + vx;
        positions[i3 + 1] = y + vy;
        positions[i3 + 2] = z + vz;

        const speedSq = vx * vx + vy * vy + vz * vz;
        if (speedSq > maxSpeedSq) maxSpeedSq = speedSq;
      }

      return maxSpeedSq;
    },
  };
};

export const createParticlePhysics = (
  count: number,
  targetTree: Float32Array,
  targetDust: Float32Array,
  seeds: Float32Array,
  constants: typeof PHYSICS_CONSTANTS = PHYSICS_CONSTANTS
): ParticlePhysics =>
  createWasmPhysics(count, targetTree, targetDust, seeds, constants) ??
  createJsPhysics(count, targetTree, targetDust, seeds, constants);
