// Facial emotion classifier: HSEmotion / EmotiEffLib `enet_b0_8_best_afew`
// (EfficientNet-B0 trained on AffectNet). Runs on-device with ONNX Runtime Web.
// 'ort-wasm-extern' (alias in vite.config.js) = ONNX Runtime that loads its small
// loader (.mjs) and binary (.wasm) from /ort/ instead of bundling them. Needed for
// the production build: ORT's helper threads load that loader file; with the
// bundled variant they'd load the whole app bundle and crash ("document is not defined").
import * as ort from 'ort-wasm-extern';

// Absolute URLs on purpose. In dev the loader is bundled (see vite.config.js), so only the .wasm is fetched.
ort.env.wasm.wasmPaths = import.meta.env.DEV
  ? { wasm: `${location.origin}/ort/ort-wasm-simd-threaded.wasm` }
  : { mjs: `${location.origin}/ort/ort-wasm-simd-threaded.mjs`, wasm: `${location.origin}/ort/ort-wasm-simd-threaded.wasm` };
ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1;

// Model output order (8-class AffectNet models).
export const EMOTIONS = ['anger', 'contempt', 'disgust', 'fear', 'happiness', 'neutral', 'sadness', 'surprise'];

const SIZE = 224;
const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];

export async function createEmotionModel(url = '/models/enet_b0_8_best_afew.onnx') {
  const session = await ort.InferenceSession.create(url, {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
  });
  const inputName = session.inputNames[0];
  const outputName = session.outputNames[0];

  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const input = new Float32Array(3 * SIZE * SIZE); // reused every call
  const plane = SIZE * SIZE;

  let busy = false;

  /**
   * source: <video>, <img> or <canvas>. box: normalized {x,y,w,h} of the face.
   * Returns { probs: {emotion: p}, ms } or null if already busy.
   */
  async function classify(source, box) {
    if (busy) return null;
    busy = true;
    try {
      const t0 = performance.now();
      const sw = source.videoWidth || source.naturalWidth || source.width;
      const sh = source.videoHeight || source.naturalHeight || source.height;
      // Square crop around the face, slightly padded (like the training crops).
      const side = Math.max(box.w * sw, box.h * sh) * 1.15;
      const cx = (box.x + box.w / 2) * sw, cy = (box.y + box.h / 2) * sh;
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, SIZE, SIZE);
      ctx.drawImage(source, cx - side / 2, cy - side / 2, side, side, 0, 0, SIZE, SIZE);

      const px = ctx.getImageData(0, 0, SIZE, SIZE).data;
      for (let i = 0, j = 0; i < plane; i++, j += 4) {
        input[i] = (px[j] / 255 - MEAN[0]) / STD[0];
        input[plane + i] = (px[j + 1] / 255 - MEAN[1]) / STD[1];
        input[2 * plane + i] = (px[j + 2] / 255 - MEAN[2]) / STD[2];
      }
      const out = await session.run({ [inputName]: new ort.Tensor('float32', input, [1, 3, SIZE, SIZE]) });
      const logits = out[outputName].data;

      // softmax
      const max = Math.max(...logits);
      const exps = Array.from(logits, (l) => Math.exp(l - max));
      const sum = exps.reduce((a, b) => a + b, 0);
      const probs = {};
      EMOTIONS.forEach((e, i) => (probs[e] = exps[i] / sum));
      return { probs, ms: performance.now() - t0 };
    } finally {
      busy = false;
    }
  }

  return { classify, get busy() { return busy; } };
}
