import { timed } from './model-stats.js';
// Facial emotion classifier: HSEmotion / EmotiEffLib `enet_b0_8_best_afew`
// (EfficientNet-B0 trained on AffectNet). Runs on-device with ONNX Runtime Web.
import { ort, runExclusive } from './ort.js';
import { EMOTION_LABELS, EMOTION_INPUT_SIZE, EMOTION_INPUT_MEAN, EMOTION_INPUT_STD, EMOTION_FACE_PADDING } from '../constants.js';

export async function createEmotionModel(url = '/models/enet_b0_8_best_afew.onnx') {
  const session = await ort.InferenceSession.create(url, {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
  });
  const inputName = session.inputNames[0];
  const outputName = session.outputNames[0];

  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = EMOTION_INPUT_SIZE;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const input = new Float32Array(3 * EMOTION_INPUT_SIZE * EMOTION_INPUT_SIZE); // reused every call
  const plane = EMOTION_INPUT_SIZE * EMOTION_INPUT_SIZE;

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
      const side = Math.max(box.w * sw, box.h * sh) * EMOTION_FACE_PADDING;
      const cx = (box.x + box.w / 2) * sw, cy = (box.y + box.h / 2) * sh;
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, EMOTION_INPUT_SIZE, EMOTION_INPUT_SIZE);
      ctx.drawImage(source, cx - side / 2, cy - side / 2, side, side, 0, 0, EMOTION_INPUT_SIZE, EMOTION_INPUT_SIZE);

      const px = ctx.getImageData(0, 0, EMOTION_INPUT_SIZE, EMOTION_INPUT_SIZE).data;
      for (let i = 0, j = 0; i < plane; i++, j += 4) {
        input[i] = (px[j] / 255 - EMOTION_INPUT_MEAN[0]) / EMOTION_INPUT_STD[0];
        input[plane + i] = (px[j + 1] / 255 - EMOTION_INPUT_MEAN[1]) / EMOTION_INPUT_STD[1];
        input[2 * plane + i] = (px[j + 2] / 255 - EMOTION_INPUT_MEAN[2]) / EMOTION_INPUT_STD[2];
      }
      const out = await runExclusive(() => timed('emotion', () => session.run({ [inputName]: new ort.Tensor('float32', input, [1, 3, EMOTION_INPUT_SIZE, EMOTION_INPUT_SIZE]) })));
      const logits = out[outputName].data;

      // softmax
      const max = Math.max(...logits);
      const exps = Array.from(logits, (l) => Math.exp(l - max));
      const sum = exps.reduce((a, b) => a + b, 0);
      const probs = {};
      EMOTION_LABELS.forEach((e, i) => (probs[e] = exps[i] / sum));
      return { probs, ms: performance.now() - t0 };
    } finally {
      busy = false;
    }
  }

  return { classify, get busy() { return busy; } };
}
