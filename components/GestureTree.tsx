import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { Results } from '../types';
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

const GESTURE_GUIDE = [
  { icon: '✊', name: '握拳', desc: '粒子聚合成圣诞树，移动手掌可旋转' },
  { icon: '🖐️', name: '张开', desc: '粒子散开成星尘' },
  { icon: '☝️', name: '1 根手指', desc: '切换配色主题' },
  { icon: '✌️', name: '2 根手指', desc: '开启 / 关闭飘雪' },
  { icon: '🤟', name: '3 根手指', desc: '绽放烟花' },
];

const clamp = (v: number, min: number, max: number) =>
  Math.max(min, Math.min(max, v));

// Custom Shader Material for glowing particles
const particleVertexShader = `
  attribute float size;
  attribute float alpha;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vSize;

  void main() {
    vColor = color;
    vAlpha = alpha;
    vSize = size;

    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = size * (300.0 / -mvPosition.z);
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const particleFragmentShader = `
  uniform float time;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vSize;

  void main() {
    vec2 center = gl_PointCoord - vec2(0.5);
    float dist = length(center);

    float alpha = vAlpha * (1.0 - smoothstep(0.0, 0.6, dist));

    float twinkle1 = sin(time * 4.0 + vSize * 15.0) * 0.4 + 0.6;
    float twinkle2 = sin(time * 6.5 + vSize * 8.0) * 0.3 + 0.7;
    float twinkle3 = sin(time * 2.0 + vSize * 20.0) * 0.2 + 0.8;
    float combinedTwinkle = (twinkle1 + twinkle2 + twinkle3) / 3.0;

    float isGold = step(0.5, vColor.r + vColor.g - vColor.b);
    vec3 goldenBoost = vec3(1.0, 0.9, 0.6);
    vec3 colorBoost = mix(vColor, vColor * goldenBoost, isGold * 0.6);

    vec3 sparkleColor = colorBoost * (1.0 + combinedTwinkle * 0.8);

    float innerGlow = 1.0 - smoothstep(0.0, 0.3, dist);
    sparkleColor += vec3(1.0, 1.0, 1.0) * innerGlow * 0.3;

    alpha *= (0.8 + combinedTwinkle * 0.4);

    gl_FragColor = vec4(sparkleColor, alpha);
  }
`;

// 3D Noise function for explosion state
function noise3D(x: number, y: number, z: number): number {
  const n = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453;
  return n - Math.floor(n);
}

/** Deterministic per-particle seeds keep the tree looking stable across theme switches. */
const fillThemeColors = (
  colors: Float32Array,
  themeIndex: number,
  seeds: number[]
) => {
  const gold = new THREE.Color(0xffd700);
  const white = new THREE.Color(0xffffff);
  const red = new THREE.Color(0xff6b6b);
  const green = new THREE.Color(0x4ecdc4);
  const blue = new THREE.Color(0x4169e1);
  const silver = new THREE.Color(0xc0c0c0);
  const pink = new THREE.Color(0xff69b4);
  const purple = new THREE.Color(0x9370db);
  const temp = new THREE.Color();

  for (let i = 0; i < PARTICLE_COUNT; i++) {
    const i3 = i * 3;
    const rand = seeds[i] ?? Math.random();

    if (themeIndex === 0) {
      if (rand > 0.7) temp.copy(white).multiplyScalar(1.3);
      else if (rand > 0.4) temp.copy(gold).multiplyScalar(1.5);
      else if (rand > 0.25) temp.copy(red).multiplyScalar(1.2);
      else temp.copy(green);
    } else if (themeIndex === 1) {
      if (rand > 0.6) temp.copy(white).multiplyScalar(1.4);
      else if (rand > 0.3) temp.copy(blue).multiplyScalar(1.5);
      else temp.copy(silver).multiplyScalar(1.3);
    } else {
      if (rand > 0.6) temp.copy(white).multiplyScalar(1.4);
      else if (rand > 0.3) temp.copy(pink).multiplyScalar(1.5);
      else temp.copy(purple).multiplyScalar(1.3);
    }

    colors[i3] = temp.r;
    colors[i3 + 1] = temp.g;
    colors[i3 + 2] = temp.b;
  }
};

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
  const [cameraStatus, setCameraStatus] = useState<'LOADING' | 'ACTIVE' | 'ERROR'>('LOADING');
  const [interactionState, setInteractionState] = useState<'IDLE' | 'PINCHING'>('IDLE');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [currentTheme, setCurrentTheme] = useState(THEMES[0].name);
  const [detectedGesture, setDetectedGesture] = useState<GestureName>('NONE');
  const [fingerScores, setFingerScores] = useState<FingerScores>({
    thumb: 0, index: 0, middle: 0, ring: 0, pinky: 0,
  });
  const [confidence, setConfidence] = useState(0);
  const [snowEnabled, setSnowEnabled] = useState(false);
  const [showHandPreview, setShowHandPreview] = useState(
    () => (typeof window === 'undefined' ? true : window.innerWidth >= 768)
  );
  const [showGuide, setShowGuide] = useState(
    () => (typeof window === 'undefined' ? true : window.innerWidth >= 768)
  );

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
  const timeRef = useRef(0);
  const colorThemeRef = useRef(0);
  const colorSeedsRef = useRef<number[]>([]);
  const snowEnabledRef = useRef(false);
  const showHandPreviewRef = useRef(true);
  const starFlashRef = useRef(0);
  const pendingTimeoutsRef = useRef<number[]>([]);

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
  const positionsRef = useRef<Float32Array | null>(null);
  const velocitiesRef = useRef<Float32Array | null>(null);
  const targetTreeRef = useRef<Float32Array | null>(null);
  const targetExplodedRef = useRef<Float32Array | null>(null);
  const sizesRef = useRef<Float32Array | null>(null);
  const alphasRef = useRef<Float32Array | null>(null);

  // 1. Initialize Three.js with Post-Processing
  useEffect(() => {
    if (!containerRef.current) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x000000);
    scene.fog = new THREE.FogExp2(0x000000, 0.02);
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(
      60,
      window.innerWidth / window.innerHeight,
      0.1,
      1000
    );
    camera.position.set(0, 0, 35);
    camera.lookAt(0, 0, 0);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
    });
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setClearColor(0x000000);
    containerRef.current.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    const composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    const bloomPass = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight),
      2.2,
      0.5,
      0.7
    );
    composer.addPass(bloomPass);
    composerRef.current = composer;

    // Particle System Setup
    const geometry = new THREE.BufferGeometry();
    const positions = new Float32Array(PARTICLE_COUNT * 3);
    const velocities = new Float32Array(PARTICLE_COUNT * 3);
    const targetTree = new Float32Array(PARTICLE_COUNT * 3);
    const targetExploded = new Float32Array(PARTICLE_COUNT * 3);
    const colors = new Float32Array(PARTICLE_COUNT * 3);
    const sizes = new Float32Array(PARTICLE_COUNT);
    const alphas = new Float32Array(PARTICLE_COUNT);

    colorSeedsRef.current = Array.from({ length: PARTICLE_COUNT }, () => Math.random());
    fillThemeColors(colors, 0, colorSeedsRef.current);

    for (let i = 0; i < PARTICLE_COUNT; i++) {
      const i3 = i * 3;
      const layerPct = i / PARTICLE_COUNT;
      const randomCheck = Math.random();

      let actualLayerPct: number;
      if (randomCheck > 1 - layerPct * 0.7) {
        actualLayerPct = Math.random() * 0.5;
      } else {
        actualLayerPct = Math.floor(layerPct * 12) / 12;
      }

      const linearFactor = 1 - actualLayerPct;
      const curvedFactor = Math.pow(1 - actualLayerPct, 1.3);
      const layerRadiusMax = TREE_RADIUS * (linearFactor * 0.8 + curvedFactor * 0.2);
      const angle = i * 2.399963229728653; // golden angle
      const r = Math.max(0.2, layerRadiusMax) * Math.sqrt(Math.random());

      let y = -TREE_HEIGHT / 2 + actualLayerPct * TREE_HEIGHT - r * 0.4;
      const depthJitter = (Math.random() - 0.5) * (0.8 + actualLayerPct * 1.2);

      targetTree[i3] = Math.cos(angle) * r + depthJitter * 0.3;
      targetTree[i3 + 1] = y + (Math.random() - 0.5) * 0.6;
      targetTree[i3 + 2] = Math.sin(angle) * r + depthJitter * 0.3;

      const spread = 60;
      targetExploded[i3] = (noise3D(i, 0, 0) - 0.5) * spread;
      targetExploded[i3 + 1] = (noise3D(0, i, 0) - 0.5) * spread;
      targetExploded[i3 + 2] = (noise3D(0, 0, i) - 0.5) * spread;

      positions[i3] = targetExploded[i3];
      positions[i3 + 1] = targetExploded[i3 + 1];
      positions[i3 + 2] = targetExploded[i3 + 2];

      sizes[i] = 0.8 + Math.random() * 0.6;
      alphas[i] = 0.7 + Math.random() * 0.3;
    }

    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.setAttribute('size', new THREE.BufferAttribute(sizes, 1));
    geometry.setAttribute('alpha', new THREE.BufferAttribute(alphas, 1));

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

    positionsRef.current = positions;
    velocitiesRef.current = velocities;
    targetTreeRef.current = targetTree;
    targetExplodedRef.current = targetExploded;
    sizesRef.current = sizes;
    alphasRef.current = alphas;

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
    const GRAVITY_STRENGTH = 0.35;
    const EXPLOSION_STRENGTH = 0.25;
    const DAMPING = 0.9;
    const BROWN_MOTION = 0.03;

    const animate = () => {
      animationFrameId = requestAnimationFrame(animate);
      timeRef.current += 0.016;

      if (!rendererRef.current || !composerRef.current) return;

      const positions = positionsRef.current!;
      const velocities = velocitiesRef.current!;
      const targetTree = targetTreeRef.current!;
      const targetExploded = targetExplodedRef.current!;
      const shader = particlesRef.current!.material as THREE.ShaderMaterial;

      shader.uniforms.time.value = timeRef.current;

      // Frame-rate independent smoothing of pinch strength (no per-frame GSAP tweens).
      pinchStrengthRef.current +=
        (pinchTargetRef.current - pinchStrengthRef.current) * 0.12;
      const pinchStrength = pinchStrengthRef.current;
      const isPinching = pinchTargetRef.current > 0.5;

      for (let i = 0; i < PARTICLE_COUNT; i++) {
        const i3 = i * 3;
        const x = positions[i3];
        const y = positions[i3 + 1];
        const z = positions[i3 + 2];

        const target = pinchStrength > 0.01 ? targetTree : targetExploded;
        const force = pinchStrength > 0.01
          ? GRAVITY_STRENGTH * pinchStrength
          : EXPLOSION_STRENGTH;

        const dx = target[i3] - x;
        const dy = target[i3 + 1] - y;
        const dz = target[i3 + 2] - z;
        const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);

        if (dist > 0.01) {
          velocities[i3] += (dx / dist) * force;
          velocities[i3 + 1] += (dy / dist) * force;
          velocities[i3 + 2] += (dz / dist) * force;
        }

        if (pinchStrength <= 0.01) {
          velocities[i3] += (Math.random() - 0.5) * BROWN_MOTION;
          velocities[i3 + 1] += (Math.random() - 0.5) * BROWN_MOTION;
          velocities[i3 + 2] += (Math.random() - 0.5) * BROWN_MOTION;
        }

        velocities[i3] *= DAMPING;
        velocities[i3 + 1] *= DAMPING;
        velocities[i3 + 2] *= DAMPING;

        positions[i3] += velocities[i3];
        positions[i3 + 1] += velocities[i3 + 1];
        positions[i3 + 2] += velocities[i3 + 2];
      }
      geometry.attributes.position.needsUpdate = true;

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
        for (let i = 0; i < snowPos.length / 3; i++) {
          const i3 = i * 3;
          snowPos[i3 + 1] -= 0.05 + Math.sin(timeRef.current + i) * 0.02;
          snowPos[i3] += Math.sin(timeRef.current * 0.5 + i) * 0.02;
          if (snowPos[i3 + 1] < -15) {
            snowPos[i3 + 1] = 40;
            snowPos[i3] = (Math.random() - 0.5) * 60;
            snowPos[i3 + 2] = (Math.random() - 0.5) * 60;
          }
        }
        snowParticlesRef.current.geometry.attributes.position.needsUpdate = true;
      }

      // Fireworks
      const activeFireworks = fireworksRef.current.filter((fw) => fw.active);
      activeFireworks.forEach((fw) => {
        fw.age += 0.016;
        if (fw.age > fw.lifetime) {
          fw.active = false;
          if (fw.particles) {
            scene.remove(fw.particles);
            fw.particles.geometry.dispose();
            (fw.particles.material as THREE.Material).dispose();
          }
          return;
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
      });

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

      composer.render();
    };

    animate();

    const handleResize = () => {
      if (!cameraRef.current || !rendererRef.current || !composerRef.current) return;
      cameraRef.current.aspect = window.innerWidth / window.innerHeight;
      cameraRef.current.updateProjectionMatrix();
      rendererRef.current.setSize(window.innerWidth, window.innerHeight);
      composerRef.current.setSize(window.innerWidth, window.innerHeight);
    };
    window.addEventListener('resize', handleResize);

    return () => {
      window.removeEventListener('resize', handleResize);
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
      starMaterial.dispose();
      starTexture.dispose();
      trunkGeometry.dispose();
      trunkMaterial.dispose();
      snowGeometry.dispose();
      snowMaterial.dispose();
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

      if (particlesRef.current) {
        const colors = particlesRef.current.geometry.attributes.color.array as Float32Array;
        fillThemeColors(colors, next, colorSeedsRef.current);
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

  // 2. Initialize MediaPipe
  useEffect(() => {
    let handsInstance: any = null;
    let cameraInstance: any = null;
    let isMounted = true;

    const getCamera = () => {
      const win = window as any;
      return (
        win.Camera ||
        win.CameraUtils?.Camera ||
        (win.camera_utils && win.camera_utils.Camera) ||
        null
      );
    };

    const initCamera = async () => {
      try {
        let attempts = 0;
        while ((!window.Hands || !getCamera()) && attempts < 100) {
          await new Promise((r) => setTimeout(r, 50));
          attempts++;
        }

        if (!isMounted) return;

        const CameraClass = getCamera();
        if (!window.Hands || !CameraClass) {
          setErrorMessage('MediaPipe 加载失败，请检查网络后刷新页面。');
          setCameraStatus('ERROR');
          return;
        }

        handsInstance = new window.Hands({
          locateFile: (file: string) =>
            `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${file}`,
        });

        handsInstance.setOptions({
          maxNumHands: 1,
          modelComplexity: 1,
          minDetectionConfidence: 0.6,
          minTrackingConfidence: 0.6,
        });

        handsInstance.onResults((results: Results) => {
          if (!isMounted) return;

          const landmarks = results.multiHandLandmarks?.[0] ?? null;
          const result = detectorRef.current!.update(landmarks);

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

            // Throttle React state writes for the HUD.
            uiFrameRef.current++;
            if (uiFrameRef.current % 3 === 0) {
              setFingerScores({ ...result.scores });
              setConfidence(result.confidence);
            }
          } else {
            lostFramesRef.current++;
            if (lostFramesRef.current > 8) {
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
              setFingerScores({ thumb: 0, index: 0, middle: 0, ring: 0, pinky: 0 });
              setConfidence(0);
            }
          }
        });

        if (videoRef.current) {
          cameraInstance = new CameraClass(videoRef.current, {
            onFrame: async () => {
              if (handsInstance && videoRef.current) {
                await handsInstance.send({ image: videoRef.current });
              }
            },
            width: 640,
            height: 480,
          });
          await cameraInstance.start();
          if (isMounted) setCameraStatus('ACTIVE');
        }
      } catch (e) {
        console.error(e);
        if (isMounted) {
          setCameraStatus('ERROR');
          setErrorMessage('无法访问摄像头，请允许浏览器摄像头权限后重试。');
        }
      }
    };

    initCamera();

    return () => {
      isMounted = false;
      if (handsInstance) handsInstance.close();
      if (cameraInstance) cameraInstance.stop();
      pendingTimeoutsRef.current.forEach((id) => window.clearTimeout(id));
      pendingTimeoutsRef.current = [];
    };
  }, []);

  const scoreRows: { key: keyof FingerScores; label: string }[] = [
    { key: 'thumb', label: '拇指' },
    { key: 'index', label: '食指' },
    { key: 'middle', label: '中指' },
    { key: 'ring', label: '无名' },
    { key: 'pinky', label: '小指' },
  ];

  const statusDotClass =
    cameraStatus === 'ACTIVE'
      ? 'bg-green-400'
      : cameraStatus === 'LOADING'
      ? 'bg-blue-400'
      : 'bg-red-400';

  return (
    <div className="relative w-full h-full bg-black">
      <div ref={containerRef} className="absolute inset-0 z-0 overflow-hidden" />
      <video ref={videoRef} className="hidden" playsInline muted />
      {/* Soft vignette to focus the eye on the tree */}
      <div className="pointer-events-none absolute inset-0 z-[5] bg-[radial-gradient(circle_at_center,transparent_55%,rgba(0,0,0,0.6)_100%)]" />

      <div className="absolute top-0 left-0 w-full h-full z-10 pointer-events-none p-4 sm:p-6">
        {/* Top row: brand + guide on the left, system status on the right */}
        <div className="flex items-start justify-between gap-4">
          <div className="flex flex-col gap-3 w-full max-w-[22rem]">
            <div className={`${PANEL_CLASS} px-4 py-3`}>
              <div className="text-[10px] uppercase tracking-[0.3em] text-yellow-400/70">
                Interactive · WebGL
              </div>
              <h1 className="mt-1 text-2xl sm:text-3xl font-bold leading-tight text-transparent bg-clip-text bg-gradient-to-r from-yellow-200 via-yellow-400 to-yellow-600">
                Gesture Christmas Tree
              </h1>
            </div>

            {showGuide && (
              <div className={`${PANEL_CLASS} p-3`}>
                <div className={`${SECTION_LABEL_CLASS} px-1 pb-2`}>手势说明</div>
                <ul className="space-y-1">
                  {GESTURE_GUIDE.map((item) => (
                    <li
                      key={item.name}
                      className="flex items-center gap-3 rounded-lg px-1 py-1.5"
                    >
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/5 text-lg">
                        {item.icon}
                      </span>
                      <span className="min-w-0">
                        <span className="block text-xs font-semibold text-gray-100">
                          {item.name}
                        </span>
                        <span className="block text-[11px] leading-snug text-gray-400">
                          {item.desc}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <button
              className="pointer-events-auto self-start rounded-full border border-white/10 bg-black/50 px-3 py-1 text-[11px] text-gray-400 backdrop-blur-md transition-colors hover:border-white/20 hover:text-white"
              onClick={() => setShowGuide((v) => !v)}
            >
              {showGuide ? '收起手势说明' : '展开手势说明'}
            </button>
          </div>

          <div className={`${PANEL_CLASS} w-44 sm:w-48 px-4 py-3 shrink-0`}>
            <div className={SECTION_LABEL_CLASS}>系统状态</div>
            <div className="mt-2 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-3">
                <span className="text-gray-400">视觉</span>
                <span className="flex items-center gap-2 font-semibold text-gray-200">
                  <span className="relative flex h-2.5 w-2.5">
                    <span
                      className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${statusDotClass}`}
                    />
                    <span
                      className={`relative inline-flex rounded-full h-2.5 w-2.5 ${statusDotClass}`}
                    />
                  </span>
                  {cameraStatus === 'LOADING'
                    ? '初始化中'
                    : cameraStatus === 'ACTIVE'
                    ? '已就绪'
                    : '不可用'}
                </span>
              </div>
              <div className="h-px bg-white/10" />
              <div className="flex items-center justify-between gap-3">
                <span className="text-gray-400">主题</span>
                <span className="font-semibold text-yellow-200">{currentTheme}</span>
              </div>
              <div className="h-px bg-white/10" />
              <div className="flex items-center justify-between gap-3">
                <span className="text-gray-400">飘雪</span>
                <span
                  className={
                    snowEnabled ? 'font-semibold text-cyan-300' : 'text-gray-500'
                  }
                >
                  {snowEnabled ? '开启 ❄️' : '关闭'}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Bottom-left: live gesture recognition HUD */}
        <div className="absolute bottom-4 left-4 sm:bottom-6 sm:left-6 flex flex-col gap-2">
          <div className={`${PANEL_CLASS} w-56 p-3`}>
            <div className="flex items-center justify-between">
              <span className={SECTION_LABEL_CLASS}>识别结果</span>
              <span className="text-[10px] font-mono text-gray-400">
                {Math.round(confidence * 100)}%
              </span>
            </div>

            <div className="mt-2 flex items-center gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/5 text-2xl">
                {GESTURE_LABELS[detectedGesture].icon}
              </span>
              <span className="text-sm font-semibold leading-snug text-yellow-200">
                {GESTURE_LABELS[detectedGesture].label}
              </span>
            </div>

            <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full bg-gradient-to-r from-green-400 to-cyan-300 transition-all duration-150"
                style={{ width: `${Math.round(confidence * 100)}%` }}
              />
            </div>

            <div className="mt-3 space-y-1.5">
              {scoreRows.map(({ key, label }) => (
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
              <span className="flex items-center gap-1">
                <i className="h-1.5 w-1.5 rounded-full bg-green-400" />
                伸直
              </span>
              <span className="flex items-center gap-1">
                <i className="h-1.5 w-1.5 rounded-full bg-blue-400" />
                弯曲
              </span>
              <span className="flex items-center gap-1">
                <i className="h-1.5 w-1.5 rounded-full bg-yellow-400" />
                过渡
              </span>
            </div>

            <button
              className="pointer-events-auto mt-3 w-full rounded-lg border border-white/10 px-2 py-1 text-[11px] text-gray-400 transition-colors hover:border-white/20 hover:text-white"
              onClick={() => setShowHandPreview((v) => !v)}
            >
              {showHandPreview ? '隐藏手部追踪画面' : '显示手部追踪画面'}
            </button>
          </div>

          {showHandPreview && (
            <div className={`${PANEL_CLASS} w-56 p-2`}>
              <canvas
                ref={handCanvasRef}
                width={208}
                height={156}
                className="block w-full rounded-lg bg-black/50"
              />
            </div>
          )}
        </div>

        {/* Center headline shown while a fist is held */}
        <div
          className={`
            absolute top-14 left-1/2 -translate-x-1/2 text-center
            transition-all duration-500 ease-out pointer-events-none
            ${interactionState === 'PINCHING' ? 'scale-100 opacity-100' : 'scale-75 opacity-0'}
          `}
        >
          <div className="text-4xl sm:text-6xl font-black tracking-tight text-transparent bg-clip-text bg-gradient-to-b from-yellow-50 via-yellow-200 to-yellow-500 drop-shadow-[0_0_30px_rgba(255,215,0,0.6)]">
            MERRY CHRISTMAS
          </div>
          <div className="mt-2 text-[11px] uppercase tracking-[0.4em] text-yellow-200/70">
            手势控制 · 3D 粒子圣诞树
          </div>
        </div>

        {/* Camera bootstrap state */}
        {cameraStatus === 'LOADING' && !errorMessage && (
          <div className="absolute inset-0 flex items-center justify-center">
            <div className={`${PANEL_CLASS} flex flex-col items-center gap-3 px-6 py-5`}>
              <div className="h-8 w-8 animate-spin rounded-full border-2 border-yellow-400/30 border-t-yellow-400" />
              <div className="text-sm font-semibold text-gray-100">
                正在初始化视觉模型…
              </div>
              <div className="text-xs text-gray-400">
                请在浏览器弹窗中允许摄像头权限
              </div>
            </div>
          </div>
        )}

        {errorMessage && (
          <div className="absolute inset-0 flex items-center justify-center p-4">
            <div className="pointer-events-auto w-full max-w-sm rounded-2xl border border-red-500/40 bg-red-950/85 p-6 text-center text-white shadow-2xl backdrop-blur-md">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-red-500/15 text-2xl">
                ⚠️
              </div>
              <h3 className="mt-3 text-lg font-bold">无法启动手势识别</h3>
              <p className="mt-1 text-sm text-red-200">{errorMessage}</p>
              <button
                onClick={() => window.location.reload()}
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
