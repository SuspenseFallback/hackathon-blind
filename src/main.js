// * imports

import { answerOffline } from './core/offline-answer.js';
import { keepScreenOn, pauseCamera, startCamera } from './platform/camera.js';
import { createCartesiaTts } from './platform/cartesia.js';
import { createEmotionModel } from './platform/emotion.js';
import { createFaceIdModel } from './platform/face-id.js';
import { canListen, listenOnce } from './platform/listen.js';
import { canRecord, recordQuestion } from './platform/recorder.js';
import { IS_IOS, beep, getAudioContext, isSpeaking as isDeviceSpeaking, speak, stopSpeaking, unlockAudio, unlockSpeech, vibrate } from './platform/speech.js';
import { createVisionModels, detectPeople } from './platform/vision.js';

import { createAnnouncer, positionOf, summarize } from './core/announcer.js';
import { matchHands, matchPose, updateCues } from './core/cues.js';
import { describeEmotion, smoothProbs, stabilize } from './core/emotion-fusion.js';
import { createFaceRegistry } from './core/face-id.js';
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
  FACE_ID_MARGIN, FACE_ID_MATCH_THRESHOLD, FACE_ID_MAX_SAMPLES, FACE_ID_SAMPLE_INTERVAL_MS, FACE_ID_WAIT_MS,
  REJOIN_MS, VIEW_HOLD_MS,
  BODY_EVERY_N_FRAMES, IDLE_BODY_EVERY_N_FRAMES, EMOTION_REFRESH_MS, EMOTION_CHANGE_THRESHOLD,
  QUESTION_TIMEOUT_MS, CAMERA_RESUME_TIMEOUT_MS,
  SPEECH_BASE_MS, SPEECH_MS_PER_WORD, SUMMARY_TIMEOUT_MS, VOICE,
} from './constants.js';


// * fetch elements here

const $ = (id) => document.getElementById(id);
const startScreen = $('start-screen');
const liveScreen = $('live-screen');
const video = $('video');
const caption = $('caption');
const captionCard = $('caption-card');
const startStatus = $('start-status');
const peopleList = $('people');

// * Gesture guide: shown on the start screen and as a legend on the live screen.
const ICONS = {
  tap: '<circle cx="12" cy="12" r="4.5" fill="currentColor"/>',
  hold: '<circle cx="12" cy="12" r="3.5" fill="currentColor"/><path d="M12 4a8 8 0 1 1-8 8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  double: '<circle cx="12" cy="12" r="3" fill="currentColor"/><circle cx="12" cy="12" r="6.5" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" stroke-width="1.5" opacity=".55"/>',
  two: '<circle cx="8" cy="12" r="3.6" fill="currentColor"/><circle cx="16.5" cy="12" r="3.6" fill="currentColor"/>',
};
const GESTURES = FEATURES.voiceQuestions
  ? [
      { icon: 'tap', name: 'Tap', action: 'Describe everyone', key: 'Space' },
      { icon: 'hold', name: 'Hold', action: 'Ask a question', key: 'Q' },
      { icon: 'double', name: 'Double tap', action: 'Pause / resume', key: 'P' },
      { icon: 'two', name: 'Two fingers', action: 'Online / offline', key: 'O' },
    ]
  : [
      { icon: 'tap', name: 'Tap', action: 'Describe everyone', key: 'Space' },
      { icon: 'hold', name: 'Hold', action: 'Pause / resume', key: 'P' },
      { icon: 'two', name: 'Two fingers', action: 'Online / offline', key: 'O' },
    ];

function renderGestures(container, tag) {
  container.style.setProperty('--n', GESTURES.length); // CSS may still narrow it (--cols) on small screens
  container.replaceChildren(...GESTURES.map((g) => {
    const item = document.createElement(tag);
    item.className = 'g-item';
    item.innerHTML =
      `<span class="g-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22">${ICONS[g.icon]}</svg></span>` +
      `<span class="g-text"><span class="g-name"></span><span class="g-act"></span></span>` +
      `<kbd class="g-key" aria-hidden="true"></kbd>`;
    item.querySelector('.g-name').textContent = g.name;
    item.querySelector('.g-act').textContent = g.action;
    item.querySelector('.g-key').textContent = g.key;
    return item;
  }));
}
renderGestures($('start-guide'), 'span'); // spans: content inside a <button> must be phrasing content
renderGestures($('legend'), 'li');

/** Updates the caption text, its source badge (on-device / Gemini) and replays its entrance. */
function setCaption(text, source) {
  caption.textContent = text;
  if (source) {
    caption.dataset.source = source;
    captionCard.dataset.source = source;
  }
  caption.classList.remove('changed');
  void caption.offsetWidth; // restart the animation
  caption.classList.add('changed');
}

/** loading | ready | error. The accessible name tells screen-reader users what a tap will do. */
function setStartState(state, status, label) {
  startScreen.dataset.state = state;
  startStatus.textContent = status;
  startScreen.setAttribute('aria-label', label ?? {
    loading: 'inSight is loading. Please wait.',
    ready: 'Start inSight. Tap anywhere to hear the people around you.',
    error: 'inSight could not start.',
  }[state]);
}

let vision = null;
let emotionModel = null;
let faceId = null; // face fingerprint model (FEATURES.faceRecognition); null if off or failed to load
let delegate = '';
const online = createOnlineDescriber();
const cartesiaTts = createCartesiaTts({ playbackRate: VOICE.rate });
// Cartesia is the voice. The device's own voice only fills in for a single sentence
// Cartesia couldn't deliver (no connection, a server error), so the app never goes silent.
// The one exception: the server has no Cartesia key at all, then the device voice is used.
let cartesiaEnabled = true;
localStorage.removeItem('tts-provider'); // old builds could save "device" here after a failure
cartesiaTts.checkAvailability().then((available) => {
  cartesiaEnabled = available;
  if (!available) console.warn('Cartesia is not set up on the server; using the device voice.', cartesiaTts.state.error);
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
  FEATURES.faceRecognition
    ? createFaceIdModel().catch((e) => {
        console.error('Face recognition model failed; everyone who appears gets a new letter', e);
        return null;
      })
    : null,
])
  .then(([v, em, fid]) => {
    vision = v;
    emotionModel = em;
    faceId = fid;
    delegate = `${v.delegate}${em ? '' : ' · no emotion model'}`;
    setStartState('ready', 'Ready. Your camera will describe the people around you.');
    startScreen.disabled = false;
  })
  .catch((e) => {
    console.error(e);
    setStartState('error', `Could not load the models: ${e.message}`);
  });

const overlay = createOverlay($('overlay'), video);
const tracker = createTracker();
const announcer = createAnnouncer({ varied: VOICE.varied, concise: VOICE.concise });
// Person A, B, C... With face recognition on, someone who leaves and comes back
// gets their old letter back. Fingerprints live in memory only (never stored or sent).
// (Named faceRegistry, not `faces`: the main loop has a local `faces` = detected faces.)
const faceRegistry = createFaceRegistry({ matchThreshold: FACE_ID_MATCH_THRESHOLD, margin: FACE_ID_MARGIN, maxSamples: FACE_ID_MAX_SAMPLES });

// * 2. Tap anywhere to start.
startScreen.addEventListener('click', async () => {
  if (!vision) return;
  unlockSpeech(); // must happen inside the tap
  unlockAudio();
  cartesiaTts.unlock(); // iPhone: lets Cartesia audio play later, outside a tap
  vibrate(60);
  try {
    await startCamera(video);
  } catch (e) {
    setStartState('error', `Camera error: ${e.message}`, 'inSight could not open the camera. Tap anywhere to try again.');
    speak('I could not open the camera.');
    return;
  }
  keepScreenOn();
  online.warmUp();
  startScreen.classList.add('hidden');
  liveScreen.classList.remove('hidden');
  liveScreen.focus(); // keyboard and screen-reader focus move to the live view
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
let questionInProgress = false;
let questionCameraPaused = false;
let questionFrame = null;
let resumeQuestionCamera = null;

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
$('paused-text').textContent = VOICE_QUESTIONS ? 'Paused · double tap to resume' : 'Paused · hold to resume';

function describeNow() {
  vibrate(30);
  if (paused) return say(resumeHint(), { interrupt: true });
  // The tap covers everyone in view, so the next automatic update is a full interval (ANNOUNCE_INTERVAL_MS) away
  // and only mentions what changes after this.
  announcer.markDescribed(visible, clock());
  speakSmart(summarize(visible, { varied: VOICE.varied }), 'summary', { interrupt: true });
}

// --- Voice questions (FEATURES.voiceQuestions) ------------------------------
// Set when the browser's speech recognition can't reach its server even though
// we're online (common on Mac: Brave/Arc, or a VPN blocking Google's speech
// service). From then on, questions are recorded and sent to Gemini as audio.
let webSpeechBroken = false;

async function ask() {
  if (paused) return say(resumeHint(), { interrupt: true });
  // iPhone: Safari's speech recognition grabs the microphone on its own, which can
  // black out the camera and often hears nothing. When online, record the question
  // ourselves (Gemini understands the audio); offline, it's the only option left.
  const preferRecording = IS_IOS && canRecord && online.usable();
  const useWebSpeech = canListen && !webSpeechBroken && !preferRecording;
  if (!useWebSpeech && !canRecord) return say("Voice questions aren't supported in this browser.", { interrupt: true });
  // Safety net: if a previous listen somehow never finished, don't block forever.
  if (questionInProgress || (listening && performance.now() - listeningSince < 12000)) return;
  stopAllSpeech(); // don't let it hear itself
  const people = peopleForOnline();
  questionFrame = video.videoWidth ? captureLabeledFrame(video, people) : null;
  resumeQuestionCamera = pauseCamera(video, $('freeze'));
  questionCameraPaused = true;
  questionInProgress = true;
  updateStatus(performance.now(), true);
  try {
    await listenForQuestion(useWebSpeech);
  } finally {
    listening = false;
    const resume = resumeQuestionCamera;
    resumeQuestionCamera = null;
    // Detection is stopped during a question; don't leave the app blind if the camera is
    // slow to restart (video.play() can take seconds on some browsers). It catches up anyway.
    // A failure is reported whenever it happens, even after we've carried on.
    const resuming = Promise.resolve(resume?.()).then(
      () => 'ok',
      (error) => {
        console.error('Could not resume camera after the question', error);
        setCaption('Could not resume the camera. Please restart it.', 'offline');
        return 'failed';
      },
    );
    const slow = new Promise((ok) => setTimeout(() => ok('slow'), CAMERA_RESUME_TIMEOUT_MS));
    if ((await Promise.race([resuming, slow])) === 'slow') console.warn(`Camera took over ${CAMERA_RESUME_TIMEOUT_MS} ms to restart; carrying on.`);
    questionCameraPaused = false;
    questionInProgress = false;
    questionFrame = null;
    updateStatus(performance.now(), true);
  }
}

async function listenForQuestion(useWebSpeech) {
  listening = true;
  vibrate(50);
  beep(LISTEN_START_TONE_HZ);
  setCaption('Listening…', 'offline');
  listeningSince = performance.now();
  syncState();
  let question = null, audio = null, error = null;
  try {
    if (useWebSpeech) {
      ({ text: question, error } = await listenOnce());
      if ((error === 'network' || error === 'service-not-allowed') && navigator.onLine) {
        // Speech service unreachable but we're online: record instead (this and later questions).
        console.info(`Browser speech recognition failed (${error}); switching to recorded questions via Gemini.`);
        webSpeechBroken = true;
        error = null;
        if (canRecord && online.usable()) ({ wav: audio, error } = await recordQuestion({ audioContext: getAudioContext() }));
        else error = 'network';
      }
    } else if (online.usable()) {
      ({ wav: audio, error } = await recordQuestion({ audioContext: getAudioContext() }));
    } else {
      error = 'network'; // recorded questions are answered by Gemini, which needs internet
    }
  } finally {
    listening = false; // always reset, or every later "hold to ask" would be ignored
    syncState();
  }
  beep(LISTEN_END_TONE_HZ, 90);
  if (error) console.warn('Voice question error:', error);
  if (error === 'not-allowed') {
    return await sayAndWait("I can't use the microphone. Please allow microphone access for this page.", { interrupt: true });
  }
  if (error === 'no-microphone') return await sayAndWait("I can't find a microphone.", { interrupt: true });
  if (error === 'network') return await sayAndWait('Voice questions need an internet connection.', { interrupt: true });
  if (audio) return await answerSpokenAudio(audio);
  if (!question) return await sayAndWait("I didn't catch that. Hold the screen and try again.", { interrupt: true });
  setCaption(`“${question}”`);
  // On-device answer first; Gemini upgrades it when online.
  await speakSmart(answerOffline(question, visible), 'question', {
    interrupt: true, question, frameImage: questionFrame, waitUntilSpoken: true,
  });
}

/** A recorded question: Gemini hears the audio and answers from the camera frame in one call. */
async function answerSpokenAudio(audio) {
  setCaption('Thinking…');
  onlinePending = true;
  syncState();
  let res = null;
  try {
    const people = peopleForOnline();
    res = await online.describe(
      { kind: 'question', audio, draft: summarize(visible), people: withoutBoxes(people), image: questionFrame || captureLabeledFrame(video, people) },
      QUESTION_TIMEOUT_MS + 2000, // audio takes a little longer to process
      { force: true, full: true }
    );
  } catch (e) {
    console.warn('Spoken question failed', e);
  } finally {
    onlinePending = false;
  }
  if (paused) return;
  if (!res?.text) return await sayAndWait("Sorry, I couldn't answer that right now.", { interrupt: true });
  if (res.heard && !/unclear/i.test(res.heard)) setCaption(`“${res.heard}” — ${res.text}`);
  await sayAndWait(res.text, { interrupt: true, source: 'online' });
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

/**
 * source: 'online' (Gemini) | 'offline' (on-device), shown as a badge on the caption.
 * Returns false if nothing was said: while the user is asking a question, listening
 * has priority over every message (no talking over them, and the mic mustn't hear us).
 */
function say(text, { interrupt = false, source = 'offline' } = {}) {
  if (listening) return false;
  setCaption(text, source);
  if (!cartesiaEnabled) {
    speak(text, { interrupt });
    return true; // said (speak() itself returns nothing; callers rely on true/false here)
  }
  if (interrupt) stopSpeaking();
  cartesiaTts.speak(text, { interrupt }).catch((error) => {
    if (error.name === 'AbortError' || listening) return;
    // Just this sentence in the device voice; the next one tries Cartesia again.
    console.warn('Cartesia could not say this sentence; using the device voice for it', error);
    speak(text, { interrupt: false });
  });
  return true;
}

function sayAndWait(text, options) {
  if (!say(text, options)) return Promise.resolve();
  return waitForSpeech(text);
}

function waitForSpeech(text) {
  return new Promise((resolve) => {
    const deadline = performance.now() + Math.min(
      60000,
      SPEECH_BASE_MS + (text.split(/\s+/).length * SPEECH_MS_PER_WORD) / VOICE.rate + 10000,
    );
    const check = () => {
      if (!isSpeaking() || performance.now() >= deadline) return resolve();
      setTimeout(check, 100);
    };
    check();
  });
}

/** What Gemini gets about each person (plus the box, used to draw labels on the frame). */
function peopleForOnline() {
  return visible.map((t) => ({
    label: t.state.person?.letter ?? '?',
    box: t.box,
    position: positionOf(t, visible),
    emotion: t.state.view ? `face not visible (${VIEW_LABELS[t.state.view].toLowerCase()})` : t.state.emotion?.phrase,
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
async function speakSmart(draft, kind, { interrupt = false, focus, question, track, frameImage, waitUntilSpoken = false } = {}) {
  const userAsked = kind === 'summary' || kind === 'question';
  // If a new-person intro gets blocked (the user started asking a question while it
  // was waiting on Gemini), hand it back to the announcer so it's said later.
  const requeueIfBlocked = (said) => {
    if (!said && kind === 'intro' && track?.state.ann) track.state.ann.introduced = false;
  };
  if (!online.usable() || (online.state.busy && !userAsked) || !video.videoWidth) {
    const said = say(draft, { interrupt });
    requeueIfBlocked(said);
    if (waitUntilSpoken && said) await waitForSpeech(draft);
    return;
  }
  onlinePending = true;
  if (kind === 'summary') setCaption('Looking…');
  syncState();
  let text = null;
  try {
    const people = peopleForOnline();
    const image = frameImage || captureLabeledFrame(video, people);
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
  const spokenText = text ?? draft;
  const said = say(spokenText, { interrupt, source: text ? 'online' : 'offline' });
  requeueIfBlocked(said);
  if (waitUntilSpoken && said) await waitForSpeech(spokenText);
}

/** Time that stands still while paused. */
const clock = () => performance.now() - pausedTotal - (paused ? performance.now() - pausedAt : 0);

// 4. Main loop.
let lastRun = 0, frameNo = 0;
const perf = { frames: 0, windowStart: performance.now(), faceMs: 0, emoMs: 0 };

function loop(frameTime) {
  requestAnimationFrame(loop);
  if (paused || questionCameraPaused || frameTime - lastRun < 1000 / FACE_FPS || video.readyState < 2) return;
  lastRun = frameTime;
  const now = clock();
  frameNo++;

  // Faces and poses (poses also associate hand gestures with a person)
  const t0 = performance.now();
  // Body pose + hands less often when nobody is in view (nearby faces are still found every frame).
  const bodyEvery = visible.length ? BODY_EVERY_N_FRAMES : IDLE_BODY_EVERY_N_FRAMES;
  const { faces, poses, hands } = detectPeople(vision, video, t0, { refreshBodies: frameNo % bodyEvery === 0, hands: visible.length > 0 });
  perf.faceMs = perf.faceMs * 0.8 + (performance.now() - t0) * 0.2;

  // Body-only heads (face turned away) come with their own box; faces get one from their landmarks.
  const detections = faces.map((f) => ({ ...f, box: f.box ?? boxFromLandmarks(f.landmarks) }));

  const { visible: v, events } = tracker.update(detections, now);
  // A track ended. Only mark the person as gone if no other track on screen has their
  // letter (a fast move can hand the same person over to a new track).
  for (const e of events) {
    const letter = e.type === 'left' && e.track.state.person?.letter;
    if (letter && !v.some((t) => t.state.person?.letter === letter)) {
      faceRegistry.left(letter);
      recentLeaves.push({ letter, box: e.track.box, at: now });
    }
  }
  recentLeaves = recentLeaves.filter((l) => now - l.at < REJOIN_MS);
  visible = v;

  for (const t of visible) {
    const s = t.state;
    const pose = matchPose(t.box, poses);
    s.cues = updateCues(s, { hands: matchHands(pose, hands, poses) }, now);
    updateView(t, now);
    updateIdentity(t, now);
    const probs = s.probs || (emotionModel ? null : FALLBACK_PROBS);
    // No expression reading from a face we can't see; their last one is kept for when they turn back.
    if (probs && !s.view && t.det.landmarks) s.emotion = stabilize(s, describeEmotion(probs, t.det.blendshapes), now, EMOTION_HOLD_MS);
  }

  scheduleEmotion(now);

  const text = announcer.tick(visible, events, now, { speaking: isSpeaking() || onlinePending || listening });
  if (text) {
    if (announcer.lastKind === 'intro') speakSmart(text, 'intro', { focus: announcer.lastTrack?.state.person?.letter, track: announcer.lastTrack });
    else say(text);
  }
  overlay.draw(visible.map(toOverlay));
  updateStatus(frameTime);
}

/**
 * 'side' | 'away' | 'unclear' when only their body shows where they are (face not readable),
 * else null. A new view must hold for VIEW_HOLD_MS before it's used, so a face the model
 * catches only every other frame doesn't make the label flicker.
 */
function updateView(t, now) {
  const s = t.state, next = t.det.view ?? null;
  if (s.view === undefined || next === s.view) {
    if (s.view === undefined) s.view = next;
    s.viewNext = undefined;
    return;
  }
  if (s.viewNext !== next) {
    s.viewNext = next;
    s.viewSince = now;
  } else if (now - s.viewSince >= VIEW_HOLD_MS) {
    s.view = next;
    s.viewNext = undefined;
  }
}

/**
 * Without a face to compare, recognise someone by where they are: a person who vanished
 * from about the same spot moments ago (usually they turned away, and the tracker lost
 * them) is the same person, not someone new.
 */
let recentLeaves = [];
function rejoinByPosition(t, now) {
  const cx = (b) => b.x + b.w / 2, cy = (b) => b.y + b.h / 2;
  const candidates = [
    ...recentLeaves,
    // Not seen this frame, but not yet counted as gone either.
    ...tracker.all.filter((o) => o !== t && o.state.person && !visible.includes(o)).map((o) => ({ letter: o.state.person.letter, box: o.box, at: o.lastSeen })),
  ].filter((c) => now - c.at < REJOIN_MS && !visible.some((o) => o !== t && o.state.person?.letter === c.letter));
  let best = null, bestD = Infinity;
  for (const c of candidates) {
    const d = Math.hypot(cx(c.box) - cx(t.box), cy(c.box) - cy(t.box));
    if (d < Math.max(c.box.w, t.box.w) * 2.5 && d < bestD) { best = c; bestD = d; }
  }
  if (!best) return null;
  recentLeaves = recentLeaves.filter((l) => l.letter !== best.letter);
  faceRegistry.rejoin(best.letter);
  return { letter: best.letter, returning: true, resumed: true, score: null, runnerUp: null };
}

// Who is this? Takes face fingerprints (good views only) and, once one is ready
// (or after FACE_ID_WAIT_MS), decides: someone seen before, or someone new.
function updateIdentity(t, now) {
  const s = t.state;
  // Fingerprint until we know who this is, plus a few extra views to learn their face.
  // After that, stop: more fingerprints wouldn't be used (this was ~30% of all model work).
  const needsFingerprint = !s.person || (s.fpTaken ?? 0) < FACE_ID_MAX_SAMPLES;
  if (faceId && needsFingerprint && t.det.landmarks && now - (s.faceIdAt ?? -Infinity) >= FACE_ID_SAMPLE_INTERVAL_MS && !faceId.busy) {
    s.faceIdAt = now;
    faceId.embed(video, t.det.landmarks).then((r) => {
      if (!r) return; // busy, or not a good enough view this time
      s.fingerprint = r.embedding;
      s.fpTaken = (s.fpTaken ?? 0) + 1;
      if (s.person) faceRegistry.addSample(s.person.letter, r.embedding);
    });
  }
  if (!s.person && (s.fingerprint || !faceId || now - t.firstSeen >= FACE_ID_WAIT_MS)) {
    const visibleLetters = visible.filter((o) => o !== t && o.state.person).map((o) => o.state.person.letter);
    s.person = (!s.fingerprint && rejoinByPosition(t, now)) || faceRegistry.identify(s.fingerprint ?? null, { visibleLetters });
    logIdentity(s.person, Boolean(s.fingerprint));
  }
}

// Console log of every face-recognition decision, with scores, for tuning
// FACE_ID_MATCH_THRESHOLD / FACE_ID_MARGIN on real faces (open the browser console).
function logIdentity(p, hadFingerprint) {
  const f = (x) => (x == null ? '-' : x.toFixed(2));
  const what = !hadFingerprint ? 'new (no good view of the face yet)'
    : p.resumed ? 'same person, new track (said nothing)'
    : p.returning ? 'came back'
    : 'new';
  console.info(`[face-id] Person ${p.letter}: ${what} · best match ${f(p.score)} · runner-up ${f(p.runnerUp)} · threshold ${FACE_ID_MATCH_THRESHOLD}`);
}

// Runs the emotion model on whichever person has waited longest, but only if their
// face has changed since the last reading (or it's been EMOTION_REFRESH_MS). A still
// face doesn't need re-reading 5 times a second.
function scheduleEmotion(now) {
  if (!emotionModel || emotionModel.busy || !visible.length) return;
  const due = visible.filter((t) => {
    const s = t.state;
    if (s.view || !t.det.landmarks) return false; // face not visible: nothing to read
    const since = now - (s.emoAt ?? -Infinity);
    if (since < EMOTION_MIN_INTERVAL_MS) return false;
    return !s.probs || since >= EMOTION_REFRESH_MS || faceChange(s.emoBlend, t.det.blendshapes) >= EMOTION_CHANGE_THRESHOLD;
  });
  if (!due.length) return;
  const t = due.reduce((a, b) => ((a.state.emoAt ?? 0) <= (b.state.emoAt ?? 0) ? a : b));
  t.state.emoAt = now;
  t.state.emoBlend = t.det.blendshapes;
  emotionModel.classify(video, t.box).then((r) => {
    if (!r) return;
    smoothProbs(t.state, r.probs);
    perf.emoMs = perf.emoMs * 0.8 + r.ms * 0.2;
  });
}

// How much the expression-related face muscles moved between two readings (0..1 average).
const EXPRESSION_SIGNALS = [
  'mouthSmileLeft', 'mouthSmileRight', 'mouthFrownLeft', 'mouthFrownRight', 'browDownLeft', 'browDownRight',
  'browInnerUp', 'jawOpen', 'eyeWideLeft', 'eyeWideRight', 'mouthPressLeft', 'mouthPressRight', 'noseSneerLeft', 'noseSneerRight',
];
function faceChange(a, b) {
  if (!a || !b) return Infinity;
  let sum = 0;
  for (const k of EXPRESSION_SIGNALS) sum += Math.abs((a[k] ?? 0) - (b[k] ?? 0));
  return sum / EXPRESSION_SIGNALS.length;
}


const CUE_ICONS = { thumbsUp: '👍', thumbsDown: '👎' };
const activeCues = (t) => Object.entries(t.state.cues || {}).filter(([k, on]) => on && CUE_LABELS[k]).map(([k]) => k);

const VIEW_LABELS = { side: 'Side view', away: 'Facing away', unclear: 'Face unclear' };

function toOverlay(t) {
  const view = VIEW_LABELS[t.state.view];
  const emo = view ? null : t.state.emotion;
  return {
    box: t.box,
    color: EMOTION_COLORS[emo?.key] || '#cbd5e1',
    letter: t.state.person?.letter ?? '?',
    label: view ?? (emo ? `${emo.label} ${Math.round(emo.confidence * 100)}%` : '…'),
    sub: activeCues(t).map((k) => `${CUE_ICONS[k] ?? ''} ${CUE_LABELS[k]}`.trim()).join('  ·  '),
  };
}

/** live | paused | listening | thinking: drives the centre indicator and the dimmed video. */
function syncState() {
  const state = paused ? 'paused' : listening ? 'listening' : onlinePending || questionCameraPaused ? 'thinking' : 'live';
  if (liveScreen.dataset.state !== state) liveScreen.dataset.state = state;
}

// One chip per person, left to right as they stand. Rebuilt only when something changes.
let peopleKey = null;
function renderPeople() {
  const people = [...visible].sort((a, b) => a.box.x + a.box.w / 2 - (b.box.x + b.box.w / 2));
  const key = people.map((t) => `${t.state.person?.letter}:${t.state.view ?? t.state.emotion?.key}:${activeCues(t).join(',')}`).join('|');
  if (key === peopleKey) return;
  peopleKey = key;
  if (!people.length) {
    const li = document.createElement('li');
    li.className = 'person person-empty';
    li.textContent = 'No one in view yet';
    return peopleList.replaceChildren(li);
  }
  peopleList.replaceChildren(...people.map((t) => {
    const view = VIEW_LABELS[t.state.view];
    const emo = view ? null : t.state.emotion;
    const li = document.createElement('li');
    li.className = 'person';
    li.style.setProperty('--c', EMOTION_COLORS[emo?.key] || '#cbd5e1');
    const letter = t.state.person?.letter ?? '?';
    li.innerHTML =
      `<span class="sr-only">Person ${letter}:</span><span class="person-letter" aria-hidden="true">${letter}</span>` +
      '<span class="person-emo"></span>';
    li.querySelector('.person-emo').textContent = view ?? (emo ? emo.label : 'Reading…');
    for (const k of activeCues(t)) {
      const cue = document.createElement('span');
      cue.className = 'person-cue';
      cue.innerHTML = `<span aria-hidden="true">${CUE_ICONS[k] ?? ''}</span> `;
      cue.append(CUE_LABELS[k]);
      li.append(cue);
    }
    return li;
  }));
}

function updateStatus(frameTime, force = false) {
  perf.frames++;
  syncState();
  renderPeople();
  $('st-faces').textContent = `${visible.length} ${visible.length === 1 ? 'person' : 'people'}`;
  if (force || frameTime - perf.windowStart >= 1000) {
    // Busy flags: while any is on, automatic announcements wait. Shown for debugging.
    const busy = [isSpeaking() && 'speaking', onlinePending && 'gemini', listening && 'listening', online.state.busy && 'net'].filter(Boolean);
    $('st-perf').textContent =
      `${perf.frames}fps · vision ${perf.faceMs.toFixed(0)}ms · emo ${perf.emoMs.toFixed(0)}ms` + (busy.length ? ` · busy: ${busy.join(',')}` : '');
    const st = online.state;
    const isOnline = st.enabled && st.available;
    const mode = $('st-mode');
    mode.querySelector('.mode-name').textContent = isOnline ? 'Online' : 'Offline';
    mode.querySelector('.mode-detail').textContent = isOnline
      ? `${st.model ?? 'Gemini'}${st.lastMs ? ` · ${(st.lastMs / 1000).toFixed(1)}s` : ''}`
      : `${st.enabled ? '' : 'manual · '}${delegate}`;
    mode.dataset.online = isOnline;
    const live = $('st-live');
    const cameraStopped = paused || questionCameraPaused;
    live.querySelector('.pill-text').textContent = cameraStopped ? 'Paused' : 'Live';
    live.dataset.paused = cameraStopped;
    perf.frames = 0;
    perf.windowStart = frameTime;
  }
}
