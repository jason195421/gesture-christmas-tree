// Particle physics kernel (AssemblyScript -> WebAssembly).
//
// Why WebAssembly: this loop runs every animation frame over 5000 particles.
// In JS each iteration pays for double-precision temporaries, Float32Array
// bounds checks and three Math.random() calls. Here everything is a plain f32
// load / arithmetic / store, the RNG is an inline xorshift32, and the buffers
// live in WASM linear memory so the renderer reads them with zero copies.
//
// The formulas are identical to the original JS implementation; only the
// constant factors change.

let rngState: u32 = 0x9e3779b9;

export function seedRandom(seed: u32): void {
  rngState = seed | 1;
}

/** Bump allocator for the particle buffers. Call before creating typed-array views. */
let heapTop: usize = __heap_base;

export function alloc(bytes: usize): usize {
  const ptr = heapTop;
  heapTop += bytes;
  const needed = <i32>((heapTop + 0xffff) >>> 16);
  const pages = memory.size();
  if (needed > pages) memory.grow(needed - pages);
  return ptr;
}

@inline
function rand(): f32 {
  let x: u32 = rngState;
  x ^= x << 13;
  x ^= x >> 17;
  x ^= x << 5;
  rngState = x;
  // 24 bits of mantissa -> [-0.5, 0.5)
  const u: f32 = <f32>(x >>> 8);
  return u / <f32>16777216.0 - <f32>0.5;
}

/**
 * Advances every particle by one frame.
 *
 * Returns the largest per-particle speed squared, which lets the caller skip
 * frames once the system has settled (nothing visible would change).
 */
export function step(
  count: i32,
  posPtr: usize,
  velPtr: usize,
  treePtr: usize,
  dustPtr: usize,
  stiffPtr: usize,
  pinch: f32,
  gatherK: f32,
  scatterK: f32,
  damping: f32,
  brown: f32,
  swirl: f32,
  orbit: f32
): f32 {
  const free: f32 = <f32>1.0 - pinch;
  const gk: f32 = gatherK * pinch;
  const sk: f32 = scatterK * free;
  const drifting: bool = free > <f32>0.01;
  const drift: f32 = drifting ? brown * free : <f32>0.0;
  const swirlK: f32 = swirl * pinch;
  const orbitK: f32 = orbit * free;

  let maxSpeedSq: f32 = 0.0;

  for (let i: i32 = 0; i < count; i++) {
    const i3: usize = (<usize>i * 3) << 2;
    const p: usize = posPtr + i3;
    const v: usize = velPtr + i3;

    const x: f32 = load<f32>(p);
    const y: f32 = load<f32>(p + 4);
    const z: f32 = load<f32>(p + 8);

    const stiffness: f32 = load<f32>(stiffPtr + (<usize>i << 2));

    let vx: f32 = load<f32>(v);
    let vy: f32 = load<f32>(v + 4);
    let vz: f32 = load<f32>(v + 8);

    if (gk > 0.0) {
      const kTree: f32 = gk * stiffness;
      const t: usize = treePtr + i3;
      const dtx: f32 = load<f32>(t) - x;
      const dty: f32 = load<f32>(t + 4) - y;
      const dtz: f32 = load<f32>(t + 8) - z;
      vx += dtx * kTree;
      vy += dty * kTree;
      vz += dtz * kTree;
      // Light vortex so particles spiral into place.
      vx -= dtz * swirlK;
      vz += dtx * swirlK;
    }

    if (sk > 0.0) {
      const kDust: f32 = sk * stiffness;
      const d: usize = dustPtr + i3;
      vx += (load<f32>(d) - x) * kDust;
      vy += (load<f32>(d + 4) - y) * kDust;
      vz += (load<f32>(d + 8) - z) * kDust;
    }

    if (drifting) {
      if (drift > 0.0) {
        vx += rand() * drift;
        vy += rand() * drift;
        vz += rand() * drift;
      }
      // Slow orbital drift turns the dust cloud into a rotating galaxy.
      vx -= z * orbitK;
      vz += x * orbitK;
    }

    vx *= damping;
    vy *= damping;
    vz *= damping;

    store<f32>(v, vx);
    store<f32>(v + 4, vy);
    store<f32>(v + 8, vz);

    store<f32>(p, x + vx);
    store<f32>(p + 4, y + vy);
    store<f32>(p + 8, z + vz);

    const speedSq: f32 = vx * vx + vy * vy + vz * vz;
    if (speedSq > maxSpeedSq) maxSpeedSq = speedSq;
  }

  return maxSpeedSq;
}
