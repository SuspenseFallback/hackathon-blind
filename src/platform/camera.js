import { CAMERA_WIDTH, CAMERA_HEIGHT } from '../constants.js';

// Opens the rear camera (falls back to any camera, e.g. a laptop webcam).
export async function startCamera(video) {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    throw new Error(
      'Camera needs HTTPS. On a phone, run "npm run dev:phone" and open the https:// address on port 5443.'
    );
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: { ideal: 'environment' }, width: { ideal: CAMERA_WIDTH }, height: { ideal: CAMERA_HEIGHT } },
  });
  video.srcObject = stream;
  await video.play();
  return stream;
}

export function pauseCamera(video) {
  const tracks = video.srcObject?.getVideoTracks() ?? [];
  const enabled = tracks.map((track) => track.enabled);
  video.pause();
  for (const track of tracks) track.enabled = false;

  let resumed = false;
  return async () => {
    if (resumed) return;
    resumed = true;
    tracks.forEach((track, i) => { track.enabled = enabled[i]; });
    await video.play();
  };
}

let wakeLock = null;
export async function keepScreenOn() {
  try {
    wakeLock = await navigator.wakeLock?.request('screen');
    // The lock is released when the tab is hidden; re-acquire when visible.
    document.addEventListener('visibilitychange', async () => {
      if (document.visibilityState === 'visible') wakeLock = await navigator.wakeLock?.request('screen');
    });
  } catch (e) {
    console.warn('Wake lock unavailable', e);
  }
}
