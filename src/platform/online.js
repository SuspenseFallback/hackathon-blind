import { FRAME_MAX_SIZE, FRAME_JPEG_QUALITY, HEALTH_TIMEOUT_MS, HEALTH_RECHECK_MS, FAILURES_BEFORE_OFFLINE } from '../constants.js';

// Online mode: asks Gemini (through our /api proxy) to describe the scene.
// Always raced against a timeout; the caller falls back to the offline sentence.

// Access code for the deployed site: opened once as ...?code=abc, then remembered.
const urlCode = new URLSearchParams(location.search).get('code');
if (urlCode) {
  localStorage.setItem('access-code', urlCode);
  history.replaceState(null, '', location.pathname); // hide it from the address bar / screenshots
}
const accessHeaders = () => {
  const code = localStorage.getItem('access-code');
  return code ? { 'x-access-code': code } : {};
};

const frameCanvas = document.createElement('canvas');
const frameCtx = frameCanvas.getContext('2d');

/**
 * Downscaled JPEG (base64, no prefix) of the current frame with each person's
 * box and letter drawn on it, so Gemini knows who "Person A" is.
 */
export function captureLabeledFrame(video, people) {
  const vw = video.videoWidth || video.width, vh = video.videoHeight || video.height; // <video> or <canvas>
  const scale = FRAME_MAX_SIZE / Math.max(vw, vh);
  const w = (frameCanvas.width = Math.round(vw * scale));
  const h = (frameCanvas.height = Math.round(vh * scale));
  frameCtx.drawImage(video, 0, 0, w, h);

  frameCtx.lineWidth = 3;
  frameCtx.font = `bold ${Math.round(w / 22)}px sans-serif`;
  for (const p of people) {
    // Face box, padded to include the head
    const bx = (p.box.x - p.box.w * 0.15) * w, by = (p.box.y - p.box.h * 0.2) * h;
    const bw = p.box.w * 1.3 * w, bh = p.box.h * 1.4 * h;
    frameCtx.strokeStyle = '#ffeb3b';
    frameCtx.strokeRect(bx, by, bw, bh);
    const tag = `Person ${p.label}`;
    const tw = frameCtx.measureText(tag).width + 8;
    const th = Math.round(w / 22) + 6;
    frameCtx.fillStyle = '#ffeb3b';
    frameCtx.fillRect(bx, Math.max(0, by - th), tw, th);
    frameCtx.fillStyle = '#000';
    frameCtx.fillText(tag, bx + 4, Math.max(0, by - th) + th - 6);
  }
  return frameCanvas.toDataURL('image/jpeg', FRAME_JPEG_QUALITY).split(',')[1];
}

export function createOnlineDescriber() {
  const state = { available: false, enabled: true, model: null, lastMs: null, failures: 0, busy: false };

  async function checkHealth() {
    try {
      const r = await fetch('/api/health', { headers: accessHeaders(), signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS) });
      const j = await r.json();
      state.available = Boolean(j.online) && navigator.onLine;
      state.model = j.model;
      state.failures = 0;
    } catch {
      state.available = false;
    }
    return state.available;
  }
  checkHealth();
  setInterval(() => { if (!state.available) checkHealth(); }, HEALTH_RECHECK_MS);
  window.addEventListener('online', checkHealth);
  window.addEventListener('offline', () => (state.available = false));

  /**
   * Resolves to Gemini's text, or null on timeout/error (caller uses the draft).
   * force: run even if another call is in flight (the user asked; don't wait for a background scan).
   */
  async function describe(request, timeoutMs, { force = false, full = false } = {}) {
    if (!state.enabled || !state.available || (state.busy && !force)) return null;
    state.busy = true;
    const t0 = performance.now();
    try {
      const r = await fetch('/api/describe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...accessHeaders() },
        body: JSON.stringify(request),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.status);
      const body = await r.json();
      state.lastMs = performance.now() - t0;
      state.failures = 0;
      if (full) return body.text ? body : null; // { text, heard, model, ms }
      return body.text || null;
    } catch (e) {
      console.warn('Online describe failed, using offline sentence:', e.message || e);
      state.lastMs = null;
      // Two failures in a row: assume offline until the next health check.
      if (++state.failures >= FAILURES_BEFORE_OFFLINE) state.available = false;
      return null;
    } finally {
      state.busy = false;
    }
  }

  const usable = () => state.enabled && state.available;

  /** Fire-and-forget request that warms up the connection to Gemini. */
  function warmUp() {
    if (!state.enabled || !state.available) return;
    fetch('/api/describe', { method: 'POST', headers: { 'Content-Type': 'application/json', ...accessHeaders() }, body: '{"kind":"warmup"}' }).catch(() => {});
  }

  return { describe, checkHealth, warmUp, usable, state };
}
