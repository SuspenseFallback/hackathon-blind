// Records one spoken question from the microphone and returns it as a small WAV.
// Used when the browser's own speech recognition isn't available or can't reach
// its server (common on Mac: Brave/Arc/Firefox, or a VPN blocking Google's
// speech service). The audio goes to Gemini, which understands it directly.

import { RECORD_MAX_MS, RECORD_SILENCE_MS, RECORD_NO_SPEECH_MS, RECORD_SAMPLE_RATE } from '../constants.js';


export const canRecord = Boolean(navigator.mediaDevices?.getUserMedia && (window.AudioContext || window.webkitAudioContext));

/**
 * Records until the speaker stops talking (silenceMs of quiet after speech),
 * or maxMs. Always settles: resolves { wav (base64) | null, heardSpeech, error }.
 * audioContext: an already-unlocked context to record with (needed on iPhone, where a
 * context created outside a tap stays suspended and records nothing). Left open after.
 */
export async function recordQuestion({ maxMs = RECORD_MAX_MS, silenceMs = RECORD_SILENCE_MS, noSpeechMs = RECORD_NO_SPEECH_MS, audioContext = null } = {}) {
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } });
  } catch (e) {
    return { wav: null, heardSpeech: false, error: e.name === 'NotAllowedError' ? 'not-allowed' : 'no-microphone' };
  }
  const ownContext = !audioContext;
  const ctx = audioContext ?? new (window.AudioContext || window.webkitAudioContext)();
  try { await ctx.resume?.(); } catch {} // a suspended context would record silence
  const source = ctx.createMediaStreamSource(stream);
  // ScriptProcessor is old but works everywhere (Chrome, Safari, Firefox).
  const proc = ctx.createScriptProcessor(4096, 1, 1);
  const chunks = [];
  const start = performance.now();
  const voice = createVoiceDetector({ maxMs, silenceMs, noSpeechMs });

  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      proc.disconnect();
      source.disconnect();
      stream.getTracks().forEach((t) => t.stop()); // release the microphone
      if (ownContext) ctx.close();
      // Only a truly silent recording is dropped. Anything else goes to Gemini, which is far
      // better at telling a quiet question from background noise than a loudness rule.
      if (!voice.anySound) return resolve({ wav: null, heardSpeech: false, error: null });
      const samples = normalize(downsample(concat(chunks), ctx.sampleRate, RECORD_SAMPLE_RATE));
      resolve({ wav: encodeWav(samples, RECORD_SAMPLE_RATE), heardSpeech: voice.heardSpeech, error: null });
    };

    proc.onaudioprocess = (e) => {
      const data = e.inputBuffer.getChannelData(0);
      chunks.push(new Float32Array(data));
      const rms = Math.sqrt(data.reduce((a, v) => a + v * v, 0) / data.length);
      if (voice.push(rms, performance.now() - start) === 'done') finish();
    };
    source.connect(proc);
    proc.connect(ctx.destination); // required for onaudioprocess to fire (outputs silence)
    setTimeout(finish, maxMs + 500); // hard stop, in case audio processing stalls
  });
}

/**
 * Decides when a spoken question has ended, from the loudness (RMS) of each audio chunk.
 * push(rms, msSinceStart) returns 'continue' or 'done'.
 *
 * The room's background level is the QUIETEST moment so far (not the loudest): people
 * start talking right after the beep, and a "loudest moment" would mistake their own
 * voice (or the beep) for background noise, after which nothing counts as speech.
 * Whenever a quieter moment turns up, everything recorded so far is checked again, so
 * speech that started before any quiet moment is still recognised as speech.
 */
export function createVoiceDetector({ maxMs = RECORD_MAX_MS, silenceMs = RECORD_SILENCE_MS, noSpeechMs = RECORD_NO_SPEECH_MS } = {}) {
  const SKIP_MS = 150; // ignore the start beep
  const MIN_SPEECH = 0.008; // quietest level that can count as speech (phones' noise suppression is strong)
  const MIN_SOUND = 0.002; // below this the microphone is effectively silent
  const history = []; // [msSinceStart, rms]
  let floor = Infinity, lastLoud = -1;
  const state = {
    heardSpeech: false,
    anySound: false,
    push(rms, t) {
      if (t >= SKIP_MS) {
        history.push([t, rms]);
        if (rms > 0.0003) floor = Math.min(floor, rms); // not the microphone's start-up zeros
        if (rms > MIN_SOUND) state.anySound = true;
        const bar = Math.max(MIN_SPEECH, Number.isFinite(floor) ? floor * 2.5 : 0);
        lastLoud = -1;
        for (const [ht, hr] of history) if (hr > bar) lastLoud = ht;
        state.heardSpeech = lastLoud >= 0;
      }
      if (t > maxMs) return 'done';
      if (state.heardSpeech && t - lastLoud > silenceMs) return 'done'; // stopped talking
      if (!state.heardSpeech && t > noSpeechMs) return 'done'; // never said anything
      return 'continue';
    },
  };
  return state;
}

/** Raises a quiet recording so its loudest point is near full scale (at most 16x louder). */
export function normalize(samples) {
  let peak = 0;
  for (const v of samples) peak = Math.max(peak, Math.abs(v));
  if (!peak) return samples;
  const gain = Math.min(16, 0.9 / peak);
  if (gain <= 1) return samples;
  return samples.map((v) => v * gain);
}

function concat(chunks) {
  const out = new Float32Array(chunks.reduce((n, c) => n + c.length, 0));
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

export function downsample(samples, fromRate, toRate) {
  if (fromRate === toRate) return samples;
  const ratio = fromRate / toRate;
  const out = new Float32Array(Math.floor(samples.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const a = Math.floor(i * ratio), b = Math.min(samples.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = a; j < b; j++) sum += samples[j];
    out[i] = sum / Math.max(1, b - a); // average = simple low-pass
  }
  return out;
}

/** 16-bit PCM mono WAV, base64. */
export function encodeWav(samples, rate) {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const str = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  let bin = '';
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
