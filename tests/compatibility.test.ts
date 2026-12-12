import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { cameraErrorMessage, HandTrackingSession } from '../components/handTracking';
import { HandGestureDetector } from '../components/gestureClassifier';
import { createParticlePhysics } from '../components/particlePhysics';
import { advanceHandTrackingCdn, HANDS_CDN_ROOTS, handTrackingAssetUrl } from '../components/handTrackingAssets';
import type { Landmark } from '../types';

const deferred = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };

class FakeVideo extends EventTarget {
  muted = false;
  defaultMuted = false;
  autoplay = false;
  playsInline = false;
  paused = true;
  srcObject: unknown = null;
  readyState = 2;
  videoWidth = 480;
  videoHeight = 640;
  currentTime = 1;
  playError: Error | null = null;
  setAttribute() {}
  async play() { if (this.playError) throw this.playError; this.paused = false; }
  pause() { this.paused = true; this.dispatchEvent(new Event('pause')); }
}

let cleanup = () => {};
afterEach(() => { cleanup(); cleanup = () => {}; });

const setup = (getUserMedia?: (constraints: MediaStreamConstraints) => Promise<unknown>) => {
  const descriptors = new Map(['window', 'document', 'navigator', 'requestAnimationFrame', 'cancelAnimationFrame'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const track = Object.assign(new EventTarget(), { stops: 0, stop() { this.stops++; } });
  const stream = { getTracks: () => [track], getVideoTracks: () => [track] };
  const models: FakeHands[] = [];
  class FakeHands {
    closed = 0;
    sends = 0;
    result: ((results: any) => void) | null = null;
    initialization = Promise.resolve();
    sending = Promise.resolve();
    constructor() { models.push(this); }
    setOptions() {}
    onResults(callback: (results: any) => void) { this.result = callback; }
    initialize() { return this.initialization; }
    send() { this.sends++; return this.sending; }
    async close() { this.closed++; }
  }
  const win = Object.assign(new EventTarget(), { isSecureContext: true, setTimeout, clearTimeout, Hands: FakeHands });
  const doc = Object.assign(new EventTarget(), { hidden: false });
  let frameId = 0;
  const frames = new Map<number, () => void>();
  const globals = {
    window: win, document: doc,
    navigator: { mediaDevices: { getUserMedia: getUserMedia ?? (async () => stream) } },
    requestAnimationFrame: (callback: () => void) => { frames.set(++frameId, callback); return frameId; },
    cancelAnimationFrame: (id: number) => frames.delete(id),
  };
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  const video = new FakeVideo();
  const states: { status: string; message?: string }[] = [];
  const session = new HandTrackingSession(video as unknown as HTMLVideoElement, {
    lowPower: true, onResults: () => {}, onState: (status, message) => states.push({ status, message }),
  });
  cleanup = () => {
    session.dispose();
    for (const [key, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  };
  return { session, video, states, track, stream, models, win, doc, frames };
};

test('camera starts on demand with inline muted playback and can be stopped', async () => {
  const s = setup();
  assert.equal(s.states.length, 0);
  await s.session.start();
  assert.equal(s.states.at(-1)?.status, 'ACTIVE');
  assert.equal(s.video.playsInline, true);
  assert.equal(s.video.muted, true);
  assert.equal(s.frames.size, 1);
  s.session.stop();
  await flush();
  assert.equal(s.video.srcObject, null);
  assert.equal(s.track.stops, 1);
  assert.equal(s.models[0].closed, 1);
  assert.equal(s.frames.size, 0);
});

test('camera constraints fall back without requiring a front camera', async () => {
  const calls: MediaStreamConstraints[] = [];
  const s = setup(async constraints => {
    calls.push(constraints);
    if (calls.length === 1) throw new DOMException('unsupported', 'OverconstrainedError');
    return s.stream;
  });
  await s.session.start();
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1], { audio: false, video: true });
  assert.equal(s.states.at(-1)?.status, 'ACTIVE');
});

test('permission rejection reports an actionable error without a constraint retry', async () => {
  let calls = 0;
  const s = setup(async () => { calls++; throw new DOMException('denied', 'NotAllowedError'); });
  await s.session.start();
  assert.equal(calls, 1);
  assert.equal(s.states.at(-1)?.status, 'ERROR');
  assert.match(s.states.at(-1)!.message!, /网站设置/);
});

test('cancelling while permission is pending releases a late stream', async () => {
  const permission = deferred<unknown>();
  const s = setup(() => permission.promise);
  const starting = s.session.start();
  s.session.stop();
  permission.resolve(s.stream);
  await starting;
  assert.equal(s.track.stops, 1);
  assert.equal(s.video.srcObject, null);
  assert.equal(s.models.length, 0);
  assert.equal(s.states.some(state => state.status === 'ACTIVE'), false);
});

test('leaving the page while permission is pending also cancels capture', async () => {
  const permission = deferred<unknown>();
  const s = setup(() => permission.promise);
  const starting = s.session.start();
  s.win.dispatchEvent(new Event('pagehide'));
  permission.resolve(s.stream);
  await starting;
  assert.equal(s.track.stops, 1);
  assert.equal(s.models.length, 0);
  assert.equal(s.states.at(-1)?.status, 'PAUSED');
});

test('a stream granted in the background waits until visible before inference', async () => {
  const permission = deferred<unknown>();
  const s = setup(() => permission.promise);
  const starting = s.session.start();
  s.doc.hidden = true;
  permission.resolve(s.stream);
  await starting;
  assert.equal(s.states.at(-1)?.status, 'PAUSED');
  assert.equal(s.models.length, 0);
  assert.equal(s.frames.size, 0);
  s.doc.hidden = false;
  s.doc.dispatchEvent(new Event('visibilitychange'));
  await flush();
  assert.equal(s.states.at(-1)?.status, 'ACTIVE');
});

test('cancelling model startup waits for initialization before closing the graph', async () => {
  const initialization = deferred<void>();
  const s = setup();
  s.win.Hands = class extends s.win.Hands {
    constructor() { super(); this.initialization = initialization.promise; }
  };
  const starting = s.session.start();
  await flush();
  assert.equal(s.models.length, 1);
  s.session.stop();
  assert.equal(s.models[0].closed, 0);
  initialization.resolve();
  await starting;
  await flush();
  assert.equal(s.models[0].closed, 1);
  assert.equal(s.states.some(state => state.status === 'ACTIVE'), false);
  assert.equal(s.frames.size, 0);
});

test('rapid resumes during model startup keep a single inference loop', async () => {
  const initialization = deferred<void>();
  const s = setup();
  s.win.Hands = class extends s.win.Hands {
    constructor() { super(); this.initialization = initialization.promise; }
  };
  const starting = s.session.start();
  await flush();
  await s.session.resume();
  await s.session.resume();
  initialization.resolve();
  await starting;
  assert.equal(s.models.length, 1);
  assert.equal(s.frames.size, 1);
});

test('iOS autoplay rejection offers resume and reuses the existing stream', async () => {
  let requests = 0;
  const s = setup(async () => { requests++; return s.stream; });
  s.video.playError = new DOMException('blocked', 'NotAllowedError');
  await s.session.start();
  assert.equal(s.states.at(-1)?.status, 'PAUSED');
  s.video.playError = null;
  await s.session.resume();
  assert.equal(requests, 1);
  assert.equal(s.states.at(-1)?.status, 'ACTIVE');
});

test('backgrounding pauses inference; returning resumes; pagehide releases the camera', async () => {
  const s = setup();
  await s.session.start();
  s.doc.hidden = true;
  s.doc.dispatchEvent(new Event('visibilitychange'));
  assert.equal(s.frames.size, 0);
  assert.equal(s.states.at(-1)?.status, 'PAUSED');
  s.doc.hidden = false;
  s.doc.dispatchEvent(new Event('visibilitychange'));
  await flush();
  assert.equal(s.states.at(-1)?.status, 'ACTIVE');
  assert.equal(s.frames.size, 1);
  s.win.dispatchEvent(new Event('pagehide'));
  assert.equal(s.track.stops, 1);
  assert.equal(s.video.srcObject, null);
});

test('stream interruptions release resources and permit a retry', async () => {
  const s = setup();
  await s.session.start();
  s.track.dispatchEvent(new Event('ended'));
  assert.equal(s.states.at(-1)?.status, 'ERROR');
  assert.equal(s.frames.size, 0);
  assert.equal(s.video.srcObject, null);
  await s.session.start();
  assert.equal(s.states.at(-1)?.status, 'ACTIVE');
});

test('inference never closes the graph before an in-flight send finishes', async () => {
  const s = setup();
  await s.session.start();
  const sending = deferred<void>();
  s.models[0].sending = sending.promise;
  const callback = [...s.frames.values()][0];
  s.frames.clear();
  callback();
  assert.equal(s.models[0].sends, 1);
  s.session.stop();
  await flush();
  assert.equal(s.models[0].closed, 0);
  sending.resolve();
  await flush();
  assert.equal(s.models[0].closed, 1);
  assert.equal(s.frames.size, 0);
});

test('insecure contexts report HTTPS requirements before requesting permission', async () => {
  const s = setup(async () => { throw new Error('permission must not be requested'); });
  s.win.isSecureContext = false;
  await s.session.start();
  assert.match(s.states.at(-1)!.message!, /HTTPS/);
});

test('camera errors distinguish missing and busy devices', () => {
  assert.match(cameraErrorMessage(new DOMException('', 'NotFoundError')), /未找到/);
  assert.match(cameraErrorMessage(new DOMException('', 'NotReadableError')), /占用/);
});

test('CDN failover keeps every runtime asset on the same pinned package version', () => {
  for (const root of HANDS_CDN_ROOTS) {
    for (const file of ['hands.js', 'hands.binarypb', 'hands_solution_packed_assets.data', 'hands_solution_wasm_bin.wasm', 'hand_landmark_lite.tflite']) {
      assert.equal(handTrackingAssetUrl(file), `${root}${file}`);
      // Mirrors use different path layouts (npmmirror uses /pkg/version/files/,
      // jsdmirror uses /npm/pkg@version/), so assert the pinned package and
      // version without assuming a particular CDN's URL shape.
      assert.match(handTrackingAssetUrl(file), /@mediapipe\/hands\/?@?0\.4\.1675469240\//);
    }
    advanceHandTrackingCdn();
  }
});

test('hand scores are invariant across negotiated camera aspect ratios', () => {
  const points: Landmark[] = Array.from({ length: 21 }, (_, i) => ({ x: 0.3 + (i % 5) * 0.05, y: 0.2 + i * 0.02, z: 0 }));
  const baseline = new HandGestureDetector().update(points, 1)!;
  for (const aspect of [3 / 4, 4 / 3, 16 / 9]) {
    const scaled = points.map(p => ({ ...p, x: p.x / aspect }));
    const actual = new HandGestureDetector().update(scaled, aspect)!;
    for (const key of Object.keys(baseline.scores) as (keyof typeof baseline.scores)[]) {
      assert.ok(Math.abs(actual.scores[key] - baseline.scores[key]) < 1e-10);
    }
  }
});

test('WASM failure falls back to finite particle motion and converges on the tree', () => {
  const originalWasm = globalThis.WebAssembly;
  const originalWarn = console.warn;
  try {
    Object.defineProperty(globalThis, 'WebAssembly', { value: undefined, configurable: true, writable: true });
    console.warn = () => {};
    const tree = new Float32Array([1, 2, 3, -3, 4, -5]);
    const dust = new Float32Array([12, -10, 9, -8, -12, 15]);
    const physics = createParticlePhysics(2, tree, dust, new Float32Array([0.2, 0.8]));
    const buffer = physics.positions;
    assert.deepEqual(physics.positions, dust);
    for (let i = 0; i < 350; i++) assert.ok(Number.isFinite(physics.step(1)));
    assert.equal(physics.positions, buffer);
    for (let i = 0; i < tree.length; i++) assert.ok(Math.abs(physics.positions[i] - tree[i]) < 0.001);
    for (let i = 0; i < 30; i++) physics.step(0);
    assert.ok(physics.positions.every(Number.isFinite));
    assert.ok(Math.abs(physics.positions[0] - tree[0]) > 1);
  } finally {
    Object.defineProperty(globalThis, 'WebAssembly', { value: originalWasm, configurable: true, writable: true });
    console.warn = originalWarn;
  }
});
