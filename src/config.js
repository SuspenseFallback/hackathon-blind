// ============================================================================
//  FEATURE SWITCHES: flip to true/false to turn features on or off.
// ============================================================================
export const FEATURES = {
  // VOICE QUESTIONS
  // Hold the screen (or press Q) and ask out loud, e.g. "Is she looking at me?".
  // Online: Gemini answers from the camera frame. Offline: a simpler on-device answer.
  // When ON, gestures change: hold = ask, double tap = pause.
  // When OFF: hold = pause (no double tap).
  voiceQuestions: true,

  // ACTIONABLE SOCIAL CUES
  // Tells the user things they can respond to:
  //  - on-device: "talking to you", "talking to someone else", "holding out a hand"
  //  - Gemini prompt: leads with actions (handshake, handing you something, waiting for you)
  //  - online scan: every ACTIONABLE_SCAN_MS, Gemini quietly checks for something
  //    to respond to, and stays silent if there's nothing (costs ~1 call per scan).
  actionableCues: true,

  // KOKORO NEURAL VOICE
  // A more natural, human-sounding voice, generated on the phone's GPU (works offline).
  // First launch downloads the voice model (~326MB) from Hugging Face; after that
  // it's cached in the browser. Until it's ready, or if a sentence takes longer than
  // KOKORO.maxWaitMs, the phone's built-in voice is used instead.
  // Measured on an M2 laptop: ~0.8-1.2s per sentence on GPU, ~6s on CPU.
  // OFF by default: too slow on our Android test phone for live announcements.
  // When OFF: the phone's built-in voice only (instant, more robotic), and nothing is downloaded.
  kokoroVoice: false,
};

// Built-in voice. The app picks the most natural voice on the phone automatically
// (see core/voice-pick.js; the browser console lists every voice on the device).
export const VOICE = {
  preferredName: null, // e.g. 'Google UK English Female' or 'en-us-x-tpf-local' to force one
  rate: 1.0, // 1 = normal speed. Slightly slower sounds less robotic than fast.
  pitch: 1.0,
  varied: true, // vary the wording so repeated announcements don't sound canned
};

export const KOKORO = {
  voice: 'af_heart', // others: af_bella, af_nicole, am_michael, am_fenrir, bf_emma, bm_george
  // 'webgpu' runs on the phone's GPU (much faster; needs WebGPU + the larger fp32 model, ~326MB).
  // 'wasm' runs on the CPU (q8 model, ~90MB) but is too slow for live use (~6s/sentence on an M2).
  device: 'webgpu',
  dtype: 'fp32', // webgpu: 'fp32' · wasm: 'q8'
  speed: 1.0,
  maxWaitMs: 2500, // if the first audio isn't ready by then, use the built-in voice
  threads: 1, // CPU threads (wasm only). More than 1 hangs inside a Web Worker.
};

// How often the online actionable scan runs while people are in view.
export const ACTIONABLE_SCAN_MS = 8000;
