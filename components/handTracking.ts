import type { HandsInterface, Results } from '../types';
import { advanceHandTrackingCdn, HANDS_CDN_ROOTS, handTrackingAssetUrl, preloadHandTrackingAssets } from './handTrackingAssets';

export type CameraStatus = 'READY' | 'LOADING' | 'ACTIVE' | 'PAUSED' | 'ERROR';
let handsScript: Promise<NonNullable<Window['Hands']>> | null = null;

const loadHandsScript = () => new Promise<NonNullable<Window['Hands']>>((resolve, reject) => {
  const script = document.createElement('script');
  let settled = false;
  const fail = () => {
    if (settled) return;
    settled = true;
    clearTimeout(timeout);
    script.remove();
    reject(new Error('视觉模型加载失败，请检查网络后重试。'));
  };
  const timeout = window.setTimeout(fail, 20000);
  script.crossOrigin = 'anonymous';
  script.fetchPriority = 'high';
  script.src = handTrackingAssetUrl('hands.js');
  script.onload = () => {
    if (settled) return;
    if (!window.Hands) return fail();
    settled = true;
    clearTimeout(timeout);
    resolve(window.Hands);
  };
  script.onerror = fail;
  document.head.appendChild(script);
});

const loadHands = (lowPower: boolean) => {
  if (window.Hands) return Promise.resolve(window.Hands);
  if (handsScript) return handsScript;
  handsScript = (async () => {
    for (let attempt = 0; attempt < HANDS_CDN_ROOTS.length; attempt++) {
      preloadHandTrackingAssets(lowPower);
      try {
        return await loadHandsScript();
      } catch {
        advanceHandTrackingCdn();
      }
    }
    handsScript = null;
    throw new Error('视觉模型加载失败，请检查网络后重试。');
  })();
  return handsScript;
};

export const cameraErrorMessage = (error: unknown): string => {
  const name = (error as { name?: string })?.name;
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return '摄像头权限未开启。请在浏览器的网站设置中允许相机，再点击重试；App 内无法授权时，请用 Safari 或系统浏览器打开。';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') return '未找到摄像头，请连接摄像头后重试。';
  if (name === 'NotReadableError' || name === 'TrackStartError') return '摄像头可能被其他应用占用，请关闭占用相机的应用后重试。';
  return error instanceof Error ? error.message : '相机暂时不可用，请重新开启相机。';
};

/** Owns the stream and serializes inference so rendering can keep running. */
export class HandTrackingSession {
  private video: HTMLVideoElement;
  private onResults: (results: Results) => void;
  private onState: (status: CameraStatus, message?: string) => void;
  private lowPower: boolean;
  private generation = 0;
  private stream: MediaStream | null = null;
  private hands: HandsInterface | null = null;
  private handsReady: Promise<HandsInterface> | null = null;
  private busy: Promise<void> | null = null;
  private frameId = 0;
  private paused = false;
  private disposed = false;
  private preparing = false;
  private requested = false;
  private lastInferenceAt = 0;
  private lastVideoTime = -1;
  private inferenceCost = 0;

  constructor(video: HTMLVideoElement, options: {
    onResults: (results: Results) => void;
    onState: (status: CameraStatus, message?: string) => void;
    lowPower: boolean;
  }) {
    this.video = video;
    this.onResults = options.onResults;
    this.onState = options.onState;
    this.lowPower = options.lowPower;
    video.muted = true;
    video.defaultMuted = true;
    video.autoplay = true;
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.setAttribute('webkit-playsinline', '');
    video.addEventListener('pause', this.onPause);
    document.addEventListener('visibilitychange', this.onVisibility);
    window.addEventListener('pagehide', this.onPageHide);
  }

  private current(generation: number) {
    return !this.disposed && generation === this.generation;
  }

  private onPause = () => {
    if (!this.stream || !this.video.paused) return;
    this.paused = true;
    cancelAnimationFrame(this.frameId);
    this.onState('PAUSED', '相机已暂停，点击继续识别。');
  };

  private onVisibility = () => {
    if (!this.stream) return;
    if (document.hidden) {
      this.video.pause();
      this.onPause();
    } else {
      void this.resume();
    }
  };

  private onPageHide = () => {
    if (!this.requested) return;
    this.stop();
    this.onState('PAUSED', '点击继续，重新开启相机。');
  };

  /** Initialize one graph after playback starts; downloads have already begun. */
  private prepareHands(generation: number) {
    if (this.handsReady) return this.handsReady;

    this.onState('LOADING', '正在加载视觉模型…');
    const ready = (async () => {
      const Hands = await loadHands(this.lowPower);
      if (!this.current(generation)) throw new DOMException('模型加载已取消。', 'AbortError');

      // Keep every file in this graph on one CDN even if a later retry switches.
      const assetRoot = handTrackingAssetUrl('');
      const hands = new Hands({ locateFile: file => `${assetRoot}${file}` });
      this.hands = hands;
      hands.setOptions({ maxNumHands: 1, modelComplexity: this.lowPower ? 0 : 1, minDetectionConfidence: 0.6, minTrackingConfidence: 0.6 });
      hands.onResults(results => {
        if (this.current(generation) && !this.paused) this.onResults(results);
      });

      const initialization = hands.initialize();
      this.busy = initialization;
      let timeout: number;
      try {
        await Promise.race([
          initialization,
          new Promise<never>((_, reject) => { timeout = window.setTimeout(() => reject(new Error('视觉模型加载超时，请检查网络后重试。')), 120000); }),
        ]);
      } finally {
        clearTimeout(timeout!);
      }
      if (!this.current(generation)) throw new DOMException('模型加载已取消。', 'AbortError');
      if (this.busy === initialization) this.busy = null;
      return hands;
    })();

    this.handsReady = ready;
    void ready.catch(() => {
      if (this.handsReady === ready) this.handsReady = null;
    });
    return ready;
  }

  async start() {
    if (this.disposed) return;
    this.stop();
    const generation = this.generation;
    this.requested = true;
    this.onState('LOADING', '请允许摄像头权限…');
    try {
      if (!window.isSecureContext) throw new Error('手势识别需要 HTTPS。请使用安全链接打开；本地调试可使用 localhost。');
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('当前浏览器无法使用相机，请用 Safari 或系统浏览器打开。');

      // Request permission directly from the click, before loading the model.
      let stream: MediaStream;
      const permission = navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'user' }, width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24, max: 30 } },
      });
      // Resource hints fetch the large files while this script and the camera
      // permission resolve. Allocate the inference graph only after playback.
      const scriptReady = loadHands(this.lowPower);
      void scriptReady.catch(error => {
        if (!this.current(generation)) return;
        this.stop();
        this.onState('ERROR', cameraErrorMessage(error));
      });
      try {
        stream = await permission;
      } catch (error) {
        if (!this.current(generation)) return;
        if (!['OverconstrainedError', 'ConstraintNotSatisfiedError', 'NotFoundError'].includes((error as DOMException).name)) throw error;
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
      }
      if (!this.current(generation)) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      this.stream = stream;
      stream.getVideoTracks().forEach(track => track.addEventListener('ended', () => {
        if (!this.current(generation)) return;
        this.stop();
        this.onState('ERROR', '摄像头连接已中断，请重新开启相机。');
      }, { once: true }));
      this.video.srcObject = stream;
      if (document.hidden) {
        this.onState('PAUSED', '相机已暂停，返回页面后继续。');
        return;
      }
      await this.resume();
    } catch (error) {
      if (!this.current(generation)) return;
      this.stop();
      this.onState('ERROR', cameraErrorMessage(error));
    }
  }

  async resume() {
    if (this.disposed) return;
    if (!this.stream) return this.start();
    const generation = this.generation;
    let playing: Promise<void>;
    // Keep play() in the button's call stack for iOS low-power/autoplay rules.
    try {
      playing = this.video.play();
      await playing;
    } catch {
      if (this.current(generation)) {
        this.paused = true;
        this.onState('PAUSED', '相机播放被暂停，点击继续识别。');
      }
      return;
    }
    if (!this.current(generation)) return;
    this.paused = false;
    if (this.preparing) return;
    this.preparing = true;
    try {
      await this.prepareHands(generation);
      if (!this.current(generation)) return;
      if (this.paused || document.hidden) return;
      this.lastVideoTime = -1;
      this.onState('ACTIVE');
      cancelAnimationFrame(this.frameId);
      this.frameId = requestAnimationFrame(this.infer);
    } catch (error) {
      if (!this.current(generation)) return;
      this.stop();
      advanceHandTrackingCdn();
      this.onState('ERROR', cameraErrorMessage(error));
    } finally {
      if (this.current(generation)) this.preparing = false;
    }
  }

  private infer = async () => {
    if (!this.stream || this.paused || !this.hands || this.disposed) return;
    const generation = this.generation;
    const now = performance.now();
    if (!this.busy && this.video.readyState >= 2 && this.video.videoWidth > 0 && this.video.videoHeight > 0 &&
        this.video.currentTime !== this.lastVideoTime && now - this.lastInferenceAt >= Math.max(this.lowPower ? 50 : 33, this.inferenceCost * 1.5)) {
      this.lastInferenceAt = now;
      this.lastVideoTime = this.video.currentTime;
      try {
        this.busy = this.hands.send({ image: this.video });
        await this.busy;
        if (!this.current(generation)) return;
        this.busy = null;
        this.inferenceCost = this.inferenceCost * 0.8 + (performance.now() - now) * 0.2;
      } catch (error) {
        if (!this.current(generation)) return;
        this.stop();
        this.onState('ERROR', '手势识别暂时不可用，请重新开启相机。');
        console.error('Hand tracking failed', error);
        return;
      }
    }
    if (this.current(generation) && !this.paused) {
      cancelAnimationFrame(this.frameId);
      this.frameId = requestAnimationFrame(this.infer);
    }
  };

  stop() {
    this.generation++;
    this.paused = true;
    this.preparing = false;
    this.requested = false;
    cancelAnimationFrame(this.frameId);
    const stream = this.stream;
    this.stream = null;
    stream?.getTracks().forEach(track => track.stop());
    this.video.pause();
    this.video.srcObject = null;
    const hands = this.hands;
    const busy = this.busy;
    this.hands = null;
    this.handsReady = null;
    this.busy = null;
    // Never close a WASM graph while it is still processing a frame.
    if (hands) void Promise.resolve(busy).catch(() => {}).then(() => hands.close()).catch(console.error);
  }

  dispose() {
    this.disposed = true;
    this.stop();
    this.video.removeEventListener('pause', this.onPause);
    document.removeEventListener('visibilitychange', this.onVisibility);
    window.removeEventListener('pagehide', this.onPageHide);
  }
}
