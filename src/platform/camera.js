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
      // iPhone: using the microphone (speech recognition or recording) can mute or
      // stop the camera's stream. If it doesn't come back by itself, reopen the camera.
      if (await cameraInterrupted(tracks)) {
        tracks.forEach((track) => track.stop());
        await startCamera(video);
      } else {
        await video.play();
      }
    } finally {
      hideStillOnNextFrame(video, still);
    }
  };
}

/** True if a camera track has ended, or is muted and doesn't unmute within waitMs. */
async function cameraInterrupted(tracks, waitMs = 700) {
  if (tracks.some((track) => track.readyState === 'ended')) return true;
  const muted = tracks.filter((track) => track.muted);
  if (!muted.length) return false;
  await new Promise((resolve) => {
    const timer = setTimeout(resolve, waitMs);
    const check = () => { if (!muted.some((t) => t.muted)) { clearTimeout(timer); resolve(); } };
    muted.forEach((track) => track.addEventListener?.('unmute', check, { once: true }));
  });
  return tracks.some((track) => track.muted || track.readyState === 'ended');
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
    // Wait for the second new frame: the first one after a camera restart can be black.
    video.requestVideoFrameCallback(() => video.requestVideoFrameCallback(hide));
    setTimeout(hide, 2000); // never leave the still up if no new frames come
  } else setTimeout(hide, 300);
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
