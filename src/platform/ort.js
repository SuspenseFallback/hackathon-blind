// ONNX Runtime Web, configured once and shared by every on-device model
// (emotion classifier, face recognition).
// 'ort-wasm-extern' (alias in vite.config.js) = ONNX Runtime that loads its small
// loader (.mjs) and binary (.wasm) from /ort/ instead of bundling them. Needed for
// the production build: ORT's helper threads load that loader file; with the
// bundled variant they'd load the whole app bundle and crash ("document is not defined").
import * as ort from 'ort-wasm-extern';
import { EMOTION_THREADS } from '../constants.js';

// Absolute URLs on purpose. In dev the loader is bundled (see vite.config.js), so only the .wasm is fetched.
ort.env.wasm.wasmPaths = import.meta.env.DEV
  ? { wasm: `${location.origin}/ort/ort-wasm-simd-threaded.wasm` }
  : { mjs: `${location.origin}/ort/ort-wasm-simd-threaded.mjs`, wasm: `${location.origin}/ort/ort-wasm-simd-threaded.wasm` };
ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(EMOTION_THREADS, navigator.hardwareConcurrency || 2) : 1;

// ONNX Runtime's web build runs one model at a time; this queue makes the
// emotion and face models take turns instead of colliding.
let queue = Promise.resolve();
export function runExclusive(fn) {
  const task = queue.then(fn, fn);
  queue = task.catch(() => {});
  return task;
}

export { ort };
