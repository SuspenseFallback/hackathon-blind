// Copies the MediaPipe WASM runtime into public/ and downloads the models,
// so the app loads everything from our own server (no CDN needed at demo time).
import { cpSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';

const wasmSrc = 'node_modules/@mediapipe/tasks-vision/wasm';
const wasmDest = 'public/mediapipe/wasm';
const modelsDir = 'public/models';

const MODELS = {
  'face_landmarker.task':
    'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
  'pose_landmarker_lite.task':
    'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
  'gesture_recognizer.task':
    'https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task',
  // HSEmotion / EmotiEffLib (AffectNet, 8 emotions, 224x224 input)
  // SFace face recognition (OpenCV Zoo, Apache 2.0): face "fingerprints", int8 (~10MB)
  'face_recognition_sface_2021dec_int8.onnx':
    'https://media.githubusercontent.com/media/opencv/opencv_zoo/main/models/face_recognition_sface/face_recognition_sface_2021dec_int8.onnx',
  'enet_b0_8_best_afew.onnx':
    'https://github.com/sb-ai-lab/EmotiEffLib/raw/main/models/affectnet_emotions/onnx/enet_b0_8_best_afew.onnx',
};

// ONNX Runtime Web's wasm binaries, served locally too.
const ortSrc = 'node_modules/onnxruntime-web/dist';
const ortDest = 'public/ort';
if (existsSync(ortSrc)) {
  mkdirSync(ortDest, { recursive: true });
  // Only the plain SIMD+threads loader + binary (see platform/emotion.js).
  for (const f of ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']) cpSync(`${ortSrc}/${f}`, `${ortDest}/${f}`);
  console.log('[assets] copied onnxruntime wasm');
}

if (existsSync(wasmSrc)) {
  mkdirSync(wasmDest, { recursive: true });
  // Only the (non-module) variant FilesetResolver.forVisionTasks loads by default.
  for (const f of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm']) cpSync(`${wasmSrc}/${f}`, `${wasmDest}/${f}`);
  console.log('[assets] copied MediaPipe wasm');
}

mkdirSync(modelsDir, { recursive: true });
for (const [name, url] of Object.entries(MODELS)) {
  const dest = `${modelsDir}/${name}`;
  if (existsSync(dest)) continue;
  console.log(`[assets] downloading ${name}...`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to download ${url}: ${res.status}`);
  writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
}
console.log('[assets] ready');
