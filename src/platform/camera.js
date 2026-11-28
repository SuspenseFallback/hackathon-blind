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

/**
 * Freezes the camera picture (e.g. while the user asks a question).
 * still: optional <canvas> laid over the video. The current frame is copied onto it
 * first, because iPhone Safari paints a paused video black once its track is
 * disabled (Chrome keeps the last frame). The still stays up until the live camera
 * has a new frame again, so there's no black flash on resume either.
 */
export function pauseCamera(video, still = null) {
  const tracks = video.srcObject?.getVideoTracks() ?? [];
  const enabled = tracks.map((track) => track.enabled);
  showStill(video, still);
  video.pause();
  for (const track of tracks) track.enabled = false;

  let resumed = false;
  return async () => {
    if (resumed) return;
    resumed = true;
    tracks.forEach((track, i) => { track.enabled = enabled[i]; });
    try {
      await video.play();
    } finally {
      hideStillOnNextFrame(video, still);
    }
  };
}

function showStill(video, still) {
  if (!still || !video.videoWidth) return;
  still.width = video.videoWidth;
  still.height = video.videoHeight;
  try {
    still.getContext('2d').drawImage(video, 0, 0);
    still.hidden = false;
  } catch (e) {
    console.warn('Could not freeze the camera picture', e);
  }
}

function hideStillOnNextFrame(video, still) {
  if (!still || still.hidden) return;
  const hide = () => { still.hidden = true; };
  if (video.requestVideoFrameCallback) {
    video.requestVideoFrameCallback(hide);
    setTimeout(hide, 1500); // never leave the still up if no new frame comes
  } else hide();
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
