// Runs the Kokoro neural voice in a background thread, so generating speech
// never freezes the camera / face-detection loop (on the main thread it blocks
// everything for ~3s per sentence).
import { KokoroTTS } from 'kokoro-js';
import { env } from '@huggingface/transformers';

let tts = null;
let cancelBelow = 0; // requests with a lower id were interrupted: skip them
let chain = Promise.resolve(); // one generation at a time
const stage = (s) => self.postMessage({ type: 'stage', stage: s });
self.addEventListener('unhandledrejection', (e) => self.postMessage({ type: 'error', message: `unhandled: ${e.reason?.message || e.reason}` }));

self.onmessage = (e) => {
  const m = e.data;
  if (m.type === 'init') chain = chain.then(() => init(m));
  else if (m.type === 'cancel') cancelBelow = Math.max(cancelBelow, m.below);
  else if (m.type === 'speak') chain = chain.then(() => speak(m));
};

async function init({ wasmBase, modelId, device, dtype, voice, threads }) {
  try {
    // Absolute URL on purpose: Vite rewrites relative dynamic imports and breaks them.
    env.backends.onnx.wasm.wasmPaths = wasmBase;
    env.backends.onnx.wasm.numThreads = threads;
    stage(`loading model (${device}, ${dtype})`);
    let lastPct = -1;
    tts = await KokoroTTS.from_pretrained(modelId, {
      dtype,
      device,
      progress_callback: (p) => {
        if (p.status !== 'progress' || !p.total) return;
        const pct = Math.floor((p.loaded / p.total) * 100);
        if (pct !== lastPct && /onnx/.test(p.file || '')) self.postMessage({ type: 'progress', pct: (lastPct = pct) });
      },
    });
    stage('model loaded, warming up');
    const t0 = performance.now();
    await tts.generate('Ready.', { voice }); // warm-up (also downloads + caches the voice)
    self.postMessage({ type: 'ready', warmMs: performance.now() - t0 });
  } catch (err) {
    self.postMessage({ type: 'error', message: String(err?.message || err) });
  }
}

async function speak({ id, sentences, voice, speed }) {
  if (!tts) return;
  for (let i = 0; i < sentences.length; i++) {
    if (id < cancelBelow) return self.postMessage({ type: 'skipped', id });
    const t0 = performance.now();
    try {
      const out = await tts.generate(sentences[i], { voice, speed });
      const audio = out.audio;
      self.postMessage(
        { type: 'audio', id, index: i, last: i === sentences.length - 1, audio, rate: out.sampling_rate, ms: performance.now() - t0 },
        [audio.buffer]
      );
    } catch (err) {
      return self.postMessage({ type: 'failed', id, message: String(err?.message || err) });
    }
  }
}
