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
};

// Built-in voice. The app picks the most natural voice on the phone automatically
// (see core/voice-pick.js; the browser console lists every voice on the device).
export const VOICE = {
  preferredName: null, // e.g. 'Google UK English Female' or 'en-us-x-tpf-local' to force one
  rate: 1.0, // 1 = normal speed. Slightly slower sounds less robotic than fast.
  pitch: 1.0,
  varied: true, // vary the wording so repeated announcements don't sound canned
};

// How often the online actionable scan runs while people are in view.
export const ACTIONABLE_SCAN_MS = 8000;
