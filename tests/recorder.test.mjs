// WAV encoding for recorded questions (pure parts of platform/recorder.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.navigator ??= {};
globalThis.window ??= {};
const { encodeWav, downsample } = await import('../src/platform/recorder.js');

test('downsample 48k -> 16k keeps duration', () => {
  const s = new Float32Array(48000).map((_, i) => Math.sin(i / 10));
  assert.equal(downsample(s, 48000, 16000).length, 16000);
});

test('encodeWav writes a valid 16-bit mono WAV header', () => {
  const samples = new Float32Array(16000).map((_, i) => Math.sin(i / 5) * 0.5);
  const bytes = Buffer.from(encodeWav(samples, 16000), 'base64');
  assert.equal(bytes.toString('ascii', 0, 4), 'RIFF');
  assert.equal(bytes.toString('ascii', 8, 12), 'WAVE');
  assert.equal(bytes.readUInt16LE(22), 1); // mono
  assert.equal(bytes.readUInt32LE(24), 16000); // sample rate
  assert.equal(bytes.readUInt16LE(34), 16); // bits
  assert.equal(bytes.readUInt32LE(40), 32000); // data bytes
  assert.equal(bytes.length, 44 + 32000);
});

const { createVoiceDetector, normalize } = await import('../src/platform/recorder.js');

// One RMS reading every ~85 ms (a 4096-sample chunk at 48 kHz).
function run(levels, opts) {
  const v = createVoiceDetector({ maxMs: 8000, silenceMs: 1500, noSpeechMs: 5000, ...opts });
  let t = 0, result = 'continue';
  for (const rms of levels) {
    result = v.push(rms, t);
    if (result === 'done') break;
    t += 85;
  }
  return { ...v, result, endedAt: t };
}

test('speech that starts right after the beep is still heard', () => {
  // Beep, then talking straight away (no quiet "background" moment first), short gaps between words.
  const levels = [0.3, 0.2, 0.06, 0.07, 0.015, 0.08, 0.05, 0.012, 0.07, 0.06, ...Array(30).fill(0.01)];
  const r = run(levels);
  assert.equal(r.heardSpeech, true);
  assert.equal(r.result, 'done', 'stops once they stop talking');
});

test('quiet speech under phone noise suppression counts', () => {
  const levels = [...Array(6).fill(0.0015), ...Array(10).fill(0.02), ...Array(25).fill(0.0015)];
  assert.equal(run(levels).heardSpeech, true);
});

test('a pause mid-question does not end the recording early', () => {
  const levels = [...Array(5).fill(0.003), ...Array(8).fill(0.05), ...Array(12).fill(0.003), ...Array(8).fill(0.05), ...Array(25).fill(0.003)];
  const r = run(levels);
  assert.ok(r.endedAt > (5 + 8 + 12 + 8) * 85, `ended at ${r.endedAt} ms, before the second half`);
});

test('a silent microphone is dropped; background noise alone is still sent on', () => {
  const silent = run(Array(80).fill(0.0005));
  assert.equal(silent.anySound, false);
  const noisy = run(Array(80).fill(0.006));
  assert.equal(noisy.heardSpeech, false);
  assert.equal(noisy.anySound, true, 'Gemini decides whether there was a question');
  assert.ok(noisy.endedAt <= 5100, 'gives up after the no-speech time');
});

test('normalize boosts quiet recordings and leaves loud ones alone', () => {
  assert.deepEqual([...normalize(Float32Array.from([0.05, -0.1]))].map((v) => +v.toFixed(3)), [0.45, -0.9]);
  assert.deepEqual([...normalize(Float32Array.from([0.5, -0.95]))], [...Float32Array.from([0.5, -0.95])]);
});

test('microphone start-up zeros do not make room noise count as speech', () => {
  const levels = [0, 0, 0, 0, ...Array(80).fill(0.02)]; // noisy room, nobody talking
  const r = run(levels);
  assert.equal(r.heardSpeech, false);
  assert.ok(r.endedAt <= 5100, `stopped at ${r.endedAt} ms instead of recording noise for the full 8 s`);
});

test('continuous speech from the very first moment is heard once they stop', () => {
  // No gaps at all while talking: the only quiet comes after the question.
  const r = run([...Array(14).fill(0.2), ...Array(40).fill(0.001)]);
  assert.equal(r.heardSpeech, true);
  assert.ok(r.endedAt < 14 * 85 + 1700, `ended at ${r.endedAt} ms, soon after they stopped`);
});
