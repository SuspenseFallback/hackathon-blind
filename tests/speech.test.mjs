import { test } from 'node:test';
import assert from 'node:assert/strict';

const utterances = [];
globalThis.window = {
  speechSynthesis: {
    pending: false,
    speaking: false,
    cancel() {},
    speak(utterance) {
      utterances.push(utterance);
      setTimeout(() => utterance.onend?.(), 0);
    },
  },
};
globalThis.SpeechSynthesisUtterance = class {
  constructor(text) { this.text = text; }
};

const { speakAndWait } = await import('../src/platform/speech.js');

test('speakAndWait starts immediately and waits for the utterance to finish', async () => {
  let finished = false;
  const completion = speakAndWait('Read the controls').then(() => { finished = true; });

  assert.equal(utterances.at(-1).text, 'Read the controls', 'synthesis starts in the initiating tap');
  assert.equal(finished, false);
  await completion;
  assert.equal(finished, true);
});
