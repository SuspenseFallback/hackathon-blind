import { FaceLandmarker, PoseLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';

export const MAX_FACES = 4;

// Everything is served from our own server (see scripts/setup-assets.mjs).
async function withGpuFallback(create) {
  try {
    return { model: await create('GPU'), delegate: 'GPU' };
  } catch (e) {
    console.warn('GPU delegate failed, falling back to CPU', e);
    return { model: await create('CPU'), delegate: 'CPU' };
  }
}

export async function createVisionModels() {
  const fileset = await FilesetResolver.forVisionTasks('/mediapipe/wasm');

  const face = await withGpuFallback((delegate) =>
    FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: '/models/face_landmarker.task', delegate },
      runningMode: 'VIDEO',
      numFaces: MAX_FACES,
      outputFaceBlendshapes: true,
      minFaceDetectionConfidence: 0.5,
      minFacePresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    })
  );

  const pose = await withGpuFallback((delegate) =>
    PoseLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: '/models/pose_landmarker_lite.task', delegate },
      runningMode: 'VIDEO',
      numPoses: MAX_FACES,
      minPoseDetectionConfidence: 0.5,
      minPosePresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    })
  );

  // Second face model for zoomed-in head crops (see detectPeople).
  const cropFace = await withGpuFallback((delegate) =>
    FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: '/models/face_landmarker.task', delegate },
      runningMode: 'IMAGE',
      numFaces: 1,
      outputFaceBlendshapes: true,
      minFaceDetectionConfidence: 0.4,
      minFacePresenceConfidence: 0.4,
    })
  );

  return { face: face.model, pose: pose.model, cropFace: cropFace.model, delegate: face.delegate };
}

const CROP_SIZE = 256;
const cropCanvas = document.createElement('canvas');
cropCanvas.width = cropCanvas.height = CROP_SIZE;
const cropCtx = cropCanvas.getContext('2d');

/**
 * Finds every person's face, near or far.
 *
 * The face model's built-in detector is short-range: it shrinks the whole frame
 * to 128x128, so faces of people more than ~1.5m away (e.g. two people side by
 * side) become too small to find. The pose model finds whole bodies at a
 * distance, so for each body without a face we crop around its head and run
 * the face model on that zoomed-in crop.
 *
 * refreshBodies=false reuses the previous frame's poses and head crops (to halve
 * the cost); the full-frame face model still runs every frame.
 *
 * Returns { faces: [{ landmarks, blendshapes, viaCrop }], poses: [landmarks] }.
 */
let lastPoses = [];
let lastCropFaces = [];

export function detectPeople(models, source, timestamp, { refreshBodies = true } = {}) {
  const W = source.videoWidth || source.naturalWidth || source.width;
  const H = source.videoHeight || source.naturalHeight || source.height;

  const full = models.face.detectForVideo(source, timestamp);
  const faces = full.faceLandmarks.map((lm, i) => ({
    landmarks: lm,
    blendshapes: blendshapeMap(full.faceBlendshapes?.[i]),
    viaCrop: false,
  }));
  if (!refreshBodies) {
    // Keep last frame's far-away faces unless the full-frame model now covers them.
    for (const f of lastCropFaces) {
      if (faces.length >= MAX_FACES) break;
      if (!faces.some((g) => pointNearFace(f.landmarks[1], g.landmarks))) faces.push(f);
    }
    return { faces, poses: lastPoses };
  }

  const poses = models.pose.detectForVideo(source, timestamp + 0.5).landmarks;
  lastPoses = poses;
  lastCropFaces = [];

  for (const pose of poses) {
    if (faces.length >= MAX_FACES) break;
    const nose = pose[0];
    if (!nose || faces.some((f) => pointNearFace(nose, f.landmarks))) continue;

    // Crop size from shoulder width (or ear distance if shoulders are hidden).
    const shW = Math.abs(pose[11].x - pose[12].x) * W;
    const earW = Math.abs(pose[7].x - pose[8].x) * W;
    const side = Math.max(shW * 1.6, earW * 3, 64);
    const sx = nose.x * W - side / 2, sy = nose.y * H - side / 2;

    cropCtx.fillStyle = '#000';
    cropCtx.fillRect(0, 0, CROP_SIZE, CROP_SIZE);
    cropCtx.drawImage(source, sx, sy, side, side, 0, 0, CROP_SIZE, CROP_SIZE);
    const r = models.cropFace.detect(cropCanvas);
    if (!r.faceLandmarks.length) continue;

    // Map crop coordinates back to full-frame normalized coordinates.
    const landmarks = r.faceLandmarks[0].map((p) => ({
      x: (sx + p.x * side) / W,
      y: (sy + p.y * side) / H,
      z: p.z,
    }));
    const face = { landmarks, blendshapes: blendshapeMap(r.faceBlendshapes?.[0]), viaCrop: true };
    faces.push(face);
    lastCropFaces.push(face);
  }

  return { faces, poses };
}

function pointNearFace(pt, landmarks) {
  let minX = 1, minY = 1, maxX = 0, maxY = 0;
  for (const p of landmarks) {
    if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
  }
  const padX = (maxX - minX) * 0.3, padY = (maxY - minY) * 0.3;
  return pt.x > minX - padX && pt.x < maxX + padX && pt.y > minY - padY && pt.y < maxY + padY;
}

/** Turns a blendshape list into a { name: score } map. */
export function blendshapeMap(classifications) {
  const map = {};
  for (const c of classifications?.categories ?? []) map[c.categoryName] = c.score;
  return map;
}

const TORSO_SIZE = 16;
const torsoCanvas = document.createElement('canvas');
torsoCanvas.width = torsoCanvas.height = TORSO_SIZE;
const torsoCtx = torsoCanvas.getContext('2d', { willReadFrequently: true });

/**
 * RGBA pixels of the middle of someone's chest (their shirt), from pose
 * landmarks. Returns null if the shoulders aren't clearly visible.
 */
export function sampleTorso(source, pose) {
  const W = source.videoWidth || source.naturalWidth || source.width;
  const H = source.videoHeight || source.naturalHeight || source.height;
  const ls = pose[11], rs = pose[12], lh = pose[23], rh = pose[24];
  if ((ls.visibility ?? 1) < 0.6 || (rs.visibility ?? 1) < 0.6) return null;

  const shW = Math.abs(ls.x - rs.x) * W;
  const shY = ((ls.y + rs.y) / 2) * H;
  const hipsVisible = (lh.visibility ?? 1) > 0.5 && (rh.visibility ?? 1) > 0.5;
  const bottom = hipsVisible ? ((lh.y + rh.y) / 2) * H : shY + shW * 1.1;

  // Inner part of the torso: avoids arms, background and the neck.
  const x0 = Math.min(ls.x, rs.x) * W + shW * 0.2;
  const x1 = Math.max(ls.x, rs.x) * W - shW * 0.2;
  const y0 = shY + shW * 0.15;
  const y1 = Math.min(bottom - shW * 0.1, H);
  if (x1 - x0 < 8 || y1 - y0 < 8 || x0 < 0 || x1 > W || y0 > H) return null;

  torsoCtx.drawImage(source, x0, y0, x1 - x0, y1 - y0, 0, 0, TORSO_SIZE, TORSO_SIZE);
  return torsoCtx.getImageData(0, 0, TORSO_SIZE, TORSO_SIZE).data;
}
