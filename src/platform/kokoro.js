// Kokoro neural voice (FEATURES.kokoroVoice): natural-sounding, fully on-device.
// Generates audio in a worker, plays it with Web Audio, sentence by sentence.
// The caller falls back to the phone's built-in voice if Kokoro is still
// loading, failed, or too slow for a given sentence.

const MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX';

export function createKokoroVoice({ voice = 'af_heart', device = 'webgpu', dtype = 'fp32', speed = 1, maxWaitMs = 2500, threads = 1 } = {}) {
  const state = { ready: false, failed: false, loadPct: 0, lastGenMs: null, error: null };
  let ctx = null;
  let nextId = 0;
  let nextStart = 0; // AudioContext time when the queued audio finishes
  let sources = [];
  const pending = new Map(); // id -> { chunksLeft, deadline, firstTimer, onTooSlow, gotFirst }

  const worker = new Worker(new URL('./kokoro-worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = (e) => {
    const m = e.data;
    if (m.type === 'progress') state.loadPct = m.pct;
    else if (m.type === 'stage') { state.stage = m.stage; console.info('Kokoro:', m.stage); }
    else if (m.type === 'ready') { state.ready = true; state.loadPct = 100; console.info(`Kokoro ready (warm-up ${m.warmMs.toFixed(0)}ms)`); }
    else if (m.type === 'error') { state.failed = true; state.error = m.message; console.warn('Kokoro failed to load:', m.message); }
    else if (m.type === 'audio') play(m);
    else if (m.type === 'failed' || m.type === 'skipped') finish(m.id, m.type === 'failed');
  };
  worker.onerror = (e) => { state.failed = true; state.error = e.message; console.warn('Kokoro worker error', e); };
  // WebGPU missing (older phones): fall back to the CPU model.
  const useGpu = device === 'webgpu' && 'gpu' in navigator;
  state.device = useGpu ? 'webgpu' : 'wasm';
  worker.postMessage({ type: 'init', wasmBase: `${location.origin}/kokoro-ort/`, modelId: MODEL_ID, device: state.device, dtype: useGpu ? dtype : 'q8', voice, threads });

  /** Must be called from a user gesture (Start tap) so audio is allowed to play. */
  function unlock() {
    ctx ??= new (window.AudioContext || window.webkitAudioContext)();
    ctx.resume?.();
  }

  /**
   * Speak text. onTooSlow() is called (and this request dropped) if the first
   * sentence isn't ready within maxWaitMs, so the caller can use the system voice.
   */
  function speak(text, { interrupt = true, onTooSlow } = {}) {
    if (!state.ready || !ctx) return false;
    const id = ++nextId;
    if (interrupt) stop(id);
    const sentences = splitSentences(text);
    const entry = {
      chunksLeft: sentences.length,
      deadline: performance.now() + maxWaitMs + sentences.length * 4000, // self-heal if the worker hangs
      gotFirst: false,
      onTooSlow,
      firstTimer: setTimeout(() => {
        if (entry.gotFirst) return;
        worker.postMessage({ type: 'cancel', below: id + 1 });
        pending.delete(id);
        onTooSlow?.();
      }, maxWaitMs),
    };
    pending.set(id, entry);
    worker.postMessage({ type: 'speak', id, sentences, voice, speed });
    return true;
  }

  function play({ id, audio, rate, last, ms }) {
    const entry = pending.get(id);
    if (!entry || !ctx) return; // interrupted or timed out
    entry.gotFirst = true;
    clearTimeout(entry.firstTimer);
    state.lastGenMs = ms;
    const buf = ctx.createBuffer(1, audio.length, rate);
    buf.copyToChannel(audio, 0);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    const at = Math.max(ctx.currentTime + 0.02, nextStart);
    src.start(at);
    nextStart = at + buf.duration;
    sources.push(src);
    src.onended = () => (sources = sources.filter((s) => s !== src));
    if (--entry.chunksLeft <= 0 || last) finish(id);
  }

  function finish(id) {
    const entry = pending.get(id);
    if (entry) clearTimeout(entry.firstTimer);
    pending.delete(id);
  }

  /** Stop everything playing or queued (requests with id < below are dropped). */
  function stop(below = nextId + 1) {
    worker.postMessage({ type: 'cancel', below });
    for (const [id, entry] of pending) if (id < below) { clearTimeout(entry.firstTimer); pending.delete(id); }
    for (const s of sources) { try { s.stop(); } catch {} }
    sources = [];
    nextStart = 0;
  }

  function isSpeaking() {
    const now = performance.now();
    for (const [id, entry] of pending) if (now > entry.deadline) pending.delete(id); // self-heal
    return pending.size > 0 || (ctx && ctx.currentTime < nextStart);
  }

  return { speak, stop, isSpeaking, unlock, state };
}

/** Short chunks = first audio sooner. */
export function splitSentences(text) {
  return text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}
