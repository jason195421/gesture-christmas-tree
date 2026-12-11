import { Landmark } from '../types';

export type GestureName = 'NONE' | 'FIST' | 'OPEN' | 'ONE' | 'TWO' | 'THREE';

export interface FingerScores {
  thumb: number;
  index: number;
  middle: number;
  ring: number;
  pinky: number;
}

export interface GestureResult {
  gesture: GestureName;
  confidence: number;
  scores: FingerScores;
  palm: { x: number; y: number };
  palmSize: number;
}

const clamp = (v: number, min = 0, max = 1) => Math.max(min, Math.min(max, v));

/**
 * MediaPipe normalises each axis independently. Use the actual video aspect
 * ratio because mobile browsers may negotiate portrait or widescreen streams.
 */
const distance = (a: Landmark, b: Landmark, aspect: number) =>
  Math.hypot((a.x - b.x) * aspect, a.y - b.y);

/**
 * Cosine of the angle at joint b. Returns ~1 for a straight chain,
 * ~0 for a 90 degree bend and negative when folded back.
 */
const jointCos = (a: Landmark, b: Landmark, c: Landmark, aspect: number) => {
  const v1x = (b.x - a.x) * aspect;
  const v1y = b.y - a.y;
  const v2x = (c.x - b.x) * aspect;
  const v2y = c.y - b.y;
  const denom = Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y);
  return denom < 1e-6 ? 0 : (v1x * v2x + v1y * v2y) / denom;
};

const FINGER_JOINTS = [
  { key: 'index' as const, mcp: 5, pip: 6, dip: 7, tip: 8 },
  { key: 'middle' as const, mcp: 9, pip: 10, dip: 11, tip: 12 },
  { key: 'ring' as const, mcp: 13, pip: 14, dip: 15, tip: 16 },
  { key: 'pinky' as const, mcp: 17, pip: 18, dip: 19, tip: 20 },
];

/**
 * Per-finger extension score in [0, 1].
 *
 * The old implementation compared tip.y with palm.y, which breaks as soon as
 * the hand is rotated or moves closer to the camera. Here we use:
 *   1. tip-to-MCP reach normalised by palm size (scale invariant, rotation invariant)
 *   2. straightness of both finger joints (separates a bent finger from a
 *      sideways-pointing but straight finger)
 */
const computeRawScores = (lm: Landmark[], aspect: number) => {
  const wrist = lm[0];
  const palmSize = Math.max(distance(wrist, lm[9], aspect), 1e-4);

  const scores: number[] = [];

  for (const finger of FINGER_JOINTS) {
    const mcp = lm[finger.mcp];
    const pip = lm[finger.pip];
    const dip = lm[finger.dip];
    const tip = lm[finger.tip];

    // An extended finger reaches ~1.0-1.2 palm lengths from its MCP;
    // a curled one only ~0.3-0.5. The old 0.95..1.70 window was far too wide.
    const reach = clamp((distance(tip, mcp, aspect) / palmSize - 0.55) / 0.45);
    const straight = clamp(
      (jointCos(mcp, pip, dip, aspect) + jointCos(pip, dip, tip, aspect)) / 2
    );

    scores.push(clamp(reach * 0.7 + straight * 0.3));
  }

  // The thumb lives on a different axis. Measure how far it spreads away
  // from the pinky MCP, relative to the size of the palm.
  const pinkyMcp = lm[17];
  const thumbTipSpread = distance(lm[4], pinkyMcp, aspect) / palmSize;
  const spreadScore = clamp((thumbTipSpread - 1.15) / 0.85);
  const tipBeyondIp =
    (distance(lm[4], pinkyMcp, aspect) - distance(lm[3], pinkyMcp, aspect)) / palmSize;
  const relativeScore = clamp(tipBeyondIp * 1.8 + 0.4);
  const thumb = clamp(spreadScore * 0.65 + relativeScore * 0.35);

  // Palm centre from wrist + the four MCPs: stable while fingers move.
  const palm = {
    x: (wrist.x + lm[5].x + lm[9].x + lm[13].x + lm[17].x) / 5,
    y: (wrist.y + lm[5].y + lm[9].y + lm[13].y + lm[17].y) / 5,
  };

  return { scores: [thumb, ...scores], palm, palmSize };
};

const HIGH = 0.6;
const LOW = 0.4;
const isHigh = (v: number) => v >= HIGH;
const isLow = (v: number) => v <= LOW;

/** [thumb, index, middle, ring, pinky] */
const classify = (s: number[]): GestureName => {
  const [t, i, m, r, p] = s;

  if (isLow(i) && isLow(m) && isLow(r) && isLow(p)) return 'FIST';

  if (isHigh(i) && isHigh(m) && isHigh(r) && isHigh(p)) return 'OPEN';

  if (
    isLow(t) &&
    isHigh(i) &&
    isLow(m) &&
    isLow(r) &&
    isLow(p)
  )
    return 'ONE';

  if (
    isLow(t) &&
    isHigh(i) &&
    isHigh(m) &&
    isLow(r) &&
    isLow(p)
  )
    return 'TWO';

  if (
    isLow(t) &&
    isHigh(i) &&
    isHigh(m) &&
    isHigh(r) &&
    isLow(p)
  )
    return 'THREE';

  // 🤟 is anatomically thumb + index + pinky, not three upright fingers.
  // Accept both so the emoji in the instructions matches real usage.
  if (
    isHigh(t) &&
    isHigh(i) &&
    isLow(m) &&
    isLow(r) &&
    isHigh(p)
  )
    return 'THREE';

  return 'NONE';
};

// A gesture may have more than one valid finger pattern (e.g. THREE above).
const TARGETS: Record<GestureName, number[][]> = {
  FIST: [[0.35, 0, 0, 0, 0]],
  OPEN: [[0.75, 1, 1, 1, 1]],
  ONE: [[0, 1, 0, 0, 0]],
  TWO: [[0, 1, 1, 0, 0]],
  THREE: [
    [0, 1, 1, 1, 0],
    [1, 1, 0, 0, 1],
  ],
  NONE: [[0.5, 0.5, 0.5, 0.5, 0.5]],
};

export const GESTURE_LABELS: Record<GestureName, { icon: string; label: string }> = {
  NONE: { icon: '🤔', label: '未识别 / 过渡中' },
  FIST: { icon: '✊', label: '握拳 · 聚合 / 旋转' },
  OPEN: { icon: '🖐️', label: '张开 · 星尘散开' },
  ONE: { icon: '☝️', label: '1 根手指 · 切换主题' },
  TWO: { icon: '✌️', label: '2 根手指 · 飘雪开关' },
  THREE: { icon: '🤟', label: '3 根手指 · 烟花' },
};

/**
 * Temporal filter: exponentially smooths finger scores and palm position,
 * then requires a stable run of frames before committing to a new gesture.
 * Switching away from the current gesture needs more frames than staying,
 * which removes the flicker between e.g. ONE and TWO.
 */
export class HandGestureDetector {
  private scores: number[] | null = null;
  private palm: { x: number; y: number } | null = null;
  private candidate: GestureName = 'NONE';
  private candidateFrames = 0;
  private current: GestureName = 'NONE';

  get gesture() {
    return this.current;
  }

  reset() {
    this.scores = null;
    this.palm = null;
    this.candidate = 'NONE';
    this.candidateFrames = 0;
    this.current = 'NONE';
  }

  update(landmarks?: Landmark[] | null, aspect = 4 / 3): GestureResult | null {
    if (!landmarks || landmarks.length < 21) return null;

    const raw = computeRawScores(landmarks, Number.isFinite(aspect) && aspect > 0 ? aspect : 4 / 3);

    if (!this.scores) {
      this.scores = [...raw.scores];
      this.palm = { ...raw.palm };
    } else {
      for (let i = 0; i < 5; i++) {
        this.scores[i] += (raw.scores[i] - this.scores[i]) * 0.4;
      }
      this.palm!.x += (raw.palm.x - this.palm!.x) * 0.4;
      this.palm!.y += (raw.palm.y - this.palm!.y) * 0.4;
    }

    const detected = classify(this.scores);

    if (detected === this.candidate) {
      this.candidateFrames++;
    } else {
      this.candidate = detected;
      this.candidateFrames = 1;
    }

    const required = detected === this.current ? 2 : 5;
    if (this.candidateFrames >= required) {
      this.current = detected;
    }

    const deviation = Math.min(
      ...TARGETS[this.current].map(
        (targets) =>
          this.scores!.reduce(
            (sum, v, i) => sum + Math.abs(v - targets[i]),
            0
          ) / 5
      )
    );

    const scores: FingerScores = {
      thumb: this.scores[0],
      index: this.scores[1],
      middle: this.scores[2],
      ring: this.scores[3],
      pinky: this.scores[4],
    };

    return {
      gesture: this.current,
      confidence: clamp(1 - deviation),
      scores,
      palm: { ...this.palm! },
      palmSize: raw.palmSize,
    };
  }
}
