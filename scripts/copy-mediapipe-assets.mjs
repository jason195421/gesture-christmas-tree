import { copyFileSync, mkdirSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const source = dirname(require.resolve('@mediapipe/hands/package.json'));
const destination = new URL('../public/mediapipe/hands/', import.meta.url);
mkdirSync(destination, { recursive: true });
for (const file of readdirSync(source)) {
  if (/\.(js|wasm|data|tflite|binarypb)$/.test(file)) {
    copyFileSync(join(source, file), new URL(file, destination));
  }
}
