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

// Spoken wording (the voice itself is the phone's default, set in system settings).
export const VOICE = {
  varied: true, // vary the wording so repeated announcements don't sound canned
};

// How often the online actionable scan runs while people are in view.
export const ACTIONABLE_SCAN_MS = 8000;
