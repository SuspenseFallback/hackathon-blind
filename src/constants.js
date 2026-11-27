// ============================================================================
//  * ALL CONSTANTS for the app and its server, in one place.
//  * Plain values only (no browser APIs), so the server and tests can import it.
//  * Times are in milliseconds (…_MS). Confidences/scores are 0..1.
// ============================================================================

// TODO: Test all values.

// ---------------------------------------------------------------------------
// * FEATURE SWITCHES: flip to true/false to turn features on or off.
// ---------------------------------------------------------------------------
export const FEATURES = {
  // * VOICE QUESTIONS: hold the screen (or press Q) and ask out loud, e.g. "Is she looking at me?".
  // * Online: Gemini answers from the camera frame. Offline: a simpler on-device answer.
  // * ON: hold = ask, double tap = pause. OFF: hold = pause (no double tap).
  voiceQuestions: true,

  // * ACTIONABLE SOCIAL CUES: tells the user things they can respond to.
  //  * - on-device: "talking to you", "talking to someone else", "holding out a hand"
  //  * - Gemini prompt leads with actions (handshake, handing you something, waiting for you)
  //  * - online scan every ACTIONABLE_SCAN_MS (Gemini stays silent if there's nothing; ~1 call per scan)
  actionableCues: true,
};

// * Spoken wording. The voice itself is the phone's default (set in system settings).
export const VOICE = {
  varied: true, // ? vary the wording so repeated announcements don't sound canned
};

// ---------------------------------------------------------------------------
// * CAMERA & PEOPLE DETECTION
// ---------------------------------------------------------------------------

// ! Camera resolution
export const CAMERA_WIDTH = 1280;
export const CAMERA_HEIGHT = 720;

// ! Face data
export const FACE_FPS = 15; // how many frames per second we analyse (lower = cooler phone)
export const MAX_FACES = 4; // most people tracked at once

// ! Confidence thresholds
export const DETECTION_CONFIDENCE = 0.5; // how sure MediaPipe must be that a face/body is real
export const CROP_DETECTION_CONFIDENCE = 0.4; // same, for zoomed-in head crops of distant people (smaller faces, so a bit looser)
export const HEAD_CROP_SIZE = 256; // pixel size of the zoomed-in head crop used to find distant faces

// ---------------------------------------------------------------------------
// * TRACKING PEOPLE (keeping the same identity from frame to frame)
// ---------------------------------------------------------------------------

export const TRACK_CONFIRM_MS = 400; // someone must be seen this long before they count as a person
export const TRACK_LOST_MS = 1200; // after this long out of view, a person has "gone"
export const TRACK_GRACE_MS = 300; // a not-yet-confirmed face may flicker out this long without being dropped
export const PERSON_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'; // labels for Person A, B, C...

// ---------------------------------------------------------------------------
// * EMOTIONS
// ---------------------------------------------------------------------------
export const EMOTION_MIN_INTERVAL_MS = 200; // run the emotion model on each person at most this often (~5x/s)
export const EMOTION_HOLD_MS = 1200; // a new expression must hold this long before we switch to it (stops flicker)
export const EMOTION_SMOOTHING = 0.45; // how much each new reading counts vs. the running average (higher = reacts faster)
export const EMOTION_THREADS = 4; // max CPU threads for the emotion model
export const EMOTION_FACE_PADDING = 1.15; // face crop is this much bigger than the face box (matches how the model was trained)

// Minimum confidence before naming each emotion. Higher for negative or alarming
// words (e.g. "disgusted"). If the top emotion misses its bar, the next one that
// passes is used, otherwise "neutral".
export const MIN_CONFIDENCE = {
  happiness: 0.15,
  surprise: 0.3,
  sadness: 0.45,
  fear: 0.45,
  anger: 0.5,
  contempt: 0.5,
  disgust: 0.65,
};

// Used if the emotion model fails to load: facial muscle signals alone still detect smiles etc.
export const FALLBACK_PROBS = { anger: 0.05, contempt: 0.05, disgust: 0.05, fear: 0.05, happiness: 0.1, neutral: 0.55, sadness: 0.05, surprise: 0.1 };

// ---------------------------------------------------------------------------
// * ANNOUNCEMENTS (what the app says, and when)
// ---------------------------------------------------------------------------
export const ANNOUNCE_COOLDOWN_MS = 2500; // minimum gap between any two automatic announcements
export const PERSON_COOLDOWN_MS = 4000; // minimum gap between announcements about the same person (urgent cues skip this)
export const INTRO_WAIT_MS = 1500; // wait up to this long for a new person's expression before introducing them anyway

export const BASE_TRIGGER_CUES = ['waving', 'armsCrossed', 'handOnFace', 'comingCloser', 'standingUp', 'sittingDown', 'thumbsUp', 'thumbsDown']; // body-language changes that get announced
export const ACTIONABLE_TRIGGER_CUES = ['handOut', 'talkingToYou', 'talkingToOther']; // extra cues announced when actionableCues is on
export const URGENT_CUES = ['waving', 'handOut', 'talkingToYou']; // announced right away, skipping the per-person cooldown

export const ORDINALS = ['first', 'second', 'third', 'fourth']; // "the second person from the left"
export const NUMBER_WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six']; // "I can see two people"

// Short labels for each cue: shown on screen and sent to Gemini.
export const CUE_LABELS = {
  waving: 'waving',
  handRaised: 'hand raised',
  armsCrossed: 'arms crossed',
  handOnFace: 'hand on face',
  comingCloser: 'approaching',
  lookingAtYou: 'looking at you',
  lookingAway: 'looking away',
  handOut: 'hand held out',
  talkingToYou: 'talking to you',
  talkingToOther: 'talking to someone else',
  standingUp: 'standing up',
  sittingDown: 'sitting down',
  thumbsUp: 'thumbs up',
  thumbsDown: 'thumbs down',
};

// ---------------------------------------------------------------------------
// * SPEECH OUTPUT
// ---------------------------------------------------------------------------
export const SPEECH_BASE_MS = 1500; // estimated speaking time = this + per-word time (safety net if the
export const SPEECH_MS_PER_WORD = 450; //   phone never reports that speech finished, a known Android bug)
export const ANDROID_SPEAK_DELAY_MS = 60; // short pause after stopping speech, before starting new speech (Android can drop it otherwise)
export const LISTEN_START_TONE_HZ = 880; // beep pitch when listening starts
export const LISTEN_END_TONE_HZ = 660; // beep pitch when listening ends

// ---------------------------------------------------------------------------
// * GESTURES
// ---------------------------------------------------------------------------
export const LONG_PRESS_MS = 600; // hold this long = "ask a question" (or pause, if voice questions are off)
export const DOUBLE_TAP_MS = 300; // two taps within this = pause; a single tap waits this long before describing

// ---------------------------------------------------------------------------
// * VOICE QUESTIONS (listening)
// ---------------------------------------------------------------------------
export const LISTEN_MAX_MS = 8000; // browser speech recognition gives up after this long
export const RECORD_MAX_MS = 8000; // recorded questions: longest recording
export const RECORD_SILENCE_MS = 1200; // recorded questions: stop after this much quiet once someone has spoken
export const RECORD_NO_SPEECH_MS = 4000; // recorded questions: give up if nobody speaks within this
export const RECORD_SAMPLE_RATE = 16000; // recorded audio quality in Hz (plenty for speech, keeps the upload small)

// ---------------------------------------------------------------------------
// * ONLINE MODE (Gemini), app side
// ---------------------------------------------------------------------------
// How long to wait for Gemini before speaking the on-device sentence instead.
export const INTRO_TIMEOUT_MS = 2500; // introducing a new person
export const SUMMARY_TIMEOUT_MS = 4000; // tap to describe (the user asked, so a longer wait is OK)
export const QUESTION_TIMEOUT_MS = 5000; // voice question (recorded audio questions get +2s)
export const SCAN_TIMEOUT_MS = 4000; // background actionable scan
export const ACTIONABLE_SCAN_MS = 8000; // how often the background scan runs while people are in view

export const FRAME_MAX_SIZE = 512; // longest side, in pixels, of the camera image sent to Gemini (small = fast upload)
export const FRAME_JPEG_QUALITY = 0.7; // JPEG quality of that image (0..1)
export const HEALTH_TIMEOUT_MS = 3000; // how long to wait when checking whether online mode is available
export const HEALTH_RECHECK_MS = 30000; // while offline, re-check this often whether online mode is back
export const FAILURES_BEFORE_OFFLINE = 2; // switch to offline after this many Gemini failures in a row

// ---------------------------------------------------------------------------
// * SERVER (the /api proxy that calls Gemini; runs on Vercel / the dev server)
// ---------------------------------------------------------------------------
export const GEMINI_DEFAULT_MODEL = 'gemini-3.5-flash-lite'; // used unless GEMINI_MODEL is set in .env / Vercel
export const GEMINI_TIMEOUT_MS = 8000; // the server gives up on Gemini after this long
export const GEMINI_TEMPERATURE = 0.4; // creativity of descriptions (0 = always the same wording)
export const GEMINI_SCAN_TEMPERATURE = 0.1; // background scans: very literal, to avoid false alarms
export const GEMINI_MAX_TOKENS = 120; // longest reply (keeps answers short and fast)
export const GEMINI_MAX_TOKENS_AUDIO = 160; // longest reply to a recorded question (includes what it heard)
export const RATE_LIMIT_PER_MINUTE = 30; // max Gemini requests per person (IP address) per minute
export const RATE_LIMIT_PER_DAY = 1500; // max Gemini requests per day for everyone (per server instance)
export const MAX_REQUEST_BYTES = 2_000_000; // largest request the server accepts (image + audio)

// ---------------------------------------------------------------------------
// * DISPLAY
// ---------------------------------------------------------------------------
// Face box colour for each emotion on the live screen.
// TODO: check all colours used.
export const EMOTION_COLORS = {
  happy: '#4ade80',
  excited: '#22d3ee',
  surprised: '#facc15',
  neutral: '#cbd5e1',
  sad: '#60a5fa',
  angry: '#f87171',
  unimpressed: '#fb923c',
  displeased: '#fb923c',
  worried: '#c084fc',
};


// ! DO NOT CHANGE
// ---------------------------------------------------------------------------
// ! FIXED REFERENCE VALUES: set by the models. Don't change these.
// ---------------------------------------------------------------------------
// MediaPipe body (pose) landmark numbers.
export const POSE_LANDMARKS = { NOSE: 0, L_EAR: 7, R_EAR: 8, L_SH: 11, R_SH: 12, L_EL: 13, R_EL: 14, L_WR: 15, R_WR: 16, L_HIP: 23, R_HIP: 24, L_KNEE: 25, R_KNEE: 26, L_ANKLE: 27, R_ANKLE: 28 };
// MediaPipe hand landmark numbers.
export const HAND_LANDMARKS = {
  WRIST: 0, THUMB_MCP: 2, THUMB_TIP: 4,
  INDEX_PIP: 6, INDEX_TIP: 8, MIDDLE_MCP: 9, MIDDLE_PIP: 10, MIDDLE_TIP: 12,
  RING_PIP: 14, RING_TIP: 16, PINKY_PIP: 18, PINKY_TIP: 20,
};
// MediaPipe face mesh landmark numbers (nose tip and the two sides of the face).
export const FACE_LANDMARKS = { NOSE_TIP: 1, FACE_R_EDGE: 234, FACE_L_EDGE: 454 };

// HSEmotion emotion model: its output order and the image format it expects.
export const EMOTION_LABELS = ['anger', 'contempt', 'disgust', 'fear', 'happiness', 'neutral', 'sadness', 'surprise'];
export const EMOTION_INPUT_SIZE = 224; // the model looks at 224x224 face images
export const EMOTION_INPUT_MEAN = [0.485, 0.456, 0.406]; // colour normalisation it was trained with (ImageNet)
export const EMOTION_INPUT_STD = [0.229, 0.224, 0.225];
