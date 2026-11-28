// Text-to-speech with the phone's own default voice (the one the user chose in
// their system settings, with their speed and pitch). Works offline.

import { SPEECH_BASE_MS, SPEECH_MS_PER_WORD, ANDROID_SPEAK_DELAY_MS, LISTEN_START_TONE_HZ, VOICE } from '../constants.js';

const synth = window.speechSynthesis;

// iPhone/iPad (iPadOS reports itself as a Mac, but has a touch screen).
export const IS_IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
/** Speed of the device's own voice. Apple's voice sounds faster than Android's at the same rate. */
const RATE = IS_IOS ? VOICE.iphoneRate : VOICE.rate;

/** Must be called from a tap on iOS, or later speech is blocked. */
export function unlockSpeech() {
  const u = new SpeechSynthesisUtterance(' ');
  u.volume = 0;
  synth.speak(u);
}

// We track "am I speaking?" ourselves. Chrome on Android can leave
// speechSynthesis.speaking/pending stuck at true after an interrupted
// utterance, which would make the app think it's talking forever and go silent.
// So: our own flag, cleared by the utterance's end event OR by a time limit
// estimated from the text length, whichever comes first.
let speakingUntil = 0;
let lastUtterance = null;
let delayedSpeak = null; // the short Android delay below; cancelled by stopSpeaking()
const estimateMs = (text) => SPEECH_BASE_MS + (text.split(/\s+/).length * SPEECH_MS_PER_WORD) / RATE;

export function speak(text, { interrupt = true } = {}) {
  if (interrupt) synth.cancel();
  // Android sometimes gets stuck with a queued ("pending") utterance that never plays.
  else if (synth.pending && !synth.speaking) synth.cancel();

  const u = new SpeechSynthesisUtterance(text);
  u.rate = RATE; // the phone's own voice, just faster
  u.onend = u.onerror = () => {
    if (lastUtterance === u) speakingUntil = 0;
  };
  const start = interrupt ? performance.now() : Math.max(performance.now(), speakingUntil);
  speakingUntil = start + estimateMs(text);
  lastUtterance = u;
  // Chrome on Android can drop an utterance spoken in the same tick as cancel().
  if (interrupt) {
    clearTimeout(delayedSpeak);
    delayedSpeak = setTimeout(() => {
      delayedSpeak = null;
      synth.speak(u);
    }, ANDROID_SPEAK_DELAY_MS);
  } else synth.speak(u);
}

export function vibrate(pattern) {
  navigator.vibrate?.(pattern); // Android only; iOS ignores it
}

export const isSpeaking = () => performance.now() < speakingUntil;

// Short tones (earcons): faster than words for "I'm listening" / "done".
let audioCtx = null;
export function unlockAudio() {
  audioCtx ??= new (window.AudioContext || window.webkitAudioContext)();
  audioCtx.resume?.();
}
/**
 * The app's one audio context, unlocked by the start tap. iPhone keeps a context
 * made outside a tap switched off ("suspended"), so the microphone recorder uses this one.
 */
export function getAudioContext() {
  if (audioCtx?.state === 'suspended') audioCtx.resume?.();
  return audioCtx;
}
export function beep(freq = LISTEN_START_TONE_HZ, ms = 120) {
  if (!audioCtx) return;
  const osc = audioCtx.createOscillator(), gain = audioCtx.createGain();
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0.15, audioCtx.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + ms / 1000);
  osc.connect(gain).connect(audioCtx.destination);
  osc.start();
  osc.stop(audioCtx.currentTime + ms / 1000);
}

export function stopSpeaking() {
  // Also cancel a sentence still waiting out the Android delay, or it would start
  // right after we stopped everything (e.g. talking over a voice question).
  clearTimeout(delayedSpeak);
  delayedSpeak = null;
  synth.cancel();
  speakingUntil = 0;
  lastUtterance = null;
}
