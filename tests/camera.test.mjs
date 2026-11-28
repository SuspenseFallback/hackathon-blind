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
  assert.equal(still.hidden, false, 'kept until new camera frames arrive');
  onFrame();
  assert.equal(still.hidden, false, 'the first frame after resuming can be black');
  onFrame();
  assert.equal(still.hidden, true);
});

test('pauseCamera reopens the camera if the microphone stopped its stream (iPhone)', async () => {
  const oldTrack = { enabled: true, readyState: 'live', muted: false, stopped: false, stop() { this.stopped = true; } };
  const newStream = { getVideoTracks: () => [] };
  const calls = [];
  const realWindow = globalThis.window, realNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  globalThis.window = { isSecureContext: true };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaDevices: { getUserMedia: async () => { calls.push('getUserMedia'); return newStream; } } } });
  try {
    const video = { srcObject: { getVideoTracks: () => [oldTrack] }, pause() {}, play: async () => calls.push('play') };
    const resume = pauseCamera(video);
    oldTrack.readyState = 'ended'; // the microphone took over and the camera stream stopped
    await resume();
    assert.equal(oldTrack.stopped, true);
    assert.equal(video.srcObject, newStream);
    assert.deepEqual(calls, ['getUserMedia', 'play']);
  } finally {
    globalThis.window = realWindow;
    Object.defineProperty(globalThis, 'navigator', realNavigator);
  }
});
