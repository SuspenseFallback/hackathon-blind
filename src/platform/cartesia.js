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
    const audio = new Audio(url);
    audio.preservesPitch = true; // faster, not higher-pitched
    audio.playbackRate = playbackRate;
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
      const audio = activeAudio;
      const finish = activeFinish;
      activeAudio = null;
      activeFinish = null;
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      finish?.(new DOMException('Speech interrupted', 'AbortError'));
    }
  }

  return {
    state,
    checkAvailability,
    speak,
    stop,
    isSpeaking: () => state.pending > 0,
  };
}
