// Opens the rear camera (falls back to any camera, e.g. a laptop webcam).
export async function startCamera(video) {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    throw new Error(
      'Camera needs HTTPS. On a phone, run "npm run dev:phone" and open the https:// address on port 5443.'
    );
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
  });
  video.srcObject = stream;
  await video.play();
  return stream;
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
