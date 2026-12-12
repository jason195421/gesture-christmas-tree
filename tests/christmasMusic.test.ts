import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import {
  ChristmasMusic,
  LOOP_BEATS,
  MUSIC_EVENTS,
  midiToFrequency,
} from '../components/christmasMusic';

let cleanup = () => {};
afterEach(() => {
  cleanup();
  cleanup = () => {};
});

test('music loop contains melody, bass and sleigh bells in time order', () => {
  assert.equal(LOOP_BEATS, 30);
  assert.ok(MUSIC_EVENTS.length > 80);

  for (let i = 1; i < MUSIC_EVENTS.length; i++) {
    assert.ok(MUSIC_EVENTS[i].beat >= MUSIC_EVENTS[i - 1].beat);
  }

  const melody = MUSIC_EVENTS.filter((event) => event.kind === 'melody');
  const bass = MUSIC_EVENTS.filter((event) => event.kind === 'bass');
  const bells = MUSIC_EVENTS.filter((event) => event.kind === 'bell');
  assert.ok(melody.length >= 20);
  assert.ok(bass.length === 20);
  assert.ok(bells.length === 60);
  assert.ok(melody.every((event) => event.midi >= 72 && event.midi <= 79));
  assert.ok(Math.abs(midiToFrequency(69) - 440) < 1e-9);
});

test('play, background suspend and pause reuse one AudioContext', async () => {
  const keys = ['window', 'AudioContext'];
  const saved = keys.map((key) => Object.getOwnPropertyDescriptor(globalThis, key));

  class Param {
    value = 0;
    setValueAtTime(value: number) { this.value = value; }
    exponentialRampToValueAtTime(value: number) { this.value = value; }
  }
  const node = () => ({
    connect() {},
    disconnect() {},
    start() {},
    stop() {},
    gain: new Param(),
    frequency: new Param(),
    type: '',
    buffer: null,
  });

  class FakeAudioContext {
    static instances = 0;
    static oscillators = 0;
    currentTime = 1;
    sampleRate = 44100;
    state = 'suspended';
    destination = {};
    constructor() { FakeAudioContext.instances++; }
    createGain() { return node(); }
    createOscillator() { FakeAudioContext.oscillators++; return node(); }
    createBiquadFilter() { return node(); }
    createBufferSource() { return node(); }
    createBuffer(_channels: number, length: number) {
      const data = new Float32Array(length);
      return { getChannelData: () => data };
    }
    async resume() { this.state = 'running'; }
    async suspend() { this.state = 'suspended'; }
    async close() { this.state = 'closed'; }
  }

  const win = Object.assign(new EventTarget(), {
    AudioContext: FakeAudioContext,
    setInterval,
    clearInterval,
    setTimeout,
    clearTimeout,
  });
  for (const [key, value] of Object.entries({ window: win, AudioContext: FakeAudioContext })) {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  cleanup = () => {
    saved.forEach((descriptor, i) => {
      if (descriptor) Object.defineProperty(globalThis, keys[i], descriptor);
      else Reflect.deleteProperty(globalThis, keys[i]);
    });
  };

  const music = new ChristmasMusic();
  assert.equal(music.isPlaying, false);

  await music.play();
  assert.equal(music.isPlaying, true);
  assert.equal(FakeAudioContext.instances, 1);
  assert.ok(FakeAudioContext.oscillators > 0, 'play schedules the first loop immediately');

  music.suspendForBackground();
  await Promise.resolve();
  assert.equal(music.isPlaying, true, 'background keeps the button state');

  music.resumeFromBackground();
  await Promise.resolve();

  music.pause();
  assert.equal(music.isPlaying, false);

  await music.play();
  assert.equal(FakeAudioContext.instances, 1, 'reused context after pause');

  music.dispose();
  assert.equal(music.isPlaying, false);

  // A browser that refuses autoplay is reported so the caller can arm a
  // first-gesture retry instead of waiting on a pending resume() forever.
  class BlockedContext extends FakeAudioContext {
    async resume() { this.state = 'suspended'; }
  }
  Object.defineProperty(win, 'AudioContext', { value: BlockedContext, configurable: true, writable: true });
  const blocked = new ChristmasMusic();
  await assert.rejects(() => blocked.play(), /AUTOPLAY_BLOCKED/);
  assert.equal(blocked.isPlaying, false);
  blocked.dispose();
});
