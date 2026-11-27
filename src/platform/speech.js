// Text-to-speech. Uses the Kokoro neural voice when enabled and ready
// (FEATURES.kokoroVoice), otherwise the phone's built-in voices. Both work offline.
import { FEATURES, KOKORO, VOICE } from '../config.js';
import { createKokoroVoice } from './kokoro.js';
import { pickVoice } from '../core/voice-pick.js';

const synth = window.speechSynthesis;
export const kokoro = FEATURES.kokoroVoice ? createKokoroVoice(KOKORO) : null;

/** Must be called from a tap on iOS, or later speech is blocked. */
export function unlockSpeech() {
  kokoro?.unlock();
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
const estimateMs = (text) => 1500 + text.split(/\s+/).length * 450;

export function speak(text, { interrupt = true } = {}) {
  if (kokoro?.state.ready) {
    if (interrupt) synth.cancel();
    // Too slow for this sentence? Say it with the built-in voice instead.
    const ok = kokoro.speak(text, { interrupt, onTooSlow: () => systemSpeak(text, { interrupt: true }) });
    if (ok) return;
  }
  if (interrupt) kokoro?.stop();
  systemSpeak(text, { interrupt });
}

// Pick the most natural built-in voice. Voices load asynchronously on some
// browsers, so re-pick when the list changes.
let chosenVoice = null;
function chooseVoice() {
  const voices = synth.getVoices();
  if (!voices.length) return;
  chosenVoice = pickVoice(voices, { userLang: navigator.language || 'en-US', preferredName: VOICE.preferredName });
  console.info('Voices on this device:', voices.map((v) => `${v.name} (${v.lang})`).join(' | '));
  console.info('Using voice:', chosenVoice?.name);
}
chooseVoice();
synth.addEventListener?.('voiceschanged', chooseVoice);
export const voiceName = () => chosenVoice?.name ?? 'default';

/** The phone's built-in voice. */
function systemSpeak(text, { interrupt = true } = {}) {
  if (interrupt) synth.cancel();
  // Android sometimes gets stuck with a queued ("pending") utterance that never plays.
  else if (synth.pending && !synth.speaking) synth.cancel();

  const u = new SpeechSynthesisUtterance(text);
  if (chosenVoice) {
    u.voice = chosenVoice;
    u.lang = chosenVoice.lang;
  }
  u.rate = VOICE.rate;
  u.pitch = VOICE.pitch;
  u.onend = u.onerror = () => {
    if (lastUtterance === u) speakingUntil = 0;
  };
  const start = interrupt ? performance.now() : Math.max(performance.now(), speakingUntil);
  speakingUntil = start + estimateMs(text);
  lastUtterance = u;
  // Chrome on Android can drop an utterance spoken in the same tick as cancel().
  if (interrupt) setTimeout(() => synth.speak(u), 60);
  else synth.speak(u);
}

export function vibrate(pattern) {
  navigator.vibrate?.(pattern); // Android only; iOS ignores it
}

export const isSpeaking = () => performance.now() < speakingUntil || Boolean(kokoro?.isSpeaking());

// Short tones (earcons): faster than words for "I'm listening" / "done".
let audioCtx = null;
export function unlockAudio() {
  audioCtx ??= new (window.AudioContext || window.webkitAudioContext)();
  audioCtx.resume?.();
}
export function beep(freq = 880, ms = 120) {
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
  kokoro?.stop();
  synth.cancel();
  speakingUntil = 0;
  lastUtterance = null;
}
