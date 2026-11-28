import { encodeWav } from './recorder.js';

function accessHeaders() {
  const code = localStorage.getItem('access-code');
  return code ? { 'x-access-code': code } : {};
}

export function createCartesiaTts({ playbackRate = 1 } = {}) {
  const state = { available: false, error: null, pending: 0 };
  let generation = 0;
  let queue = Promise.resolve();
  let activeController = null;
  let activeAudio = null;
  let activeFinish = null;

  // ONE audio element, reused for every sentence. iPhone Safari only lets an audio
  // element play sound if that element was first started inside a tap; a new
  // `Audio()` created later (after the network request) is blocked with
  // NotAllowedError. So unlock() plays a short silence on it from the start tap,
  // and every sentence afterwards plays through that same, already-allowed element.
  // (Android and desktop browsers allow it either way.)
  const audio = typeof Audio === 'undefined' ? null : new Audio();
  if (audio) {
    audio.preload = 'auto';
    audio.setAttribute('playsinline', '');
  }
  let silentUrl = null;

  /** Call from inside a tap (start screen, the Cartesia switch). Safe to call often. */
  function unlock() {
    if (!audio || activeAudio) return; // already playing speech: it's unlocked
    silentUrl ??= `data:audio/wav;base64,${encodeWav(new Float32Array(800), 8000)}`; // 0.1 s of silence
    audio.src = silentUrl;
    audio.play().catch(() => {}); // only the tap matters; nothing to report if it fails
  }

  async function checkAvailability() {
    try {
      const response = await fetch('/api/tts', {
        headers: accessHeaders(),
        signal: AbortSignal.timeout(3000),
      });
      if (!response.ok) throw new Error(`Cartesia setup check failed (HTTP ${response.status})`);
      const result = await response.json();
      state.available = Boolean(result.available);
      state.error = state.available ? null : new Error('Set CARTESIA_API_KEY and CARTESIA_VOICE_ID on the server');
    } catch (error) {
      state.available = false;
      state.error = error;
    }
    return state.available;
  }

  function speak(text, { interrupt = true } = {}) {
    if (!state.available) return Promise.reject(state.error || new Error('Cartesia is unavailable'));
    if (interrupt) stop();

    const requestGeneration = generation;
    state.pending++;
    const run = () => requestGeneration === generation ? synthesizeAndPlay(text, requestGeneration) : undefined;
    const task = queue.then(run, run);
    queue = task.catch(() => {});
    return task.finally(() => {
      if (requestGeneration === generation) state.pending = Math.max(0, state.pending - 1);
    });
  }

  async function synthesizeAndPlay(text, requestGeneration) {
    const controller = new AbortController();
    activeController = controller;
    try {
      const response = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...accessHeaders() },
        body: JSON.stringify({ text }),
        signal: controller.signal,
      });
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw new Error(result.error || `Cartesia TTS failed (HTTP ${response.status})`);
      }
      const audioBlob = await response.blob();
      if (requestGeneration !== generation) return;
      await playBlob(audioBlob);
    } finally {
      if (activeController === controller) activeController = null;
    }
  }

  function playBlob(blob) {
    const url = URL.createObjectURL(blob);
    audio.src = url;
    // A new src resets the speed, so set it every time (faster, but not higher-pitched).
    audio.defaultPlaybackRate = playbackRate;
    audio.playbackRate = playbackRate;
    audio.preservesPitch = true;
    audio.webkitPreservesPitch = true; // older Safari
    activeAudio = audio;

    return new Promise((resolve, reject) => {
      let finished = false;
      const finish = (error) => {
        if (finished) return;
        finished = true;
        audio.onended = null;
        audio.onerror = null;
        if (activeAudio === audio) activeAudio = null;
        if (activeFinish === finish) activeFinish = null;
        URL.revokeObjectURL(url);
        if (error) reject(error);
        else resolve();
      };

      activeFinish = finish;
      audio.onended = () => finish();
      audio.onerror = () => finish(new Error('Cartesia audio playback failed'));
      audio.play().catch(finish);
    });
  }

  function stop() {
    generation++;
    state.pending = 0;
    activeController?.abort();
    activeController = null;

    if (activeAudio) {
      const finish = activeFinish;
      activeAudio = null;
      activeFinish = null;
      finish?.(new DOMException('Speech interrupted', 'AbortError')); // detaches its handlers first
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    }
  }

  return {
    state,
    checkAvailability,
    unlock,
    speak,
    stop,
    isSpeaking: () => state.pending > 0,
  };
}
