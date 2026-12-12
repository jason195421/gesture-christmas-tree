import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { Results } from '../types';
import { ChristmasMusic } from './christmasMusic';
import { CameraStatus, HandTrackingSession } from './handTracking';
import { preloadHandTrackingAssets } from './handTrackingAssets';
import {
  createParticlePhysics,
  ParticlePhysics,
  PHYSICS_CONSTANTS,
} from './particlePhysics';
import {
  FingerScores,
  GESTURE_LABELS,
  GestureName,
  GestureResult,
  HandGestureDetector,
} from './gestureClassifier';

const PARTICLE_COUNT = 5000;
const TREE_HEIGHT = 25;
const TREE_RADIUS = 10;

const THEMES = [
  { name: '经典圣诞', star: 0xffd700, snow: 0xffffff },
  { name: '冰雪奇缘', star: 0x87cefa, snow: 0xbfeeff },
  { name: '梦幻粉紫', star: 0xff69b4, snow: 0xffd9f5 },
];

// One shared surface style so every panel reads as the same family.
const PANEL_CLASS =
  'rounded-2xl border border-white/10 bg-black/55 backdrop-blur-md shadow-[0_10px_40px_rgba(0,0,0,0.5)]';
const SECTION_LABEL_CLASS =
  'text-[10px] uppercase tracking-[0.22em] text-gray-500';

const GESTURE_GUIDE: {
  icon: string;
  name: string;
  desc: string;
  gesture: GestureName;
}[] = [
  { icon: '✊', name: '握拳', desc: '聚合成树 · 移动旋转', gesture: 'FIST' },
  { icon: '🖐️', name: '张开', desc: '散开成星尘', gesture: 'OPEN' },
  { icon: '☝️', name: '1 根', desc: '切换主题', gesture: 'ONE' },
  { icon: '✌️', name: '2 根', desc: '飘雪开关', gesture: 'TWO' },
  { icon: '🤟', name: '3 根', desc: '绽放烟花', gesture: 'THREE' },
];

const clamp = (v: number, min: number, max: number) =>
  Math.max(min, Math.min(max, v));

/** True on phones and tablets, where the lite hand model keeps the frame rate up. */
const isCoarsePointer = () =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  (window.matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0);

// Custom Shader Material for glowing particles
const particleVertexShader = `
  attribute float size;
  attribute float alpha;
  attribute float seed;
  attribute float kind;
  uniform float time;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vSeed;
  varying float vKind;
  varying float vDepth;

  void main() {
    vColor = color;
    vAlpha = alpha;
    vSeed = seed;
    vKind = kind;

    vec3 pos = position;

    // Gentle wind sway, strongest near the treetop. Done on the GPU so the
    // CPU physics loop stays cheap.
    float heightFactor = clamp((position.y + 12.5) / 25.0, 0.0, 1.0);
    pos.x += sin(time * 0.9 + position.y * 0.28 + seed * 6.2831) * 0.14 * heightFactor;
    pos.z += cos(time * 0.7 + position.y * 0.22 + seed * 3.1415) * 0.10 * heightFactor;

    vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
    vDepth = -mvPosition.z;
    gl_PointSize = size * (300.0 / -mvPosition.z);
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const particleFragmentShader = `
  uniform float time;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vSeed;
  varying float vKind;
  varying float vDepth;

  void main() {
    vec2 uv = gl_PointCoord - vec2(0.5);
    float dist = length(uv);

    // Bright core plus a wide soft halo gives each particle a lamp-like falloff.
    float core = 1.0 - smoothstep(0.0, 0.18, dist);
    float halo = 1.0 - smoothstep(0.0, 0.5, dist);
    float shape = halo * 0.55 + core * 0.75;

    float phase = vSeed * 6.2831;

    // Foliage: soft asynchronous shimmer.
    float foliageTwinkle = 0.72 + 0.28 * sin(time * (2.0 + vSeed * 3.0) + phase);
    // Garland: a travelling chase of light running up the spiral.
    float garlandChase = 0.35 + 0.65 * pow(0.5 + 0.5 * sin(time * 3.2 - vSeed * 42.0), 3.0);
    // Ornaments: slow, steady breathing.
    float ornamentGlow = 0.85 + 0.15 * sin(time * 1.6 + phase);

    float isGarland = step(0.5, vKind) * step(vKind, 1.5);
    float isOrnament = step(1.5, vKind) * step(vKind, 2.5);
    float twinkle = mix(foliageTwinkle, garlandChase, isGarland);
    twinkle = mix(twinkle, ornamentGlow, isOrnament);

    // Far side of the tree reads dimmer, which gives the cone real volume.
    float depthFade = mix(0.42, 1.0, 1.0 - smoothstep(22.0, 48.0, vDepth));

    vec3 sparkleColor = vColor * (0.75 + twinkle * 0.9) * depthFade;
    sparkleColor += vec3(1.0) * core * 0.35 * twinkle;

    float alpha = vAlpha * shape * (0.55 + twinkle * 0.6) * depthFade;

    // Ornaments get a subtle four-point flare.
    if (isOrnament > 0.5) {
      float flare = max(0.0, 1.0 - abs(uv.x) * 9.0) * max(0.0, 1.0 - abs(uv.y) * 1.6)
                  + max(0.0, 1.0 - abs(uv.y) * 9.0) * max(0.0, 1.0 - abs(uv.x) * 1.6);
      alpha += flare * 0.35;
    }

    gl_FragColor = vec4(sparkleColor, alpha);
  }
`;

// Distant background stars: static, cheap, and independent of the tree.
const starfieldVertexShader = `
  attribute float size;
  attribute float seed;
  uniform float time;
  varying float vTwinkle;

  void main() {
    vTwinkle = 0.55 + 0.45 * sin(time * (0.6 + seed * 1.8) + seed * 40.0);
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = size;
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const starfieldFragmentShader = `
  varying float vTwinkle;

  void main() {
    float dist = length(gl_PointCoord - vec2(0.5));
    float alpha = (1.0 - smoothstep(0.0, 0.5, dist)) * vTwinkle;
    gl_FragColor = vec4(vec3(0.82, 0.9, 1.0) * alpha, alpha);
  }
`;

// Particle roles. Each role gets its own shape, motion and colour treatment.
const ROLE_FOLIAGE = 0;
const ROLE_GARLAND = 1;
const ROLE_ORNAMENT = 2;
const ROLE_SPARKLE = 3;

const TAU = Math.PI * 2;
const TIERS = 9;
const TIER_SPACING = (TREE_HEIGHT * 0.98) / (TIERS - 1);

// Tiers run from the wide skirt at the bottom to a point at the top.
const tierRadius = (tier: number) =>
  TREE_RADIUS * Math.pow(1 - tier / (TIERS - 1), 0.92) * 0.96 + 0.5;
const tierDroop = (tier: number) => 1.2 + 2.2 * (1 - tier / (TIERS - 1));
const tierY = (tier: number) => -TREE_HEIGHT / 2 + tier * TIER_SPACING;
const tierBranchCount = (tier: number) => 5 + Math.round((TIERS - tier) * 0.9);

interface TreeLayout {
  targetTree: Float32Array;
  targetDust: Float32Array;
  roles: Float32Array;
  seeds: Float32Array;
  sizes: Float32Array;
  alphas: Float32Array;
}

/**
 * Builds the tree as layered tiers of drooping branches instead of a plain
 * cone, then adds a spiral garland, branch-tip ornaments and ambient dust.
 * The dust targets form a round star cloud rather than a cube.
 */
export const buildTreeLayout = (): TreeLayout => {
  const targetTree = new Float32Array(PARTICLE_COUNT * 3);
  const targetDust = new Float32Array(PARTICLE_COUNT * 3);
  const roles = new Float32Array(PARTICLE_COUNT);
  const seeds = new Float32Array(PARTICLE_COUNT);
  const sizes = new Float32Array(PARTICLE_COUNT);
  const alphas = new Float32Array(PARTICLE_COUNT);

  let index = 0;
  const setTreePoint = (
    x: number,
    y: number,
    z: number,
    role: number,
    seed: number,
    size: number,
    alpha: number
  ) => {
    const i3 = index * 3;
    targetTree[i3] = x;
    targetTree[i3 + 1] = y;
    targetTree[i3 + 2] = z;
    roles[index] = role;
    seeds[index] = seed;
    sizes[index] = size;
    alphas[index] = alpha;
    index++;
  };

  // 1. Ornaments hang at the branch tips (plus a second one on the lower tiers).
  for (let tier = 0; tier < TIERS; tier++) {
    const count = tierBranchCount(tier);
    const radius = tierRadius(tier);
    const droop = tierDroop(tier);
    const y0 = tierY(tier);

    for (let b = 0; b < count; b++) {
      const angle = (b / count) * TAU + tier * 0.83;
      const tipR = radius * 0.97;
      setTreePoint(
        Math.cos(angle) * tipR,
        y0 - droop * 0.98,
        Math.sin(angle) * tipR,
        ROLE_ORNAMENT,
        Math.random(),
        2.6 + Math.random() * 1.0,
        1
      );

      if (tier <= 4) {
        const midR = radius * 0.55;
        const midAngle = angle + 0.12;
        setTreePoint(
          Math.cos(midAngle) * midR,
          y0 - droop * 0.42,
          Math.sin(midAngle) * midR,
          ROLE_ORNAMENT,
          Math.random(),
          2.2 + Math.random() * 0.8,
          0.95
        );
      }
    }
  }

  // 2. Garland: two interleaved spirals that hug the branch-tip silhouette.
  const GARLAND_PER_STRAND = 360;
  const GARLAND_TURNS = 4.2;
  for (let strand = 0; strand < 2; strand++) {
    for (let i = 0; i < GARLAND_PER_STRAND; i++) {
      const h = (i + Math.random() * 0.6) / GARLAND_PER_STRAND;
      const tierFloat = h * (TIERS - 1);
      const t0 = Math.min(TIERS - 2, Math.floor(tierFloat));
      const frac = tierFloat - t0;

      // Interpolate between neighbouring tiers so the ribbon follows the skirt.
      const envelope =
        tierRadius(t0) + (tierRadius(t0 + 1) - tierRadius(t0)) * frac;
      const y =
        tierY(t0) -
        tierDroop(t0) * 0.98 +
        (tierY(t0 + 1) -
          tierDroop(t0 + 1) * 0.98 -
          (tierY(t0) - tierDroop(t0) * 0.98)) *
          frac;

      const angle = h * GARLAND_TURNS * TAU + strand * Math.PI;
      const r = envelope * 1.02 + (Math.random() - 0.5) * 0.3;
      // The seed is the position along the spiral, so the shader can run a
      // travelling chase of light up the garland.
      setTreePoint(
        Math.cos(angle) * r,
        y + (Math.random() - 0.5) * 0.25,
        Math.sin(angle) * r,
        ROLE_GARLAND,
        h + strand * 0.5,
        1.3 + Math.random() * 0.6,
        0.95
      );
    }
  }

  // 3. Ambient sparkles floating around the tree.
  const SPARKLE_COUNT = 700;
  for (let i = 0; i < SPARKLE_COUNT; i++) {
    const angle = Math.random() * TAU;
    const r = 3 + Math.random() * 15;
    setTreePoint(
      Math.cos(angle) * r,
      -TREE_HEIGHT / 2 - 2 + Math.random() * (TREE_HEIGHT + 8),
      Math.sin(angle) * r,
      ROLE_SPARKLE,
      Math.random(),
      0.45 + Math.random() * 0.5,
      0.35 + Math.random() * 0.45
    );
  }

  // 4. Foliage: the remaining particles fill tiered, drooping branches.
  const foliageCount = PARTICLE_COUNT - index;
  for (let i = 0; i < foliageCount; i++) {
    // Rejection sampling so wide lower tiers receive proportionally more particles.
    let tier = 0;
    for (let attempt = 0; attempt < 20; attempt++) {
      tier = Math.floor(Math.random() * TIERS);
      if (Math.random() < Math.pow(tierRadius(tier) / tierRadius(0), 1.15)) break;
    }

    const count = tierBranchCount(tier);
    const radius = tierRadius(tier);
    const droop = tierDroop(tier);
    const along = Math.pow(Math.random(), 0.7);
    const angle =
      (Math.floor(Math.random() * count) / count) * TAU +
      tier * 0.83 +
      (Math.random() - 0.5) * 0.5 * along;
    const r = radius * (0.1 + 0.9 * along);
    const y = tierY(tier) - Math.pow(along, 1.5) * droop + (Math.random() - 0.5) * 1.0;
    const lateral = (Math.random() - 0.5) * (0.5 + 1.4 * along) * (radius / TREE_RADIUS) * 2;

    setTreePoint(
      Math.cos(angle) * r - Math.sin(angle) * lateral,
      y,
      Math.sin(angle) * r + Math.cos(angle) * lateral,
      ROLE_FOLIAGE,
      Math.random(),
      0.75 + Math.random() * 0.75,
      0.55 + Math.random() * 0.4
    );
  }

  // Dust targets: a round, slightly flattened star cloud.
  for (let i = 0; i < PARTICLE_COUNT; i++) {
    const i3 = i * 3;
    const radius = 12 + Math.random() * 26;
    const theta = Math.random() * TAU;
    const phi = Math.acos(2 * Math.random() - 1);
    targetDust[i3] = radius * Math.sin(phi) * Math.cos(theta);
    targetDust[i3 + 1] = radius * Math.cos(phi) * 0.8;
    targetDust[i3 + 2] = radius * Math.sin(phi) * Math.sin(theta);
  }

  return { targetTree, targetDust, roles, seeds, sizes, alphas };
};

const THEME_PALETTES = [
  {
    // 经典圣诞: keeps the signature golden glow, with real evergreen depth.
    foliage: [0xffd700, 0x2fbf71, 0x14804a, 0xfff4d6],
    foliageScale: [1.45, 1.0, 0.9, 1.25],
    garland: [0xfff1c9, 0xffc93c],
    ornament: [0xff3b3b, 0xffc93c, 0xffffff],
    sparkle: 0xffffff,
  },
  {
    // 冰雪奇缘
    foliage: [0xffffff, 0x7cc4ff, 0x3f7fd6, 0xdff4ff],
    foliageScale: [1.3, 1.2, 1.1, 1.3],
    garland: [0xdff4ff, 0x9ad8ff],
    ornament: [0x9ad8ff, 0xffffff, 0x4f8dff],
    sparkle: 0xe8f6ff,
  },
  {
    // 梦幻粉紫
    foliage: [0xff7eb6, 0x9b6bff, 0x6a3fd6, 0xffe3f4],
    foliageScale: [1.25, 1.2, 1.1, 1.3],
    garland: [0xffe3f4, 0xff9ad0],
    ornament: [0xff5fa8, 0xffd166, 0xc69bff],
    sparkle: 0xfff0fa,
  },
];

interface ResolvedPalette {
  foliage: THREE.Color[];
  garland: THREE.Color[];
  ornament: THREE.Color[];
  sparkle: THREE.Color;
}

// Hex -> linear colour conversion is done once per theme instead of once per
// particle, so switching themes no longer costs 5000 conversions.
const paletteCache = new Map<number, ResolvedPalette>();

const resolvePalette = (themeIndex: number): ResolvedPalette => {
  const cached = paletteCache.get(themeIndex);
  if (cached) return cached;

  const definition = THEME_PALETTES[themeIndex] ?? THEME_PALETTES[0];
  const resolved: ResolvedPalette = {
    foliage: definition.foliage.map(
      (hex, i) => new THREE.Color(hex).multiplyScalar(definition.foliageScale[i])
    ),
    garland: definition.garland.map((hex) => new THREE.Color(hex).multiplyScalar(1.6)),
    ornament: definition.ornament.map((hex) => new THREE.Color(hex).multiplyScalar(1.35)),
    sparkle: new THREE.Color(definition.sparkle),
  };
  paletteCache.set(themeIndex, resolved);
  return resolved;
};

/** Deterministic per-particle seeds keep the tree looking stable across theme switches. */
const fillThemeColors = (
  colors: Float32Array,
  themeIndex: number,
  roles: Float32Array,
  seeds: Float32Array
) => {
  const palette = resolvePalette(themeIndex);

  for (let i = 0; i < PARTICLE_COUNT; i++) {
    const i3 = i * 3;
    const rand = seeds[i];
    const role = roles[i];

    let color: THREE.Color;
    let scale = 1;

    if (role === ROLE_FOLIAGE) {
      // Weighted towards the first two entries so the theme hue dominates.
      color = palette.foliage[rand < 0.34 ? 0 : rand < 0.62 ? 1 : rand < 0.9 ? 2 : 3];
    } else if (role === ROLE_GARLAND) {
      color = palette.garland[rand > 0.5 ? 0 : 1];
    } else if (role === ROLE_ORNAMENT) {
      color = palette.ornament[rand < 0.45 ? 0 : rand < 0.8 ? 1 : 2];
    } else {
      color = palette.sparkle;
      scale = 0.8 + rand * 0.6;
    }

    colors[i3] = color.r * scale;
    colors[i3 + 1] = color.g * scale;
    colors[i3 + 2] = color.b * scale;
  }
};

// Lookup table for the per-frame snow sway: 2000 Math.sin calls per frame
// become 2000 array reads.
const SIN_TABLE_SIZE = 1024;
const SIN_TABLE = new Float32Array(SIN_TABLE_SIZE);
for (let i = 0; i < SIN_TABLE_SIZE; i++) {
  SIN_TABLE[i] = Math.sin((i / SIN_TABLE_SIZE) * TAU);
}
const SIN_SCALE = SIN_TABLE_SIZE / TAU;
const fastSin = (t: number) => SIN_TABLE[(t * SIN_SCALE) & (SIN_TABLE_SIZE - 1)];

const SCORE_ROWS: { key: keyof FingerScores; label: string }[] = [
  { key: 'thumb', label: '拇指' },
  { key: 'index', label: '食指' },
  { key: 'middle', label: '中指' },
  { key: 'ring', label: '无名' },
  { key: 'pinky', label: '小指' },
];

const HAND_CONNECTIONS: [number, number][] = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
];

/** Small mirrored hand skeleton so the user can see exactly what is detected. */
const drawHandPreview = (
  canvas: HTMLCanvasElement | null,
  landmarks: { x: number; y: number }[] | null
) => {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  if (!landmarks) return;

  const px = (x: number) => (1 - x) * w;
  const py = (y: number) => y * h;

  ctx.strokeStyle = 'rgba(74, 222, 128, 0.85)';
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  for (const [a, b] of HAND_CONNECTIONS) {
    ctx.beginPath();
    ctx.moveTo(px(landmarks[a].x), py(landmarks[a].y));
    ctx.lineTo(px(landmarks[b].x), py(landmarks[b].y));
    ctx.stroke();
  }

  ctx.fillStyle = '#ffffff';
  for (const lm of landmarks) {
    ctx.beginPath();
    ctx.arc(px(lm.x), py(lm.y), 2.2, 0, Math.PI * 2);
    ctx.fill();
  }
};

const GestureTree: React.FC = () => {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const handCanvasRef = useRef<HTMLCanvasElement>(null);

  // UI States
  const [cameraStatus, setCameraStatus] = useState<CameraStatus>('READY');
  const [showCameraPrompt, setShowCameraPrompt] = useState(true);
  const [cameraMessage, setCameraMessage] = useState('');
  const [sceneError, setSceneError] = useState<string | null>(null);
  const [sceneReady, setSceneReady] = useState(false);
  const [interactionState, setInteractionState] = useState<'IDLE' | 'PINCHING'>('IDLE');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [currentTheme, setCurrentTheme] = useState(THEMES[0].name);
  const [detectedGesture, setDetectedGesture] = useState<GestureName>('NONE');
  const [fingerScores, setFingerScores] = useState<FingerScores>({
    thumb: 0, index: 0, middle: 0, ring: 0, pinky: 0,
  });
  const [confidence, setConfidence] = useState(0);
  const [snowEnabled, setSnowEnabled] = useState(false);
  const [musicOn, setMusicOn] = useState(false);
  const [musicPending, setMusicPending] = useState(false);
  const [showHandPreview, setShowHandPreview] = useState(
    () => (typeof window === 'undefined' ? true : !isCoarsePointer() && window.innerWidth >= 768)
  );
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Logic Refs
  const detectorRef = useRef<HandGestureDetector | null>(null);
  if (!detectorRef.current) detectorRef.current = new HandGestureDetector();

  const gestureRef = useRef<GestureName>('NONE');
  const isPinchingRef = useRef(false);
  const pinchStrengthRef = useRef(0);
  const pinchTargetRef = useRef(0);
  const rotationTargetRef = useRef({ x: 0, y: 0 });
  const rotationCurrentRef = useRef({ x: 0, y: 0 });
  const fistAnchorRef = useRef<{ x: number; y: number } | null>(null);
  const lastResultRef = useRef<GestureResult | null>(null);
  const lostFramesRef = useRef(0);
  const uiFrameRef = useRef(0);
  const hudScoresRef = useRef<number[]>([0, 0, 0, 0, 0]);
  const hudConfidenceRef = useRef(0);
  const timeRef = useRef(0);
  const colorThemeRef = useRef(0);
  const snowEnabledRef = useRef(false);
  const showHandPreviewRef = useRef(true);
  const starFlashRef = useRef(0);
  const pendingTimeoutsRef = useRef<number[]>([]);
  const trackingRef = useRef<HandTrackingSession | null>(null);
  const musicRef = useRef<ChristmasMusic | null>(null);
  const disarmMusicRef = useRef<() => void>(() => {});

  const getMusic = () => {
    if (!musicRef.current) musicRef.current = new ChristmasMusic();
    return musicRef.current;
  };

  const toggleMusic = async () => {
    const music = getMusic();
    if (music.isPlaying) {
      music.pause();
      setMusicOn(false);
      return;
    }
    try {
      await music.play();
      disarmMusicRef.current();
      setMusicOn(true);
      setMusicPending(false);
    } catch (error) {
      console.error('Christmas music failed to start', error);
      setMusicOn(false);
    }
  };

  // Best-effort autoplay: browsers may block sound without a gesture, so a
  // blocked attempt is retried on the user's first tap / click anywhere.
  useEffect(() => {
    const music = getMusic();
    const events = ['pointerdown', 'touchstart', 'keydown'];
    let disposed = false;
    let starting: Promise<void> | null = null;

    const disarm = () => {
      for (const type of events) {
        document.removeEventListener(type, onGesture, { capture: true } as EventListenerOptions);
      }
      if (!disposed) setMusicPending(false);
    };
    const arm = () => {
      disarm();
      if (disposed) return;
      for (const type of events) {
        document.addEventListener(type, onGesture, { once: true, capture: true } as EventListenerOptions);
      }
      setMusicPending(true);
    };
    const start = () => {
      if (starting) return starting;
      starting = (async () => {
        try {
          await music.play();
          if (disposed) return;
          disarm();
          setMusicOn(true);
        } catch (error) {
          console.warn('Autoplay was blocked; waiting for a user gesture.', error);
          arm();
        }
      })().finally(() => { starting = null; });
      return starting;
    };
    function onGesture() {
      disarm();
      void start();
    }

    disarmMusicRef.current = disarm;
    void start();

    const onVisibility = () => {
      if (document.hidden) music.suspendForBackground();
      else music.resumeFromBackground();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      disposed = true;
      disarm();
      disarmMusicRef.current = () => {};
      document.removeEventListener('visibilitychange', onVisibility);
      music.dispose();
      musicRef.current = null;
    };
  }, []);

  useEffect(() => {
    showHandPreviewRef.current = showHandPreview;
    if (!showHandPreview) drawHandPreview(handCanvasRef.current, null);
  }, [showHandPreview]);

  // Three.js Refs
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const composerRef = useRef<EffectComposer | null>(null);
  const particlesRef = useRef<THREE.Points | null>(null);
  const treeGroupRef = useRef<THREE.Group | null>(null);
  const starRef = useRef<THREE.Sprite | null>(null);
  const trunkRef = useRef<THREE.Mesh | null>(null);
  const snowParticlesRef = useRef<THREE.Points | null>(null);
  const fireworksRef = useRef<any[]>([]);

  // Particle system data
  const layoutRef = useRef<TreeLayout | null>(null);
  const physicsRef = useRef<ParticlePhysics | null>(null);
  const lastStepPinchRef = useRef(-1);
  const idleFramesRef = useRef(0);

  // 1. Initialize Three.js with Post-Processing
  useEffect(() => {
    if (!containerRef.current) return;

    const container = containerRef.current;
    const stageSize = () => ({ width: Math.max(1, container.clientWidth), height: Math.max(1, container.clientHeight) });
    const layout = buildTreeLayout();
    layoutRef.current = layout;

    let physics: ParticlePhysics;
    try {
      physics = createParticlePhysics(
        PARTICLE_COUNT,
        layout.targetTree,
        layout.targetDust,
        layout.seeds,
        PHYSICS_CONSTANTS
      );
    } catch (error) {
      console.error(error);
      setSceneError('粒子系统启动失败，请刷新页面后重试。');
      return;
    }
    physicsRef.current = physics;

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x05060f, 0.02);
    sceneRef.current = scene;

    // Deep night gradient instead of flat black.
    const bgCanvas = document.createElement('canvas');
    bgCanvas.width = 4;
    bgCanvas.height = 256;
    const bgCtx = bgCanvas.getContext('2d');
    if (bgCtx) {
      const grad = bgCtx.createLinearGradient(0, 0, 0, 256);
      grad.addColorStop(0, '#0b1330');
      grad.addColorStop(0.45, '#070a1c');
      grad.addColorStop(1, '#020308');
      bgCtx.fillStyle = grad;
      bgCtx.fillRect(0, 0, 4, 256);
    }
    const backgroundTexture = new THREE.CanvasTexture(bgCanvas);
    scene.background = backgroundTexture;

    const camera = new THREE.PerspectiveCamera(
      60,
      stageSize().width / stageSize().height,
      0.1,
      1000
    );
    camera.lookAt(0, 0, 0);
    cameraRef.current = camera;

    // Pull the camera back until the whole tree fits. On a portrait phone the
    // horizontal field of view is narrow, so a fixed distance would crop the
    // branches; this keeps the silhouette fully visible at any aspect ratio.
    const fitCamera = () => {
      const aspect = stageSize().width / stageSize().height;
      const halfV = THREE.MathUtils.degToRad(camera.fov / 2);
      const halfH = Math.atan(Math.tan(halfV) * aspect);
      const verticalNeed = (TREE_HEIGHT / 2 + 7.5) / Math.tan(halfV);
      const horizontalNeed = (TREE_RADIUS + 4) / Math.tan(halfH);
      camera.position.set(0, 0, Math.max(verticalNeed, horizontalNeed));
    };
    fitCamera();

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isCoarsePointer(),
        powerPreference: isCoarsePointer() ? 'default' : 'high-performance',
        alpha: false,
      });
    } catch (error) {
      console.error(error);
      backgroundTexture.dispose();
      physicsRef.current = null;
      layoutRef.current = null;
      setSceneError('当前设备无法启动 3D 画面，请使用支持 WebGL 2 的 Safari 或系统浏览器。');
      return;
    }
    const maxBufferSize = renderer.getContext().getParameter(renderer.getContext().MAX_RENDERBUFFER_SIZE) as number;
    let pixelRatio = Math.min(window.devicePixelRatio || 1, isCoarsePointer() ? 1.25 : 2, maxBufferSize / Math.max(stageSize().width, stageSize().height));
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(stageSize().width, stageSize().height);
    renderer.setClearColor(0x000000);
    containerRef.current.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    // Mobile GPUs share memory with hand tracking; the particle shader already
    // provides a soft glow without allocating bloom's floating-point buffers.
    let composer: EffectComposer | null = null;
    let bloomPass: UnrealBloomPass | null = null;
    if (!isCoarsePointer() && renderer.extensions.has('EXT_color_buffer_float')) {
      composer = new EffectComposer(renderer);
      composer.addPass(new RenderPass(scene, camera));
      bloomPass = new UnrealBloomPass(new THREE.Vector2(stageSize().width, stageSize().height), 2.2, 0.5, 0.7);
      composer.addPass(bloomPass);
    }
    composerRef.current = composer;

    // Particle System Setup
    const geometry = new THREE.BufferGeometry();
    const colors = new Float32Array(PARTICLE_COUNT * 3);

    fillThemeColors(colors, 0, layout.roles, layout.seeds);

    // Positions and velocities live in the WASM linear memory, so the geometry
    // reads them directly with no per-frame copy.
    geometry.setAttribute('position', new THREE.BufferAttribute(physics.positions, 3).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.setAttribute('size', new THREE.BufferAttribute(layout.sizes, 1));
    geometry.setAttribute('alpha', new THREE.BufferAttribute(layout.alphas, 1));
    geometry.setAttribute('seed', new THREE.BufferAttribute(layout.seeds, 1));
    geometry.setAttribute('kind', new THREE.BufferAttribute(layout.roles, 1));

    const material = new THREE.ShaderMaterial({
      uniforms: { time: { value: 0 } },
      vertexShader: particleVertexShader,
      fragmentShader: particleFragmentShader,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
      vertexColors: true,
    });

    const particles = new THREE.Points(geometry, material);
    particlesRef.current = particles;

    const treeGroup = new THREE.Group();
    treeGroup.add(particles);
    treeGroup.position.y = 2;
    scene.add(treeGroup);
    treeGroupRef.current = treeGroup;

    // Distant starfield: static geometry, twinkling in the shader.
    const STAR_COUNT = 1400;
    const starGeometry = new THREE.BufferGeometry();
    const starPositions = new Float32Array(STAR_COUNT * 3);
    const starSizes = new Float32Array(STAR_COUNT);
    const starSeeds = new Float32Array(STAR_COUNT);
    for (let i = 0; i < STAR_COUNT; i++) {
      const radius = 150 + Math.random() * 150;
      const theta = Math.random() * TAU;
      const phi = Math.acos(2 * Math.random() - 1);
      starPositions[i * 3] = radius * Math.sin(phi) * Math.cos(theta);
      starPositions[i * 3 + 1] = radius * Math.cos(phi);
      starPositions[i * 3 + 2] = radius * Math.sin(phi) * Math.sin(theta);
      starSizes[i] = 1.5 + Math.pow(Math.random(), 3) * 2.5;
      starSeeds[i] = Math.random();
    }
    starGeometry.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
    starGeometry.setAttribute('size', new THREE.BufferAttribute(starSizes, 1));
    starGeometry.setAttribute('seed', new THREE.BufferAttribute(starSeeds, 1));
    const starfieldMaterial = new THREE.ShaderMaterial({
      uniforms: { time: { value: 0 } },
      vertexShader: starfieldVertexShader,
      fragmentShader: starfieldFragmentShader,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
    });
    const starfield = new THREE.Points(starGeometry, starfieldMaterial);
    scene.add(starfield);

    // Warm light pool under the tree.
    const glowCanvas = document.createElement('canvas');
    glowCanvas.width = 256;
    glowCanvas.height = 256;
    const glowCtx = glowCanvas.getContext('2d');
    if (glowCtx) {
      const glowGrad = glowCtx.createRadialGradient(128, 128, 0, 128, 128, 128);
      glowGrad.addColorStop(0, 'rgba(255, 214, 140, 0.55)');
      glowGrad.addColorStop(0.5, 'rgba(255, 170, 90, 0.18)');
      glowGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      glowCtx.fillStyle = glowGrad;
      glowCtx.fillRect(0, 0, 256, 256);
    }
    const glowTexture = new THREE.CanvasTexture(glowCanvas);
    const glowMaterial = new THREE.SpriteMaterial({
      map: glowTexture,
      blending: THREE.AdditiveBlending,
      transparent: true,
      opacity: 0.2,
      depthWrite: false,
    });
    const groundGlow = new THREE.Sprite(glowMaterial);
    groundGlow.scale.set(46, 16, 1);
    groundGlow.position.set(0, -TREE_HEIGHT / 2 - 7, 0);
    scene.add(groundGlow);

    // Tree-top star
    const starCanvas = document.createElement('canvas');
    starCanvas.width = 128;
    starCanvas.height = 128;
    const starCtx = starCanvas.getContext('2d');
    if (starCtx) {
      const grad = starCtx.createRadialGradient(64, 64, 0, 64, 64, 64);
      grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
      grad.addColorStop(0.3, 'rgba(255, 215, 0, 0.9)');
      grad.addColorStop(0.6, 'rgba(255, 215, 0, 0.3)');
      grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      starCtx.fillStyle = grad;
      starCtx.fillRect(0, 0, 128, 128);
    }
    const starTexture = new THREE.CanvasTexture(starCanvas);
    const starMaterial = new THREE.SpriteMaterial({
      map: starTexture,
      blending: THREE.AdditiveBlending,
      transparent: true,
    });
    const star = new THREE.Sprite(starMaterial);
    star.scale.set(0, 0, 1);
    star.position.set(0, TREE_HEIGHT / 2 + 0.5, 0);
    treeGroup.add(star);
    starRef.current = star;

    // Trunk
    const trunkGeometry = new THREE.CylinderGeometry(1.0, 1.6, 9, 16);
    const trunkMaterial = new THREE.MeshStandardMaterial({
      color: 0x4a2511,
      roughness: 0.9,
      metalness: 0.1,
    });
    const trunk = new THREE.Mesh(trunkGeometry, trunkMaterial);
    trunk.position.set(0, -TREE_HEIGHT / 2 - 4.5, 0);
    trunk.visible = false;
    treeGroup.add(trunk);
    trunkRef.current = trunk;

    scene.add(new THREE.AmbientLight(0xffffff, 0.3));
    const directionalLight = new THREE.DirectionalLight(0xffffff, 0.5);
    directionalLight.position.set(5, 10, 5);
    scene.add(directionalLight);

    // Snow Particle System
    const SNOW_COUNT = 1000;
    const snowGeometry = new THREE.BufferGeometry();
    const snowPositions = new Float32Array(SNOW_COUNT * 3);
    for (let i = 0; i < SNOW_COUNT; i++) {
      snowPositions[i * 3] = (Math.random() - 0.5) * 60;
      snowPositions[i * 3 + 1] = Math.random() * 40 + 10;
      snowPositions[i * 3 + 2] = (Math.random() - 0.5) * 60;
    }
    snowGeometry.setAttribute('position', new THREE.BufferAttribute(snowPositions, 3).setUsage(THREE.DynamicDrawUsage));
    const snowMaterial = new THREE.PointsMaterial({
      size: 0.3,
      color: 0xffffff,
      transparent: true,
      opacity: 0.8,
      blending: THREE.AdditiveBlending,
    });
    const snowParticles = new THREE.Points(snowGeometry, snowMaterial);
    snowParticles.visible = false;
    scene.add(snowParticles);
    snowParticlesRef.current = snowParticles;

    // Animation Loop with Physics
    let animationFrameId: number;
    const SETTLED_SPEED_SQ = 1e-7;
    const SETTLED_FRAMES = 30;

    // Adaptive resolution: on devices that cannot hold ~30 fps at the current
    // pixel ratio, step the render scale down (never back up, to avoid
    // oscillating). Frames longer than 200ms are ignored, since those are tab
    // switches rather than slow rendering.
    let lastFrameAt = performance.now();
    let slowFrames = 0;

    const animate = () => {
      animationFrameId = requestAnimationFrame(animate);
      timeRef.current += 0.016;

      if (!rendererRef.current || document.hidden || renderer.getContext().isContextLost()) return;

      const frameNow = performance.now();
      const frameDelta = frameNow - lastFrameAt;
      lastFrameAt = frameNow;
      if (frameDelta > 30 && frameDelta < 200) {
        slowFrames++;
      } else if (slowFrames > 0) {
        slowFrames--;
      }
      if (slowFrames > 90 && pixelRatio > 1) {
        pixelRatio = Math.max(1, pixelRatio - 0.5);
        renderer.setPixelRatio(pixelRatio);
        renderer.setSize(stageSize().width, stageSize().height);
        composer?.setPixelRatio(pixelRatio);
        composer?.setSize(stageSize().width, stageSize().height);
        slowFrames = 0;
      }

      const physics = physicsRef.current!;
      const shader = particlesRef.current!.material as THREE.ShaderMaterial;

      shader.uniforms.time.value = timeRef.current;
      starfieldMaterial.uniforms.time.value = timeRef.current;
      starfield.rotation.y += 0.0002;

      // Frame-rate independent smoothing of pinch strength (no per-frame GSAP tweens).
      // Snapping to the target removes the endless exponential tail, which lets
      // the kernel skip the terms that are multiplied by zero.
      const pinchTarget = pinchTargetRef.current;
      let pinchStrength = pinchStrengthRef.current + (pinchTarget - pinchStrengthRef.current) * 0.12;
      if (Math.abs(pinchTarget - pinchStrength) < 0.002) pinchStrength = pinchTarget;
      pinchStrengthRef.current = pinchStrength;
      const isPinching = pinchTarget > 0.5;

      // Once the tree has settled nothing visible changes, so both the physics
      // pass and the buffer upload are skipped until the gesture changes.
      const unchanged = Math.abs(pinchStrength - lastStepPinchRef.current) < 1e-6;
      if (idleFramesRef.current > SETTLED_FRAMES && unchanged) {
        // idle
      } else {
        const maxSpeedSq = physics.step(pinchStrength);
        geometry.attributes.position.needsUpdate = true;
        lastStepPinchRef.current = pinchStrength;
        idleFramesRef.current = maxSpeedSq < SETTLED_SPEED_SQ ? idleFramesRef.current + 1 : 0;
      }

      // The light pool under the tree fades in as the tree forms.
      glowMaterial.opacity = 0.18 + 0.5 * pinchStrength;

      // Star + trunk follow the fist state directly.
      if (starRef.current) {
        const targetScale =
          (isPinching ? 5 + Math.sin(timeRef.current * 4) * 1.5 : 0) +
          starFlashRef.current;
        starRef.current.scale.x += (targetScale - starRef.current.scale.x) * 0.15;
        starRef.current.scale.y += (targetScale - starRef.current.scale.y) * 0.15;
        starFlashRef.current *= 0.92;
      }
      if (trunkRef.current) {
        trunkRef.current.visible = isPinching;
        trunkRef.current.rotation.y += 0.001;
      }

      // Snow
      if (snowParticlesRef.current && snowParticlesRef.current.visible) {
        const snowPos = snowParticlesRef.current.geometry.attributes.position.array as Float32Array;
        const time = timeRef.current;
        for (let i = 0; i < snowPos.length / 3; i++) {
          const i3 = i * 3;
          snowPos[i3 + 1] -= 0.05 + fastSin(time + i) * 0.02;
          snowPos[i3] += fastSin(time * 0.5 + i) * 0.02;
          if (snowPos[i3 + 1] < -15) {
            snowPos[i3 + 1] = 40;
            snowPos[i3] = (Math.random() - 0.5) * 60;
            snowPos[i3 + 2] = (Math.random() - 0.5) * 60;
          }
        }
        snowParticlesRef.current.geometry.attributes.position.needsUpdate = true;
      }

      // Fireworks (in place, so no array is allocated per frame)
      const fireworks = fireworksRef.current;
      for (let f = 0; f < fireworks.length; f++) {
        const fw = fireworks[f];
        if (!fw.active) continue;
        fw.age += 0.016;
        if (fw.age > fw.lifetime) {
          fw.active = false;
          if (fw.particles) {
            scene.remove(fw.particles);
            fw.particles.geometry.dispose();
            (fw.particles.material as THREE.Material).dispose();
          }
          continue;
        }

        if (fw.particles) {
          const fwPositions = fw.particles.geometry.attributes.position.array as Float32Array;
          const fwVelocities = fw.velocities as Float32Array;
          const fwColors = fw.particles.geometry.attributes.color.array as Float32Array;

          for (let i = 0; i < fwPositions.length / 3; i++) {
            const i3 = i * 3;
            fwPositions[i3] += fwVelocities[i3];
            fwPositions[i3 + 1] += fwVelocities[i3 + 1];
            fwPositions[i3 + 2] += fwVelocities[i3 + 2];

            fwVelocities[i3 + 1] -= 0.015;
            fwVelocities[i3] *= 0.97;
            fwVelocities[i3 + 1] *= 0.97;
            fwVelocities[i3 + 2] *= 0.97;

            const ageFactor = fw.age / fw.lifetime;
            if (ageFactor > 0.5) {
              const whiteMix = (ageFactor - 0.5) * 0.6;
              fwColors[i3] = fwColors[i3] * (1 - whiteMix) + whiteMix;
              fwColors[i3 + 1] = fwColors[i3 + 1] * (1 - whiteMix) + whiteMix;
              fwColors[i3 + 2] = fwColors[i3 + 2] * (1 - whiteMix) + whiteMix;
            }
          }

          fw.particles.geometry.attributes.position.needsUpdate = true;
          fw.particles.geometry.attributes.color.needsUpdate = true;

          const ageFactor = fw.age / fw.lifetime;
          (fw.particles.material as THREE.PointsMaterial).opacity =
            ageFactor < 0.7 ? 1 : 1 - (ageFactor - 0.7) / 0.3;
        }
      }

      // Drop finished bursts so the array cannot grow without bound over a
      // long session (each burst holds three particle systems).
      let kept = 0;
      for (let f = 0; f < fireworks.length; f++) {
        if (fireworks[f].active) fireworks[kept++] = fireworks[f];
      }
      fireworks.length = kept;

      // Rotation: absolute hand pose is the target while a fist is held,
      // relative to the palm position where the fist started.
      if (isPinching) {
        rotationCurrentRef.current.x +=
          (rotationTargetRef.current.x - rotationCurrentRef.current.x) * 0.12;
        rotationCurrentRef.current.y +=
          (rotationTargetRef.current.y - rotationCurrentRef.current.y) * 0.12;
      } else {
        rotationCurrentRef.current.x += (0 - rotationCurrentRef.current.x) * 0.04;
        rotationCurrentRef.current.y += 0.002;
      }

      if (treeGroupRef.current) {
        treeGroupRef.current.rotation.x = rotationCurrentRef.current.x;
        treeGroupRef.current.rotation.y = rotationCurrentRef.current.y;
      }

      if (composer) composer.render();
      else renderer.render(scene, camera);
    };

    animate();
    setSceneReady(true);

    const handleResize = () => {
      if (!cameraRef.current || !rendererRef.current) return;
      cameraRef.current.aspect = stageSize().width / stageSize().height;
      cameraRef.current.updateProjectionMatrix();
      fitCamera();
      rendererRef.current.setSize(stageSize().width, stageSize().height);
      composer?.setSize(stageSize().width, stageSize().height);
    };
    const handleContextLost = (event: Event) => {
      event.preventDefault();
      setSceneError('画面暂时中断，正在尝试恢复。也可刷新页面重试。');
    };
    const handleContextRestored = () => { setSceneError(null); handleResize(); };
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored);
    window.addEventListener('resize', handleResize);
    window.visualViewport?.addEventListener('resize', handleResize);
    const resizeObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(handleResize) : null;
    resizeObserver?.observe(container);

    return () => {
      window.removeEventListener('resize', handleResize);
      window.visualViewport?.removeEventListener('resize', handleResize);
      resizeObserver?.disconnect();
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);
      cancelAnimationFrame(animationFrameId);
      if (rendererRef.current) {
        const domEl = rendererRef.current.domElement;
        if (domEl && domEl.parentNode) domEl.parentNode.removeChild(domEl);
        rendererRef.current.dispose();
        rendererRef.current = null;
      }
      if (composerRef.current) {
        composerRef.current.dispose();
        composerRef.current = null;
      }
      bloomPass?.dispose();
      fireworksRef.current.forEach((fw) => {
        if (fw.particles) {
          scene.remove(fw.particles);
          fw.particles.geometry.dispose();
          (fw.particles.material as THREE.Material).dispose();
        }
      });
      fireworksRef.current = [];
      geometry.dispose();
      material.dispose();
      starGeometry.dispose();
      starfieldMaterial.dispose();
      backgroundTexture.dispose();
      glowTexture.dispose();
      glowMaterial.dispose();
      starMaterial.dispose();
      starTexture.dispose();
      trunkGeometry.dispose();
      trunkMaterial.dispose();
      snowGeometry.dispose();
      snowMaterial.dispose();
      layoutRef.current = null;
      physicsRef.current = null;
      sceneRef.current = null;
      cameraRef.current = null;
      particlesRef.current = null;
      treeGroupRef.current = null;
      starRef.current = null;
      trunkRef.current = null;
      snowParticlesRef.current = null;
    };
  }, []);

  // Gesture side effects (called only on a committed gesture change).
  const handleGestureEnter = (gesture: GestureName, result: GestureResult) => {
    const previous = gestureRef.current;

    if (previous === 'FIST' && gesture !== 'FIST') {
      pinchTargetRef.current = 0;
      fistAnchorRef.current = null;
      isPinchingRef.current = false;
      setInteractionState('IDLE');
    }

    if (gesture === 'FIST') {
      pinchTargetRef.current = 1;
      fistAnchorRef.current = { ...result.palm };
      isPinchingRef.current = true;
      setInteractionState('PINCHING');
    }

    if (gesture === 'ONE') {
      const next = (colorThemeRef.current + 1) % THEMES.length;
      colorThemeRef.current = next;
      setCurrentTheme(THEMES[next].name);

      if (particlesRef.current && layoutRef.current) {
        const colors = particlesRef.current.geometry.attributes.color.array as Float32Array;
        fillThemeColors(
          colors,
          next,
          layoutRef.current.roles,
          layoutRef.current.seeds
        );
        particlesRef.current.geometry.attributes.color.needsUpdate = true;
      }
      if (starRef.current) {
        (starRef.current.material as THREE.SpriteMaterial).color.setHex(THEMES[next].star);
      }
      if (snowParticlesRef.current) {
        (snowParticlesRef.current.material as THREE.PointsMaterial).color.setHex(
          THEMES[next].snow
        );
      }
    }

    if (gesture === 'TWO') {
      // Toggle snow instead of a fixed 10s timeout.
      const next = !snowEnabledRef.current;
      snowEnabledRef.current = next;
      setSnowEnabled(next);
      if (snowParticlesRef.current) snowParticlesRef.current.visible = next;
    }

    if (gesture === 'THREE') {
      starFlashRef.current = 6;

      const fireworkPos = {
        x: (result.palm.x - 0.5) * 40,
        y: (0.5 - result.palm.y) * 30 + 10,
        z: 0,
      };

      const layers = [
        { count: 200, speed: 0.8, size: 0.8, delay: 0 },
        { count: 150, speed: 0.5, size: 0.6, delay: 0.1 },
        { count: 100, speed: 0.3, size: 0.4, delay: 0.2 },
      ];

      layers.forEach((layer) => {
        const timeout = window.setTimeout(() => {
          pendingTimeoutsRef.current = pendingTimeoutsRef.current.filter(id => id !== timeout);
          const count = layer.count;
          const fwGeometry = new THREE.BufferGeometry();
          const fwPositions = new Float32Array(count * 3);
          const fwVelocities = new Float32Array(count * 3);
          const fwColors = new Float32Array(count * 3);

          const color1 = new THREE.Color().setHSL(Math.random(), 1, 0.6);
          const color2 = new THREE.Color().setHSL((Math.random() + 0.3) % 1, 1, 0.7);
          const tempColor = new THREE.Color();

          for (let i = 0; i < count; i++) {
            const i3 = i * 3;
            fwPositions[i3] = fireworkPos.x;
            fwPositions[i3 + 1] = fireworkPos.y;
            fwPositions[i3 + 2] = fireworkPos.z;

            const theta = Math.random() * Math.PI * 2;
            const phi = Math.acos(2 * Math.random() - 1);
            const speed = (Math.random() * 0.4 + 0.8) * layer.speed;
            fwVelocities[i3] = Math.sin(phi) * Math.cos(theta) * speed;
            fwVelocities[i3 + 1] = Math.sin(phi) * Math.sin(theta) * speed;
            fwVelocities[i3 + 2] = Math.cos(phi) * speed;

            tempColor.lerpColors(color1, color2, i / count);
            fwColors[i3] = tempColor.r;
            fwColors[i3 + 1] = tempColor.g;
            fwColors[i3 + 2] = tempColor.b;
          }

          fwGeometry.setAttribute(
            'position',
            new THREE.BufferAttribute(fwPositions, 3).setUsage(THREE.DynamicDrawUsage)
          );
          fwGeometry.setAttribute('color', new THREE.BufferAttribute(fwColors, 3));

          const fwMaterial = new THREE.PointsMaterial({
            size: layer.size,
            vertexColors: true,
            blending: THREE.AdditiveBlending,
            transparent: true,
            sizeAttenuation: true,
          });

          const fwParticles = new THREE.Points(fwGeometry, fwMaterial);
          sceneRef.current?.add(fwParticles);
          fireworksRef.current.push({
            particles: fwParticles,
            velocities: fwVelocities,
            age: 0,
            lifetime: 3,
            active: true,
          });
        }, layer.delay * 1000);
        pendingTimeoutsRef.current.push(timeout);
      });
    }

    gestureRef.current = gesture;
    setDetectedGesture(gesture);
  };

  // Camera is requested only from the start/resume button.
  useEffect(() => {
    if (!videoRef.current) return;
    const session = new HandTrackingSession(videoRef.current, {
      lowPower: isCoarsePointer(),
      onState: (status, message = '') => {
        setCameraStatus(status);
        setCameraMessage(message);
        setErrorMessage(status === 'ERROR' ? message : null);
        if (status === 'ACTIVE') setShowCameraPrompt(false);
        if (status === 'ERROR' || status === 'PAUSED') setShowCameraPrompt(true);
        if (status !== 'ACTIVE') {
          pinchTargetRef.current = 0;
          fistAnchorRef.current = null;
          isPinchingRef.current = false;
          gestureRef.current = 'NONE';
          detectorRef.current!.reset();
          lostFramesRef.current = 0;
          lastResultRef.current = null;
          setDetectedGesture('NONE');
          setInteractionState('IDLE');
          setConfidence(0);
          setFingerScores({ thumb: 0, index: 0, middle: 0, ring: 0, pinky: 0 });
          hudScoresRef.current = [0, 0, 0, 0, 0];
          hudConfidenceRef.current = 0;
          drawHandPreview(handCanvasRef.current, null);
        }
      },
      onResults: (results: Results) => {
        const landmarks = results.multiHandLandmarks?.[0] ?? null;
        const result = detectorRef.current!.update(landmarks, videoRef.current!.videoWidth / Math.max(1, videoRef.current!.videoHeight));

        if (showHandPreviewRef.current) {
          drawHandPreview(handCanvasRef.current, landmarks);
        }

        if (result) {
          lostFramesRef.current = 0;
          lastResultRef.current = result;

          // Relative rotation from the palm position where the fist started.
          if (gestureRef.current === 'FIST' && fistAnchorRef.current) {
            const dx = result.palm.x - fistAnchorRef.current.x;
            const dy = result.palm.y - fistAnchorRef.current.y;
            rotationTargetRef.current = {
              x: clamp(-dy * 2.6, -1.1, 1.1),
              y: clamp(-dx * 4.5, -3.2, 3.2),
            };
          }

          if (result.gesture !== gestureRef.current) {
            handleGestureEnter(result.gesture, result);
          }

          // HUD state: only write to React when the displayed values actually
          // change. A steady hand used to trigger a full re-render 20 times a
          // second for identical numbers.
          uiFrameRef.current++;
          if (uiFrameRef.current % 3 === 0) {
            const nextConfidence = Math.round(result.confidence * 100);
            const s = result.scores;
            const nextScores = [
              Math.round(s.thumb * 20),
              Math.round(s.index * 20),
              Math.round(s.middle * 20),
              Math.round(s.ring * 20),
              Math.round(s.pinky * 20),
            ];
            const prevScores = hudScoresRef.current;
            const scoresChanged =
              prevScores[0] !== nextScores[0] ||
              prevScores[1] !== nextScores[1] ||
              prevScores[2] !== nextScores[2] ||
              prevScores[3] !== nextScores[3] ||
              prevScores[4] !== nextScores[4];

            if (scoresChanged) {
              hudScoresRef.current = nextScores;
              setFingerScores({
                thumb: nextScores[0] / 20,
                index: nextScores[1] / 20,
                middle: nextScores[2] / 20,
                ring: nextScores[3] / 20,
                pinky: nextScores[4] / 20,
              });
            }
            if (nextConfidence !== hudConfidenceRef.current) {
              hudConfidenceRef.current = nextConfidence;
              setConfidence(nextConfidence / 100);
            }
          }
        } else {
          lostFramesRef.current++;
          if (lostFramesRef.current === 9) {
            detectorRef.current!.reset();
            if (gestureRef.current !== 'NONE') {
              handleGestureEnter('NONE', lastResultRef.current ?? {
                gesture: 'NONE',
                confidence: 0,
                scores: { thumb: 0, index: 0, middle: 0, ring: 0, pinky: 0 },
                palm: { x: 0.5, y: 0.5 },
                palmSize: 0,
              });
            }
            pinchTargetRef.current = 0;
            fistAnchorRef.current = null;
            isPinchingRef.current = false;
            setInteractionState('IDLE');
            hudScoresRef.current = [0, 0, 0, 0, 0];
            hudConfidenceRef.current = 0;
            setFingerScores({ thumb: 0, index: 0, middle: 0, ring: 0, pinky: 0 });
            setConfidence(0);
          }
        }
      },
    });
    trackingRef.current = session;
    return () => {
      session.dispose();
      trackingRef.current = null;
      pendingTimeoutsRef.current.forEach(id => window.clearTimeout(id));
      pendingTimeoutsRef.current = [];
    };
  }, []);

  const startCamera = () => {
    setErrorMessage(null);
    setShowCameraPrompt(true);
    preloadHandTrackingAssets(isCoarsePointer());
    void trackingRef.current?.resume();
  };

  const statusDotClass =
    cameraStatus === 'ACTIVE'
      ? 'bg-green-400'
      : cameraStatus === 'LOADING'
      ? 'bg-blue-400'
      : cameraStatus === 'ERROR' ? 'bg-red-400' : 'bg-gray-400';

  return (
    <div className="relative w-full h-full bg-black">
      <div ref={containerRef} className="absolute inset-0 z-0 overflow-hidden" />
      <video ref={videoRef} className="camera-feed" playsInline muted autoPlay aria-hidden="true" tabIndex={-1} />
      {/* Soft vignette to focus the eye on the tree */}
      <div className="pointer-events-none absolute inset-0 z-[5] bg-[radial-gradient(circle_at_center,transparent_55%,rgba(0,0,0,0.6)_100%)]" />

      <div
        className="safe-overlay absolute top-0 left-0 w-full h-full z-10 pointer-events-none"
      >
        {/* Only the brand stays on screen; diagnostics live behind settings. */}
        <div className="flex items-start justify-between gap-4">
          <div className={`brand-panel ${PANEL_CLASS} px-3 py-3 sm:px-4`}>
            <div className="text-[10px] uppercase tracking-[0.3em] text-yellow-400/70">
              Interactive · WebGL
            </div>
            <h1 className="mt-1 text-lg sm:text-3xl font-bold leading-tight text-transparent bg-clip-text bg-gradient-to-r from-yellow-200 via-yellow-400 to-yellow-600">
              Gesture Christmas Tree
            </h1>
          </div>

          <button
            type="button"
            aria-label="设置"
            title="设置"
            aria-expanded={settingsOpen}
            onClick={() => setSettingsOpen((v) => !v)}
            className="pointer-events-auto min-h-0 flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-black/25 text-base text-white/40 backdrop-blur-sm transition-colors hover:border-white/25 hover:bg-black/60 hover:text-white/80"
          >
            ⚙
          </button>
        </div>

        {settingsOpen && (
          <div className={`settings-panel pointer-events-auto absolute right-0 top-14 z-20 max-h-[72vh] w-64 touch-pan-y overflow-y-auto p-3 sm:w-72 ${PANEL_CLASS}`}>
            <div className="flex items-center justify-between">
              <span className={SECTION_LABEL_CLASS}>设置</span>
              <button
                type="button"
                aria-label="关闭设置"
                onClick={() => setSettingsOpen(false)}
                className="min-h-0 rounded px-1 text-xs text-gray-500 hover:text-white"
              >
                ✕
              </button>
            </div>

            <div className="mt-3">
              <div className={SECTION_LABEL_CLASS}>识别结果</div>
              <div className="mt-2 flex items-center justify-between">
                <span className="flex items-center gap-2">
                  <span className="text-xl">{GESTURE_LABELS[detectedGesture].icon}</span>
                  <span className="text-xs font-semibold text-yellow-200">
                    {GESTURE_LABELS[detectedGesture].label}
                  </span>
                </span>
                <span className="text-[10px] font-mono text-gray-400">
                  {Math.round(confidence * 100)}%
                </span>
              </div>
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full bg-gradient-to-r from-green-400 to-cyan-300 transition-all duration-150"
                  style={{ width: `${Math.round(confidence * 100)}%` }}
                />
              </div>
              <div className="mt-3 space-y-1.5">
                {SCORE_ROWS.map(({ key, label }) => (
                  <div key={key} className="flex items-center gap-2">
                    <span className="w-8 text-[10px] text-gray-400">{label}</span>
                    <div className="h-1 flex-1 overflow-hidden rounded-full bg-white/10">
                      <div
                        className={`h-full transition-all duration-150 ${
                          fingerScores[key] >= 0.6
                            ? 'bg-green-400'
                            : fingerScores[key] <= 0.4
                            ? 'bg-blue-400'
                            : 'bg-yellow-400'
                        }`}
                        style={{ width: `${Math.round(fingerScores[key] * 100)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
              <div className="mt-2 flex items-center gap-3 text-[10px] text-gray-500">
                <span className="flex items-center gap-1"><i className="h-1.5 w-1.5 rounded-full bg-green-400" />伸直</span>
                <span className="flex items-center gap-1"><i className="h-1.5 w-1.5 rounded-full bg-blue-400" />弯曲</span>
                <span className="flex items-center gap-1"><i className="h-1.5 w-1.5 rounded-full bg-yellow-400" />过渡</span>
              </div>
              <button
                type="button"
                className="mt-3 w-full rounded-lg border border-white/10 px-2 py-1 text-[11px] text-gray-400 transition-colors hover:border-white/20 hover:text-white"
                onClick={() => setShowHandPreview((v) => !v)}
              >
                {showHandPreview ? '隐藏手部追踪画面' : '显示手部追踪画面'}
              </button>
              {showHandPreview && (
                <div className="mt-2 rounded-lg bg-black/50 p-1">
                  <canvas
                    ref={handCanvasRef}
                    width={208}
                    height={156}
                    className="block w-full rounded"
                  />
                </div>
              )}
            </div>

            <div className="my-3 h-px bg-white/10" />

            <div>
              <div className={SECTION_LABEL_CLASS}>系统状态</div>
              <div className="mt-2 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-gray-400">视觉</span>
                  <span className="flex items-center gap-2 font-semibold text-gray-200">
                    <span className="relative flex h-2.5 w-2.5">
                      <span className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${statusDotClass}`} />
                      <span className={`relative inline-flex rounded-full h-2.5 w-2.5 ${statusDotClass}`} />
                    </span>
                    {cameraStatus === 'LOADING'
                      ? '初始化中'
                      : cameraStatus === 'ACTIVE'
                      ? '已就绪'
                      : cameraStatus === 'PAUSED' ? '已暂停'
                      : cameraStatus === 'READY' ? '未开启' : '不可用'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-gray-400">主题</span>
                  <span className="font-semibold text-yellow-200">{currentTheme}</span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-gray-400">飘雪</span>
                  <span className={snowEnabled ? 'font-semibold text-cyan-300' : 'text-gray-500'}>
                    {snowEnabled ? '开启 ❄️' : '关闭'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-gray-400">音乐</span>
                  <button
                    type="button"
                    className={`min-h-0 rounded-md border px-2 py-1 text-[11px] transition-colors ${
                      musicOn
                        ? 'border-yellow-400/30 bg-yellow-400/10 text-yellow-200'
                        : 'border-white/10 bg-white/5 text-gray-400 hover:border-white/20 hover:text-white'
                    }`}
                    onClick={toggleMusic}
                    aria-pressed={musicOn}
                  >
                    {musicOn ? '♪ 播放中' : musicPending ? '♪ 轻触播放' : '♪ 播放'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Gesture guide: always visible, highlights the gesture in use. */}
        <div className="pointer-events-none absolute bottom-0 left-1/2 z-10 -translate-x-1/2 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <div className={`${PANEL_CLASS} flex items-center gap-1 px-2 py-1.5`}>
            {GESTURE_GUIDE.map((item) => {
              const active = detectedGesture === item.gesture;
              return (
                <div
                  key={item.name}
                  title={`${item.name} · ${item.desc}`}
                  className={`flex items-center gap-1.5 rounded-lg border px-2 py-1 transition-colors ${
                    active
                      ? 'border-yellow-400/40 bg-yellow-400/15 text-yellow-100'
                      : 'border-transparent text-gray-500'
                  }`}
                >
                  <span className="text-base">{item.icon}</span>
                  <span className="hidden text-[11px] sm:inline">{item.name}</span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Center headline shown while a fist is held */}
        <div
          className={`
            christmas-headline absolute left-1/2 -translate-x-1/2 text-center
            transition-all duration-500 ease-out pointer-events-none
            ${interactionState === 'PINCHING' ? 'scale-100 opacity-100' : 'scale-75 opacity-0'}
          `}
        >
          <div className="whitespace-nowrap text-xl sm:text-4xl lg:text-5xl font-black tracking-tight text-transparent bg-clip-text bg-gradient-to-b from-yellow-50 via-yellow-200 to-yellow-500 drop-shadow-[0_0_30px_rgba(255,215,0,0.6)]">
            MERRY CHRISTMAS
          </div>
          <div className="mt-2 text-[10px] sm:text-[11px] uppercase tracking-[0.2em] sm:tracking-[0.4em] text-yellow-200/70">
            手势控制 · 3D 粒子圣诞树
          </div>
        </div>

        {/* A click starts camera capture, including on iOS with autoplay blocked. */}
        {showCameraPrompt && !sceneError && !errorMessage && (
          <div className="absolute inset-0 z-20 flex items-center justify-center p-4">
            <div role="status" className={`pointer-events-auto ${PANEL_CLASS} flex w-full max-w-sm flex-col items-center gap-3 px-6 py-5 text-center`}>
              {cameraStatus === 'LOADING' && <div className="h-8 w-8 animate-spin rounded-full border-2 border-yellow-400/30 border-t-yellow-400" />}
              <div className="text-sm font-semibold text-gray-100">
                {cameraStatus === 'LOADING' ? cameraMessage : cameraStatus === 'PAUSED' ? '继续手势识别' : '用手势点亮圣诞树'}
              </div>
              <div className="text-xs text-gray-400">
                {cameraStatus === 'LOADING' ? '首次加载时间较长，请耐心等待，并在弹窗中允许摄像头权限。' : cameraStatus === 'PAUSED' ? cameraMessage : '开启前置相机并允许权限，即可用手势控制。'}
              </div>
              {cameraStatus !== 'LOADING' && <button disabled={!sceneReady} onClick={startCamera} className="w-full rounded-lg bg-yellow-400/20 px-4 text-sm font-semibold text-yellow-200">{cameraStatus === 'PAUSED' ? '继续识别' : '开启手势识别'}</button>}
            </div>
          </div>
        )}

        {(sceneError || errorMessage) && (
          <div className="absolute inset-0 z-30 flex items-center justify-center p-4">
            <div className="pointer-events-auto w-full max-w-sm rounded-2xl border border-red-500/40 bg-red-950/85 p-6 text-center text-white shadow-2xl backdrop-blur-md">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-red-500/15 text-2xl">
                ⚠️
              </div>
              <h3 className="mt-3 text-lg font-bold">{sceneError ? '画面暂时不可用' : '无法启动手势识别'}</h3>
              <p role="alert" className="mt-1 text-sm text-red-200">{sceneError || errorMessage}</p>
              <button
                onClick={() => sceneError ? window.location.reload() : startCamera()}
                className="mt-5 w-full rounded-lg border border-white/15 bg-white/10 px-4 py-2 text-sm font-bold transition-colors hover:bg-white/20"
              >
                重新尝试
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default GestureTree;
