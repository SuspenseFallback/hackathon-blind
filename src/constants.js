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
  // * VOICE QUESTIONS: hold the screen (or press Q) and ask about expressions or thumbs-up/down.
  // * Online: Gemini answers from the camera frame. Offline: a simpler on-device answer.
  // * ON: hold = ask, double tap = pause. OFF: hold = pause (no double tap).
  voiceQuestions: true,

  // * FACE RECOGNITION: recognises someone who leaves and comes back ("Person A is back").
  // * Fully on-device; face fingerprints stay in memory only, are never sent anywhere,
  // * and are forgotten when the app closes. OFF: everyone who appears gets a new letter.
  faceRecognition: true,
};

// * Spoken wording. The voice itself is the phone's default (set in system settings).
export const VOICE = {
  varied: true, // ? vary the wording so repeated announcements don't sound canned
  rate: 1.3, // ? speaking speed for both voices (1 = normal; 1.3 = 30% faster). Cartesia keeps its natural pitch.
  iphoneRate: 1.1, // ? the iPhone/iPad's own voice is already quicker at the same setting, so it gets a gentler speed-up
  concise: true, // ? short automatic announcements ("Person A left.") so news isn't queued behind long sentences. Tap summaries stay detailed.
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
export const BODY_EVERY_N_FRAMES = 2; // body pose + hand gestures run every Nth frame while people are in view
export const IDLE_BODY_EVERY_N_FRAMES = 4; // ...and every Nth frame when nobody is (nearby faces are still checked every frame)
export const HEAD_CROP_SIZE = 256; // pixel size of the zoomed-in head crop used to find distant faces

// ---------------------------------------------------------------------------
// * TRACKING PEOPLE (keeping the same identity from frame to frame)
// ---------------------------------------------------------------------------

export const TRACK_CONFIRM_MS = 300; // someone must be seen this long before they count as a person
export const TRACK_LOST_MS = 900; // after this long out of view, a person has "gone" (lower = faster "has gone", but a brief turn-away may count as leaving)
export const TRACK_GRACE_MS = 300; // a not-yet-confirmed face may flicker out this long without being dropped
export const PERSON_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'; // labels for Person A, B, C...
export const VIEW_HOLD_MS = 800; // "side view" / "facing away" / face visible must hold this long before it changes (stops flicker)
export const REJOIN_MS = 4000; // someone with no readable face who appears where a person just vanished is that same person, within this long

// ---------------------------------------------------------------------------
// * FACE RECOGNITION (SFace "face fingerprints", see FEATURES.faceRecognition)
// ---------------------------------------------------------------------------

// ! Matching: when is it "the same person"?
export const FACE_ID_MATCH_THRESHOLD = 0.45; // how alike two fingerprints must be (0..1). SFace's own "same person" line is 0.363; higher = fewer wrong matches
export const FACE_ID_MARGIN = 0.08; // the best match must beat the second-best by this much, or we don't guess
export const FACE_ID_MAX_SAMPLES = 5; // up to this many good views of each face are averaged into their fingerprint

// ! Only use good views of a face (bad views give unreliable fingerprints)
export const FACE_ID_MIN_EYE_PX = 28; // eyes must be at least this many camera pixels apart (roughly within 2m)
export const FACE_ID_MAX_TURN = 0.25; // how far the head may be turned (0 = facing the camera, ~0.5 = side-on)

// ! Timing
export const FACE_ID_WAIT_MS = 1200; // wait up to this long for a good view before deciding who a new person is
export const FACE_ID_SAMPLE_INTERVAL_MS = 300; // take a fingerprint of each person at most this often

// ---------------------------------------------------------------------------
// * EMOTIONS
// ---------------------------------------------------------------------------
export const EMOTION_MIN_INTERVAL_MS = 200; // run the emotion model on each person at most this often (~5x/s)
export const EMOTION_REFRESH_MS = 1000; // ...but if their face hasn't changed, only re-check this often (saves work)
export const EMOTION_CHANGE_THRESHOLD = 0.04; // how much the face's muscle signals must move to count as "changed" (0..1 average)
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
// Automatic updates are batched: one every ANNOUNCE_INTERVAL_MS, covering everything that
// changed since the last one (new people, new expressions, thumbs gestures, people who left).
// Tapping the screen describes everyone right away and restarts this timer.
export const ANNOUNCE_INTERVAL_MS = 3000;
// "Person A left" is only said once they've been gone this much longer (on top of
// TRACK_LOST_MS). If they come back sooner, nothing is said at all: no "left", no "is back".
export const LEAVE_ANNOUNCE_DELAY_MS = 1500;
export const INTRO_WAIT_MS = 1500; // wait up to this long for a new person's expression before introducing them anyway

export const GESTURE_CUES = ['thumbsUp', 'thumbsDown'];

export const ORDINALS = ['first', 'second', 'third', 'fourth']; // "the second person from the left"
export const NUMBER_WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six']; // "I can see two people"

// Short labels for each cue: shown on screen and sent to Gemini.
export const CUE_LABELS = {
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
export const RECORD_SILENCE_MS = 1500; // recorded questions: stop after this much quiet once someone has spoken (a short pause mid-question is fine)
export const RECORD_NO_SPEECH_MS = 5000; // recorded questions: give up if nobody speaks within this
export const RECORD_SAMPLE_RATE = 16000; // recorded audio quality in Hz (plenty for speech, keeps the upload small)

// ---------------------------------------------------------------------------
// * ONLINE MODE (Gemini), app side
// ---------------------------------------------------------------------------
// How long to wait for Gemini before speaking the on-device sentence instead.
export const INTRO_TIMEOUT_MS = 1500; // introducing a new person (if Gemini is slower, the on-device intro is said instead)
export const SUMMARY_TIMEOUT_MS = 4000; // tap to describe (the user asked, so a longer wait is OK)
export const QUESTION_TIMEOUT_MS = 5000; // voice question (recorded audio questions get +2s)
export const CAMERA_RESUME_TIMEOUT_MS = 1000; // after a question, carry on watching even if the camera is slow to restart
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
export const POSE_LANDMARKS = { NOSE: 0, L_EAR: 7, R_EAR: 8, L_SH: 11, R_SH: 12, L_WR: 15, R_WR: 16 };
// MediaPipe face mesh points used to line faces up for recognition (iris centres,
// nose tip, mouth corners). Order within each pair doesn't matter (sorted left/right).
export const FACE_MESH_POINTS = { EYE_A: 468, EYE_B: 473, NOSE_TIP: 1, MOUTH_A: 61, MOUTH_B: 291 };
// MediaPipe hand landmark number used to match a recognized gesture to a pose.
export const HAND_LANDMARKS = { WRIST: 0 };

// HSEmotion emotion model: its output order and the image format it expects.
export const EMOTION_LABELS = ['anger', 'contempt', 'disgust', 'fear', 'happiness', 'neutral', 'sadness', 'surprise'];
export const EMOTION_INPUT_SIZE = 224; // the model looks at 224x224 face images
export const EMOTION_INPUT_MEAN = [0.485, 0.456, 0.406]; // colour normalisation it was trained with (ImageNet)
export const EMOTION_INPUT_STD = [0.229, 0.224, 0.225];

// SFace face recognition model: the standard 112x112 face layout it expects
// (left eye, right eye, nose tip, left mouth corner, right mouth corner), from OpenCV.
export const FACE_ID_INPUT_SIZE = 112;
export const FACE_ID_TEMPLATE = [[38.2946, 51.6963], [73.5318, 51.5014], [56.0252, 71.7366], [41.5493, 92.3655], [70.7299, 92.2041]];
