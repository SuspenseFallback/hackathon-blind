// Face fingerprints with SFace (OpenCV Zoo, Apache 2.0), on-device via ONNX Runtime.
// The face is lined up (eyes, nose, mouth) onto SFace's standard 112x112 layout,
// then the model turns it into 128 numbers. Two fingerprints of the same person
// point in nearly the same direction (high cosine similarity).
// Fingerprints never leave the phone: they're only kept in memory (see core/face-id.js).
import { ort, runExclusive } from './ort.js';
import { timed } from './model-stats.js';
import { fivePoints, eyeDistance, headTurn, similarityTransform, normalize } from '../core/face-id.js';
import { FACE_ID_INPUT_SIZE as SIZE, FACE_ID_MIN_EYE_PX, FACE_ID_MAX_TURN } from '../constants.js';

export async function createFaceIdModel(url = '/models/face_recognition_sface_2021dec_int8.onnx') {
  const session = await ort.InferenceSession.create(url, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
  const inputName = session.inputNames[0];
  const outputName = session.outputNames[0];

  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const input = new Float32Array(3 * SIZE * SIZE);
  const plane = SIZE * SIZE;
  let busy = false;

  /**
   * Is this a good enough view of the face for a reliable fingerprint?
   * Returns { ok, reason, points }.
   */
  function checkView(source, landmarks) {
    const W = source.videoWidth || source.naturalWidth || source.width;
    const H = source.videoHeight || source.naturalHeight || source.height;
    if (!landmarks || landmarks.length < 478) return { ok: false, reason: 'no iris points' };
    const points = fivePoints(landmarks, W, H);
    if (eyeDistance(points) < FACE_ID_MIN_EYE_PX) return { ok: false, reason: 'too far', points };
    if (headTurn(points) > FACE_ID_MAX_TURN) return { ok: false, reason: 'turned away', points };
    return { ok: true, points };
  }

  /**
   * Fingerprint of one face. Returns { embedding (length-1 Float32Array), ms },
   * or null if busy / the view isn't good enough.
   */
  async function embed(source, landmarks) {
    if (busy) return null;
    const view = checkView(source, landmarks);
    if (!view.ok) return null;
    busy = true;
    try {
      const t0 = performance.now();
      // Line the face up with the template: rotate, scale and shift the camera image.
      const { a, b, tx, ty } = similarityTransform(view.points);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, SIZE, SIZE);
      ctx.setTransform(a, b, -b, a, tx, ty);
      ctx.drawImage(source, 0, 0);
      ctx.setTransform(1, 0, 0, 1, 0, 0);

      // SFace wants raw 0..255 RGB values, channel by channel.
      const px = ctx.getImageData(0, 0, SIZE, SIZE).data;
      for (let i = 0, j = 0; i < plane; i++, j += 4) {
        input[i] = px[j];
        input[plane + i] = px[j + 1];
        input[2 * plane + i] = px[j + 2];
      }
      const out = await runExclusive(() => timed('face fingerprint', () => session.run({ [inputName]: new ort.Tensor('float32', input, [1, 3, SIZE, SIZE]) })));
      return { embedding: normalize(out[outputName].data), ms: performance.now() - t0 };
    } finally {
      busy = false;
    }
  }

  return { embed, checkView, alignedCanvas: canvas, get busy() { return busy; } };
}
