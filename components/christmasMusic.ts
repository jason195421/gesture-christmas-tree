/**
 * Christmas music synthesised with the Web Audio API.
 *
 * Why synthesis instead of an audio file: Jingle Bells is public domain, and
 * generating it locally means no CDN dependency (a problem on mainland
 * networks), no binary asset in the repo, no autoplay surprise from a remote
 * request, and instant playback even offline.
 *
 * AudioContext creation is deferred to a user gesture to satisfy browser
 * autoplay policies.
 */

export type MusicEventKind = 'melody' | 'bass' | 'bell';

export interface MusicEvent {
  beat: number;
  /** Ignored for bell events. */
  midi: number;
  length: number;
  kind: MusicEventKind;
  gain: number;
}

const BPM = 132;
const SECONDS_PER_BEAT = 60 / BPM;
export const LOOP_BEATS = 30;

/** Jingle Bells (public domain), C major, in 3/4. [MIDI note, beats]. */
const MELODY: [number, number][] = [
  [76, 1], [76, 1], [76, 2],
  [76, 1], [76, 1], [76, 2],
  [76, 1], [79, 1], [72, 1.5], [74, 0.5],
  [76, 5],
  [77, 1], [77, 1], [77, 1.5], [77, 0.5],
  [77, 1], [76, 1], [76, 1], [76, 0.5], [76, 0.5],
  [76, 1], [74, 1], [74, 1], [76, 1],
  [74, 2], [79, 1],
];

/** One chord root per three-beat bar, repeated over the loop. */
const BASS_ROOTS = [48, 48, 48, 48, 48, 53, 48, 55, 55, 48];

export const buildMusicEvents = (): MusicEvent[] => {
  const events: MusicEvent[] = [];

  let beat = 0;
  for (const [midi, length] of MELODY) {
    events.push({ beat, midi, length, kind: 'melody', gain: 0.9 });
    beat += length;
  }

  for (let bar = 0; bar < LOOP_BEATS / 3; bar++) {
    const start = bar * 3;
    const root = BASS_ROOTS[bar % BASS_ROOTS.length];
    events.push({ beat: start, midi: root, length: 1.5, kind: 'bass', gain: 0.5 });
    events.push({ beat: start + 1.5, midi: root + 7, length: 1.5, kind: 'bass', gain: 0.35 });
  }

  // Sleigh bells on every half beat, alternating accent.
  for (let b = 0; b < LOOP_BEATS; b += 0.5) {
    events.push({ beat: b, midi: 0, length: 0.2, kind: 'bell', gain: b % 1 === 0 ? 0.5 : 0.3 });
  }

  return events.sort((a, b) => a.beat - b.beat);
};

export const MUSIC_EVENTS = buildMusicEvents();

export const midiToFrequency = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

const makeNoise = (ctx: AudioContext) => {
  const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.2), ctx.sampleRate);
  const channel = buffer.getChannelData(0);
  for (let i = 0; i < channel.length; i++) channel[i] = Math.random() * 2 - 1;
  return buffer;
};

export class ChristmasMusic {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private timer: number | null = null;
  private scheduledUntil = 0;
  private playing = false;

  get isPlaying() {
    return this.playing;
  }

  /** Called on page load and again from the first user gesture if blocked. */
  async play() {
    if (this.playing) return;

    const Ctor: typeof AudioContext | undefined =
      window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) throw new Error('当前浏览器不支持音频播放。');

    if (!this.ctx) {
      this.ctx = new Ctor();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.32;
      this.master.connect(this.ctx.destination);
      this.noise = makeNoise(this.ctx);
    }

    // A blocked autoplay attempt can leave resume() pending indefinitely.
    // Bound it and verify the state so the caller can arm a gesture fallback
    // and retry cleanly.
    let timeout: number | undefined;
    try {
      await Promise.race([
        this.ctx.resume(),
        new Promise<never>((_, reject) => {
          timeout = window.setTimeout(() => reject(new Error('AUTOPLAY_BLOCKED')), 1200);
        }),
      ]);
    } finally {
      if (timeout !== undefined) window.clearTimeout(timeout);
    }
    if (this.ctx.state !== 'running') throw new Error('AUTOPLAY_BLOCKED');

    this.playing = true;
    if (this.scheduledUntil <= this.ctx.currentTime + 0.05) {
      this.scheduledUntil = this.ctx.currentTime + 0.08;
    }
    this.scheduleAhead();
    this.timer = window.setInterval(() => this.scheduleAhead(), 250);
  }

  pause() {
    if (!this.playing) return;
    this.playing = false;
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
    // Suspending freezes the audio clock, so already-scheduled notes continue
    // from exactly the same point when the context is resumed.
    void this.ctx?.suspend();
  }

  /** Silence while the tab is hidden, without changing the button state. */
  suspendForBackground() {
    if (this.playing) void this.ctx?.suspend();
  }

  resumeFromBackground() {
    if (this.playing) void this.ctx?.resume();
  }

  dispose() {
    this.pause();
    void this.ctx?.close();
    this.ctx = null;
    this.master = null;
    this.noise = null;
  }

  private scheduleAhead() {
    const ctx = this.ctx;
    if (!ctx || !this.playing) return;
    // Keep ~1.5s of audio queued; the timer refills it before it runs out.
    while (this.scheduledUntil < ctx.currentTime + 1.5) {
      this.scheduleLoop(this.scheduledUntil);
    }
  }

  private scheduleLoop(start: number) {
    for (const event of MUSIC_EVENTS) {
      this.scheduleEvent(event, start + event.beat * SECONDS_PER_BEAT);
    }
    this.scheduledUntil = start + LOOP_BEATS * SECONDS_PER_BEAT;
  }

  private scheduleEvent(event: MusicEvent, time: number) {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;

    const envelope = ctx.createGain();
    envelope.connect(master);
    const duration = event.length * SECONDS_PER_BEAT;

    if (event.kind === 'bell') {
      const source = ctx.createBufferSource();
      const filter = ctx.createBiquadFilter();
      filter.type = 'highpass';
      filter.frequency.value = 4200;
      source.buffer = this.noise;
      source.connect(filter);
      filter.connect(envelope);
      envelope.gain.setValueAtTime(0.0001, time);
      envelope.gain.exponentialRampToValueAtTime(0.035 * event.gain, time + 0.005);
      envelope.gain.exponentialRampToValueAtTime(0.0001, time + 0.09);
      source.start(time);
      source.stop(time + 0.12);
      return;
    }

    const oscillator = ctx.createOscillator();
    oscillator.type = event.kind === 'bass' ? 'sine' : 'triangle';
    oscillator.frequency.setValueAtTime(midiToFrequency(event.midi), time);
    oscillator.connect(envelope);

    envelope.gain.setValueAtTime(0.0001, time);
    envelope.gain.exponentialRampToValueAtTime(
      (event.kind === 'bass' ? 0.12 : 0.2) * event.gain,
      time + 0.015
    );
    envelope.gain.exponentialRampToValueAtTime(0.0001, time + Math.max(0.1, duration * 0.92));

    oscillator.start(time);
    oscillator.stop(time + duration + 0.05);
  }
}
