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
