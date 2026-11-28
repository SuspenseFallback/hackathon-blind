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

test('pauseCamera shows a still of the current frame, removed once the camera has a new frame', async () => {
  const drawn = [];
  const still = { hidden: true, getContext: () => ({ drawImage: (src, x, y) => drawn.push([src, x, y]) }) };
  let onFrame = null;
  const video = {
    videoWidth: 640,
    videoHeight: 480,
    srcObject: { getVideoTracks: () => [{ enabled: true }] },
    pause() { assert.equal(still.hidden, false, 'the still is up before the video pauses'); },
    play: async () => {},
    requestVideoFrameCallback: (cb) => { onFrame = cb; },
  };

  const resume = pauseCamera(video, still);
  assert.deepEqual(drawn, [[video, 0, 0]]);
  assert.equal(still.width, 640);
  assert.equal(still.height, 480);

  await resume();
  assert.equal(still.hidden, false, 'kept until a new camera frame arrives');
  onFrame();
  assert.equal(still.hidden, true);
});
