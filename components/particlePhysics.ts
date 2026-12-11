import { PARTICLE_PHYSICS_WASM_BASE64 } from './particlePhysics.wasm';

/**
 * Per-frame particle physics.
 *
 * The hot loop lives in WebAssembly (see wasm/particle-physics.ts). The buffers
 * are allocated inside the WASM linear memory, so the renderer reads the
 * positions straight out of that memory: no copies per frame, no GC pressure.
 * A JavaScript fallback keeps the scene available if this module cannot load.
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
const instantiate = (): WebAssembly.Exports => {
  const module = new WebAssembly.Module(decodeBase64(PARTICLE_PHYSICS_WASM_BASE64));
  return new WebAssembly.Instance(module, {}).exports;
};

export const createParticlePhysics = (
  count: number,
  targetTree: Float32Array,
  targetDust: Float32Array,
  seeds: Float32Array,
  constants: typeof PHYSICS_CONSTANTS = PHYSICS_CONSTANTS
): ParticlePhysics => {
  try {
    return createWasmPhysics(count, targetTree, targetDust, seeds, constants);
  } catch (error) {
    console.warn('Using JavaScript particle physics', error);
    return createJavaScriptPhysics(count, targetTree, targetDust, seeds, constants);
  }
};

const createWasmPhysics = (
  count: number,
  targetTree: Float32Array,
  targetDust: Float32Array,
  seeds: Float32Array,
  constants: typeof PHYSICS_CONSTANTS
): ParticlePhysics => {
  const wasm = instantiate();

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

const createJavaScriptPhysics = (
  count: number,
  targetTree: Float32Array,
  targetDust: Float32Array,
  seeds: Float32Array,
  { gatherK, scatterK, damping, brown, swirl, orbit }: typeof PHYSICS_CONSTANTS
): ParticlePhysics => {
  const positions = new Float32Array(targetDust);
  const velocities = new Float32Array(count * 3);
  const tree = new Float32Array(targetTree);
  const dust = new Float32Array(targetDust);
  const stiffness = Float32Array.from(seeds, seed => 0.7 + 0.6 * seed);
  return {
    count, positions, velocities,
    step(pinch) {
      const free = 1 - pinch;
      let maxSpeedSq = 0;
      for (let i = 0; i < count; i++) {
        const j = i * 3;
        const x = positions[j], y = positions[j + 1], z = positions[j + 2];
        const kTree = gatherK * pinch * stiffness[i];
        const kDust = scatterK * free * stiffness[i];
        let vx = velocities[j] + (tree[j] - x) * kTree + (dust[j] - x) * kDust - (tree[j + 2] - z) * swirl * pinch;
        let vy = velocities[j + 1] + (tree[j + 1] - y) * kTree + (dust[j + 1] - y) * kDust;
        let vz = velocities[j + 2] + (tree[j + 2] - z) * kTree + (dust[j + 2] - z) * kDust + (tree[j] - x) * swirl * pinch;
        if (free > 0.01) {
          vx += (Math.random() - 0.5) * brown * free - z * orbit * free;
          vy += (Math.random() - 0.5) * brown * free;
          vz += (Math.random() - 0.5) * brown * free + x * orbit * free;
        }
        vx *= damping; vy *= damping; vz *= damping;
        velocities[j] = vx; velocities[j + 1] = vy; velocities[j + 2] = vz;
        positions[j] = x + vx; positions[j + 1] = y + vy; positions[j + 2] = z + vz;
        maxSpeedSq = Math.max(maxSpeedSq, vx * vx + vy * vy + vz * vz);
      }
      return maxSpeedSq;
    },
  };
};
