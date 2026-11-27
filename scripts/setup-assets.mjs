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
  // HSEmotion / EmotiEffLib (AffectNet, 8 emotions, 224x224 input)
  'enet_b0_8_best_afew.onnx':
    'https://github.com/sb-ai-lab/EmotiEffLib/raw/main/models/affectnet_emotions/onnx/enet_b0_8_best_afew.onnx',
};

// ONNX Runtime Web's wasm binaries, served locally too.
const ortSrc = 'node_modules/onnxruntime-web/dist';
const ortDest = 'public/ort';
if (existsSync(ortSrc)) {
  mkdirSync(ortDest, { recursive: true });
  for (const f of readdirSync(ortSrc)) {
    if (f.startsWith('ort-wasm') && (f.endsWith('.wasm') || f.endsWith('.mjs'))) cpSync(`${ortSrc}/${f}`, `${ortDest}/${f}`);
  }
  console.log('[assets] copied onnxruntime wasm');
}

if (existsSync(wasmSrc)) {
  mkdirSync(wasmDest, { recursive: true });
  cpSync(wasmSrc, wasmDest, { recursive: true });
  console.log('[assets] copied MediaPipe wasm');
}

// Kokoro voice runtime: the ONNX Runtime files shipped with @huggingface/transformers
// (used by kokoro-js). Served locally so the voice never depends on a CDN.
const KOKORO_ORT_DIR = 'public/kokoro-ort';
const tfDist = 'node_modules/@huggingface/transformers/dist';
if (existsSync(tfDist)) {
  mkdirSync(KOKORO_ORT_DIR, { recursive: true });
  for (const f of readdirSync(tfDist)) if (f.startsWith('ort-wasm')) cpSync(`${tfDist}/${f}`, `${KOKORO_ORT_DIR}/${f}`);
  console.log('[assets] copied kokoro runtime');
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
