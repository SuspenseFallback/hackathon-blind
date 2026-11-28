// Device speech (src/platform/speech.js): speed, cancelling, and the self-healing
// "am I speaking?" flag. (Replaces a test for speakAndWait, which no longer exists.)
import { test } from 'node:test';
import assert from 'node:assert/strict';

const spoken = [];
let cancels = 0;
globalThis.window = {
  speechSynthesis: {
    pending: false,
    speaking: false,
    cancel() { cancels++; },
    speak(u) { spoken.push(u); }, // never reports "end" on its own (like Android sometimes)
  },
};
globalThis.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };

const { speak, stopSpeaking, isSpeaking, IS_IOS } = await import('../src/platform/speech.js');
const { VOICE, ANDROID_SPEAK_DELAY_MS } = await import('../src/constants.js');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('queued speech starts right away at the configured speed', () => {
  speak('Person A left.', { interrupt: false });
  const u = spoken.at(-1);
  assert.equal(u.text, 'Person A left.');
  assert.equal(u.rate, IS_IOS ? VOICE.iphoneRate : VOICE.rate);
  assert.equal(isSpeaking(), true);
  u.onend(); // the phone reports it finished
  assert.equal(isSpeaking(), false);
});

test('interrupting speech waits the short Android delay, and stopSpeaking cancels it', async () => {
  const before = spoken.length;
  speak('This should never be heard.', { interrupt: true });
  assert.equal(spoken.length, before, 'not started in the same tick as cancel()');
  stopSpeaking(); // e.g. the user starts asking a question
  await wait(ANDROID_SPEAK_DELAY_MS + 30);
  assert.equal(spoken.length, before, 'cancelled sentence never starts');
  assert.equal(isSpeaking(), false);

  speak('Resumed.', { interrupt: true });
  await wait(ANDROID_SPEAK_DELAY_MS + 30);
  assert.equal(spoken.at(-1).text, 'Resumed.');
  spoken.at(-1).onend();
});

test('if the phone never reports the end, "speaking" still clears by itself', async () => {
  const realNow = performance.now.bind(performance);
  let offset = 0;
  performance.now = () => realNow() + offset;
  try {
    speak('Two words.', { interrupt: false }); // no onend() call this time
    assert.equal(isSpeaking(), true);
    offset = 60000; // a minute later
    assert.equal(isSpeaking(), false);
  } finally {
    performance.now = realNow;
  }
});
