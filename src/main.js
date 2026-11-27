// * imports

import { answerOffline } from './core/offline-answer.js';
import { keepScreenOn, startCamera } from './platform/camera.js';
import { createEmotionModel } from './platform/emotion.js';
import { canListen, listenOnce } from './platform/listen.js';
import { canRecord, recordQuestion } from './platform/recorder.js';
import { beep, isSpeaking as isDeviceSpeaking, speak, stopSpeaking, unlockAudio, unlockSpeech, vibrate } from './platform/speech.js';
import { createCartesiaTts } from './platform/cartesia.js';
import { createVisionModels, detectPeople } from './platform/vision.js';

import { createAnnouncer, positionOf, summarize } from './core/announcer.js';
import { matchHands, matchPose, updateCues } from './core/cues.js';
import { describeEmotion, smoothProbs, stabilize } from './core/emotion-fusion.js';
import { boxFromLandmarks } from './core/position.js';
import { createTracker } from './core/tracker.js';
import { captureLabeledFrame, createOnlineDescriber } from './platform/online.js';
import { installGestures } from './ui/gestures.js';
import { createOverlay } from './ui/overlay.js';

// * all constants imported here
import {
  CUE_LABELS, EMOTION_COLORS,
  EMOTION_HOLD_MS, EMOTION_MIN_INTERVAL_MS, FACE_FPS, FALLBACK_PROBS,
  FEATURES, INTRO_TIMEOUT_MS, LISTEN_END_TONE_HZ, LISTEN_START_TONE_HZ,
  PERSON_LETTERS, QUESTION_TIMEOUT_MS,
  SUMMARY_TIMEOUT_MS, VOICE,
} from './constants.js';


// * fetch elements here

const $ = (id) => document.getElementById(id);
const startScreen = $('start-screen');
const liveScreen = $('live-screen');
const video = $('video');
const caption = $('caption');
const cartesiaToggle = $('tts-toggle');

let vision = null;
let emotionModel = null;
let delegate = '';
const online = createOnlineDescriber();
const cartesiaTts = createCartesiaTts();
const cartesiaWasEnabled = localStorage.getItem('tts-provider') === 'cartesia';
let cartesiaEnabled = false;
cartesiaToggle.checked = false;
cartesiaTts.checkAvailability().then((available) => {
  cartesiaToggle.disabled = !available;
  cartesiaToggle.title = available ? 'Use Cartesia-generated speech' : cartesiaTts.state.error?.message || 'Cartesia is unavailable';
  if (available && cartesiaWasEnabled) {
    cartesiaEnabled = true;
    cartesiaToggle.checked = true;
  } else if (!available && cartesiaWasEnabled) {
    localStorage.setItem('tts-provider', 'device');
  }
});

cartesiaToggle.addEventListener('change', () => {
  cartesiaEnabled = cartesiaToggle.checked;
  localStorage.setItem('tts-provider', cartesiaEnabled ? 'cartesia' : 'device');
  stopAllSpeech();
  const message = cartesiaEnabled ? 'Cartesia voice enabled.' : 'Device voice enabled.';
  caption.textContent = message;
  caption.dataset.source = 'offline';
  announcer.markSpoken(clock());
  speak(message, { interrupt: true });
});

function isSpeaking() {
  return isDeviceSpeaking() || cartesiaTts.isSpeaking();
}

function stopAllSpeech() {
  stopSpeaking();
  cartesiaTts.stop();
}

// * 1. Load models as soon as the page opens, so "Start" is instant.
startScreen.disabled = true;

// async waiting to load vision and emotion model, then enable start button.
Promise.all([
  createVisionModels(),
  createEmotionModel().catch((e) => {
    console.error('Emotion model failed; using blendshapes only', e);
    return null;
  }),
])
  .then(([v, em]) => {
    vision = v;
    emotionModel = em;
    delegate = `${v.delegate}${em ? '' : ' · no emotion model'}`;
    $('start-status').textContent = 'Ready. Your camera will describe the people around you.';
    startScreen.disabled = false;
  })
  .catch((e) => {
    console.error(e);
    $('start-status').textContent = `Could not load the models: ${e.message}`;
  });

const overlay = createOverlay($('overlay'), video);
const tracker = createTracker();
const announcer = createAnnouncer({ varied: VOICE.varied });
// Person A, B, C... while they're in view. Someone who leaves and comes back gets
// a new letter (recognizing returning people could come later via face recognition).
let nextLetter = 0;

// * 2. Tap anywhere to start.
startScreen.addEventListener('click', async () => {
  if (!vision) return;
  unlockSpeech(); // must happen inside the tap
  unlockAudio();
  vibrate(60);
  try {
    await startCamera(video);
  } catch (e) {
    $('start-status').textContent = `Camera error: ${e.message}`;
    speak('I could not open the camera.');
    return;
  }
  keepScreenOn();
  online.warmUp();
  startScreen.classList.add('hidden');
  liveScreen.classList.remove('hidden');
  overlay.resize();
  say(
    FEATURES.voiceQuestions
      ? 'Started. Tap to hear who is around you. Hold to ask a question. Double tap to pause.'
      : 'Started. Tap to hear who is around you. Hold to pause.'
  );
  requestAnimationFrame(loop);
});

// 3. Gestures while live (whole screen). Depends on FEATURES.voiceQuestions:
//    voice ON : tap = describe · hold = ask a question · double tap = pause · two-finger tap = online/offline
//    voice OFF: tap = describe · hold = pause · two-finger tap = online/offline
//    Keyboard (laptop demo): Space = describe · Q = ask · P = pause · O = online/offline.
const VOICE_QUESTIONS = FEATURES.voiceQuestions;
let visible = [];

let onlinePending = false;
let listening = false;
let listeningSince = 0;

// * 3a: Pause logic.

let paused = false;
let pausedAt = 0, pausedTotal = 0; // a paused clock, so resuming doesn't look like everyone left

function togglePause() {
  vibrate([40, 60, 40]);
  paused = !paused;
  if (paused) {
    pausedAt = performance.now();
    overlay.draw([]);
    say('Paused.', { interrupt: true });
  } else {
    pausedTotal += performance.now() - pausedAt;
    say('Resumed.', { interrupt: true });
  }
  updateStatus(performance.now(), true);
}

// * 3b: Touch, mouse, and keyboard gestures.
installGestures({
  liveScreen,
  keyboardTarget: window,
  voiceQuestions: VOICE_QUESTIONS,
  onAsk: ask,
  onPause: togglePause,
  onDescribe: describeNow,
  onToggleOnline: toggleOnline,
});

const resumeHint = () => (VOICE_QUESTIONS ? 'Paused. Double tap to resume.' : 'Paused. Hold the screen to resume.');

function describeNow() {
  vibrate(30);
  if (paused) return say(resumeHint(), { interrupt: true });
  speakSmart(summarize(visible, { varied: VOICE.varied }), 'summary', { interrupt: true });
}

// --- Voice questions (FEATURES.voiceQuestions) ------------------------------
// Set when the browser's speech recognition can't reach its server even though
// we're online (common on Mac: Brave/Arc, or a VPN blocking Google's speech
// service). From then on, questions are recorded and sent to Gemini as audio.
let webSpeechBroken = false;

async function ask() {
  if (paused) return say(resumeHint(), { interrupt: true });
  const useWebSpeech = canListen && !webSpeechBroken;
  if (!useWebSpeech && !canRecord) return say("Voice questions aren't supported in this browser.", { interrupt: true });
  // Safety net: if a previous listen somehow never finished, don't block forever.
  if (listening && performance.now() - listeningSince < 12000) return;
  stopAllSpeech(); // don't let it hear itself
  listening = true;
  vibrate(50);
  beep(LISTEN_START_TONE_HZ);
  caption.textContent = 'Listening…';
  caption.dataset.source = 'offline';
  listeningSince = performance.now();
  let question = null, audio = null, error = null;
  try {
    if (useWebSpeech) {
      ({ text: question, error } = await listenOnce());
      if ((error === 'network' || error === 'service-not-allowed') && navigator.onLine) {
        // Speech service unreachable but we're online: record instead (this and later questions).
        console.info(`Browser speech recognition failed (${error}); switching to recorded questions via Gemini.`);
        webSpeechBroken = true;
        error = null;
        if (canRecord && online.usable()) ({ wav: audio, error } = await recordQuestion());
        else error = 'network';
      }
    } else if (online.usable()) {
      ({ wav: audio, error } = await recordQuestion());
    } else {
      error = 'network'; // recorded questions are answered by Gemini, which needs internet
    }
  } finally {
    listening = false; // always reset, or every later "hold to ask" would be ignored
  }
  beep(LISTEN_END_TONE_HZ, 90);
  if (error) console.warn('Voice question error:', error);
  if (error === 'not-allowed') {
    return say("I can't use the microphone. Please allow microphone access for this page.", { interrupt: true });
  }
  if (error === 'no-microphone') return say("I can't find a microphone.", { interrupt: true });
  if (error === 'network') return say('Voice questions need an internet connection.', { interrupt: true });
  if (audio) return answerSpokenAudio(audio);
  if (!question) return say("I didn't catch that. Hold the screen and try again.", { interrupt: true });
  caption.textContent = `“${question}”`;
  // On-device answer first; Gemini upgrades it when online.
  speakSmart(answerOffline(question, visible), 'question', { interrupt: true, question });
}

/** A recorded question: Gemini hears the audio and answers from the camera frame in one call. */
async function answerSpokenAudio(audio) {
  caption.textContent = 'Thinking…';
  onlinePending = true;
  let res = null;
  try {
    const people = peopleForOnline();
    res = await online.describe(
      { kind: 'question', audio, draft: summarize(visible), people: withoutBoxes(people), image: captureLabeledFrame(video, people) },
      QUESTION_TIMEOUT_MS + 2000, // audio takes a little longer to process
      { force: true, full: true }
    );
  } catch (e) {
    console.warn('Spoken question failed', e);
  } finally {
    onlinePending = false;
  }
  if (paused) return;
  if (!res?.text) return say("Sorry, I couldn't answer that right now.", { interrupt: true });
  say(res.text, { interrupt: true, source: 'online' });
  if (res.heard && !/unclear/i.test(res.heard)) caption.textContent = `“${res.heard}” — ${res.text}`;
}


async function toggleOnline() {
  vibrate([20, 40, 20]);
  online.state.enabled = !online.state.enabled;
  if (online.state.enabled && !(await online.checkHealth())) {
    say("Online mode isn't available right now, so I'll stay offline.", { interrupt: true });
  } else {
    say(online.state.enabled ? 'Online mode.' : 'Offline mode.', { interrupt: true });
  }
  updateStatus(performance.now(), true);
}

/** source: 'online' (Gemini) | 'offline' (on-device), shown as a badge on the caption. */
function say(text, { interrupt = false, source = 'offline' } = {}) {
  caption.textContent = text;
  caption.dataset.source = source;
  announcer.markSpoken(clock());
  if (!cartesiaEnabled) return speak(text, { interrupt });
  if (interrupt) stopSpeaking();
  cartesiaTts.speak(text, { interrupt }).catch((error) => {
    if (error.name === 'AbortError' || !cartesiaEnabled) return;
    console.error('Cartesia TTS failed; falling back to the device voice', error);
    cartesiaEnabled = false;
    cartesiaToggle.checked = false;
    localStorage.setItem('tts-provider', 'device');
    const notice = 'Cartesia is unavailable, so I will use the device voice.';
    caption.textContent = `${notice} ${text}`;
    caption.dataset.source = source;
    speak(`${notice} ${text}`, { interrupt });
  });
}

/** What Gemini gets about each person (plus the box, used to draw labels on the frame). */
function peopleForOnline() {
  return visible.map((t) => ({
    label: t.state.person?.letter ?? '?',
    box: t.box,
    position: positionOf(t, visible),
    emotion: t.state.emotion?.phrase,
    cues: Object.entries(t.state.cues || {}).filter(([k, on]) => on && CUE_LABELS[k]).map(([k]) => CUE_LABELS[k]),
  }));
}
const withoutBoxes = (people) => people.map(({ box, ...p }) => p);

const TIMEOUTS = { summary: SUMMARY_TIMEOUT_MS, question: QUESTION_TIMEOUT_MS, intro: INTRO_TIMEOUT_MS };

/**
 * Speak `draft` (the on-device sentence), upgraded by Gemini when online.
 * If Gemini is slower than the timeout, or fails, the draft is spoken instead.
 * kind: 'intro' | 'summary' | 'question'
 */
async function speakSmart(draft, kind, { interrupt = false, focus, question } = {}) {
  const userAsked = kind === 'summary' || kind === 'question';
  if (!online.usable() || (online.state.busy && !userAsked) || !video.videoWidth) {
    return say(draft, { interrupt });
  }
  onlinePending = true;
  if (kind === 'summary') caption.textContent = 'Looking…';
  let text = null;
  try {
    const people = peopleForOnline();
    const image = captureLabeledFrame(video, people);
    text = await online.describe(
      { kind, draft, focus, question, people: withoutBoxes(people), image },
      TIMEOUTS[kind],
      { force: userAsked } // the user asked: don't wait behind a background scan
    );
  } catch (e) {
    console.warn('Online describe failed', e);
  } finally {
    onlinePending = false; // always reset, or announcements would stop for good
  }
  if (paused) return;
  say(text ?? draft, { interrupt, source: text ? 'online' : 'offline' });
}

/** Time that stands still while paused. */
const clock = () => performance.now() - pausedTotal - (paused ? performance.now() - pausedAt : 0);

// 4. Main loop.
let lastRun = 0, frameNo = 0;
const perf = { frames: 0, windowStart: performance.now(), faceMs: 0, emoMs: 0 };

function loop(frameTime) {
  requestAnimationFrame(loop);
  if (paused || frameTime - lastRun < 1000 / FACE_FPS || video.readyState < 2) return;
  lastRun = frameTime;
  const now = clock();
  frameNo++;

  // Faces and poses (poses also associate hand gestures with a person)
  const t0 = performance.now();
  const { faces, poses, hands } = detectPeople(vision, video, t0, { refreshBodies: frameNo % 2 === 0 });
  perf.faceMs = perf.faceMs * 0.8 + (performance.now() - t0) * 0.2;

  const detections = faces.map((f) => ({ box: boxFromLandmarks(f.landmarks), ...f }));

  const { visible: v, events } = tracker.update(detections, now);
  visible = v;

  for (const t of visible) {
    const s = t.state;
    const pose = matchPose(t.box, poses);
    s.cues = updateCues(s, { hands: matchHands(pose, hands, poses) }, now);
    t.state.person ??= { letter: PERSON_LETTERS[nextLetter++ % PERSON_LETTERS.length] };
    const probs = s.probs || (emotionModel ? null : FALLBACK_PROBS);
    if (probs) s.emotion = stabilize(s, describeEmotion(probs, t.det.blendshapes), now, EMOTION_HOLD_MS);
  }

  scheduleEmotion(now);

  const text = announcer.tick(visible, events, now, { speaking: isSpeaking() || onlinePending || listening });
  if (text) {
    if (announcer.lastKind === 'intro') speakSmart(text, 'intro', { focus: announcer.lastTrack?.state.person?.letter });
    else say(text);
  }
  overlay.draw(visible.map(toOverlay));
  updateStatus(frameTime);
}

// Runs the emotion model on whichever person has waited longest.
function scheduleEmotion(now) {
  if (!emotionModel || emotionModel.busy || !visible.length) return;
  const t = visible.reduce((a, b) => ((a.state.emoAt ?? 0) <= (b.state.emoAt ?? 0) ? a : b));
  if (now - (t.state.emoAt ?? 0) < EMOTION_MIN_INTERVAL_MS) return;
  t.state.emoAt = now;
  emotionModel.classify(video, t.box).then((r) => {
    if (!r) return;
    smoothProbs(t.state, r.probs);
    perf.emoMs = perf.emoMs * 0.8 + r.ms * 0.2;
  });
}


function toOverlay(t) {
  const emo = t.state.emotion;
  const cues = Object.entries(t.state.cues || {}).filter(([k, on]) => on && CUE_LABELS[k]);
  return {
    box: t.box,
    color: EMOTION_COLORS[emo?.key] || '#cbd5e1',
    label: `${t.state.person?.letter ?? '?'} · ${emo ? `${emo.label} ${Math.round(emo.confidence * 100)}%` : '…'}`,
    sub: cues.map(([k]) => CUE_LABELS[k]).join(' · '),
  };
}

function updateStatus(frameTime, force = false) {
  perf.frames++;
  $('st-faces').textContent = `${visible.length} ${visible.length === 1 ? 'person' : 'people'}`;
  if (force || frameTime - perf.windowStart >= 1000) {
    // Busy flags: while any is on, automatic announcements wait. Shown for debugging.
    const busy = [isSpeaking() && 'speaking', onlinePending && 'gemini', listening && 'listening', online.state.busy && 'net'].filter(Boolean);
    $('st-perf').textContent =
      `${perf.frames}fps · vision ${perf.faceMs.toFixed(0)}ms · emo ${perf.emoMs.toFixed(0)}ms` + (busy.length ? ` · busy: ${busy.join(',')}` : '');
    const st = online.state;
    const isOnline = st.enabled && st.available;
    const mode = $('st-mode');
    mode.textContent = isOnline
      ? `ONLINE · ${st.model}${st.lastMs ? ` · ${(st.lastMs / 1000).toFixed(1)}s` : ''}`
      : `OFFLINE${st.enabled ? '' : ' (manual)'} · ${delegate}`;
    mode.dataset.online = isOnline;
    const live = $('st-live');
    live.textContent = paused ? '❚❚ PAUSED' : '● LIVE';
    live.dataset.paused = paused;
    perf.frames = 0;
    perf.windowStart = frameTime;
  }
}
