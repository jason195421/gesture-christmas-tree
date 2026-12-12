// 大陆可访问的镜像，保持与 jsDelivr 相同的固定版本；两个镜像的文件哈希一致。
// 阿里 npmmirror 作为首选，jsdmirror 作为备用。
export const HANDS_CDN_ROOTS = [
  'https://registry.npmmirror.com/@mediapipe/hands/0.4.1675469240/files/',
  'https://cdn.jsdmirror.com/npm/@mediapipe/hands@0.4.1675469240/',
] as const;
let activeCdn = 0;
const preloaded = new Set<string>();

export const handTrackingAssetUrl = (file: string) => `${HANDS_CDN_ROOTS[activeCdn]}${file}`;
export const advanceHandTrackingCdn = () => { activeCdn = (activeCdn + 1) % HANDS_CDN_ROOTS.length; };

/** Download independent CDN resources together when the camera is requested. */
export const preloadHandTrackingAssets = (lowPower: boolean) => {
  if (typeof WebAssembly === 'undefined') return;
  // This is the same SIMD probe used by the pinned MediaPipe runtime.
  let simd = false;
  try {
    simd = WebAssembly.validate(new Uint8Array([0,97,115,109,1,0,0,0,1,4,1,96,0,0,3,2,1,0,10,9,1,7,0,65,0,253,15,26,11]));
  } catch { /* Browsers without SIMD use the portable runtime. */ }
  const runtime = `hands_solution_${simd ? 'simd_' : ''}wasm_bin`;
  const files = ['hands.js', `${runtime}.js`, `${runtime}.wasm`, 'hands_solution_packed_assets_loader.js',
    'hands_solution_packed_assets.data', `hand_landmark_${lowPower ? 'lite' : 'full'}.tflite`, 'hands.binarypb'];
  for (const file of files) {
    const href = handTrackingAssetUrl(file);
    if (preloaded.has(href)) continue;
    const link = document.createElement('link');
    link.rel = 'preload';
    link.as = file.endsWith('.js') ? 'script' : 'fetch';
    link.fetchPriority = file.endsWith('.js') ? 'high' : 'low';
    link.crossOrigin = 'anonymous';
    link.href = href;
    document.head.appendChild(link);
    preloaded.add(href);
  }
};
