import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.window ??= {};
const { transcriptOf } = await import('../src/platform/listen.js');

test('transcriptOf joins final and interim results in order', () => {
  const r = (text, isFinal = false) => Object.assign([{ transcript: text }], { isFinal });
  assert.equal(transcriptOf([r('is anyone', true), r(' smiling ')]), 'is anyone smiling');
  assert.equal(transcriptOf([]), '');
  assert.equal(transcriptOf(undefined), '');
});
