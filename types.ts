export interface Landmark {
  x: number;
  y: number;
  z: number;
}

export interface Results {
  multiHandLandmarks: Landmark[][];
  multiHandedness: any[];
  image: any;
}

export interface HandsInterface {
  setOptions: (options: any) => void;
  onResults: (callback: (results: Results) => void) => void;
  send: (input: { image: HTMLVideoElement }) => Promise<void>;
  initialize: () => Promise<void>;
  close: () => Promise<void>;
}

declare global {
  interface Window {
    Hands?: new (config: { locateFile: (file: string) => string }) => HandsInterface;
  }
}
