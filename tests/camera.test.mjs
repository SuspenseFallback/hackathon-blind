import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pauseCamera } from '../src/platform/camera.js';

test('pauseCamera disables capture tracks and restores them on resume', async () => {
  const tracks = [{ enabled: true }, { enabled: false }];
  const calls = [];
  const video = {
    srcObject: { getVideoTracks: () => tracks },
    pause: () => calls.push('pause'),
    play: async () => calls.push('play'),
  };

  const resume = pauseCamera(video);
  assert.deepEqual(calls, ['pause']);
  assert.deepEqual(tracks.map((track) => track.enabled), [false, false]);

  await resume();
  await resume();
  assert.deepEqual(calls, ['pause', 'play']);
  assert.deepEqual(tracks.map((track) => track.enabled), [true, false]);
});
