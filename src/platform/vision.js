import { timed } from './model-stats.js';
import { FaceLandmarker, GestureRecognizer, PoseLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';
import { headFromPose } from '../core/body-head.js';
import { MAX_FACES, DETECTION_CONFIDENCE, CROP_DETECTION_CONFIDENCE, HEAD_CROP_SIZE, POSE_LANDMARKS } from '../constants.js';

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
      minFaceDetectionConfidence: DETECTION_CONFIDENCE,
      minFacePresenceConfidence: DETECTION_CONFIDENCE,
      minTrackingConfidence: DETECTION_CONFIDENCE,
    })
  );

  const pose = await withGpuFallback((delegate) =>
    PoseLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: '/models/pose_landmarker_lite.task', delegate },
      runningMode: 'VIDEO',
      numPoses: MAX_FACES,
      minPoseDetectionConfidence: DETECTION_CONFIDENCE,
      minPosePresenceConfidence: DETECTION_CONFIDENCE,
      minTrackingConfidence: DETECTION_CONFIDENCE,
    })
  );

  const gestures = await withGpuFallback((delegate) =>
    GestureRecognizer.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: '/models/gesture_recognizer.task', delegate },
      runningMode: 'VIDEO',
      numHands: MAX_FACES * 2,
      minHandDetectionConfidence: DETECTION_CONFIDENCE,
      minHandPresenceConfidence: DETECTION_CONFIDENCE,
      minTrackingConfidence: DETECTION_CONFIDENCE,
      cannedGesturesClassifierOptions: {
        categoryAllowlist: ['Thumb_Up', 'Thumb_Down'],
        scoreThreshold: 0.6,
      },
    })
  );

  // Second face model for zoomed-in head crops (see detectPeople).
  const cropFace = await withGpuFallback((delegate) =>
    FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: '/models/face_landmarker.task', delegate },
      runningMode: 'IMAGE',
      numFaces: 1,
      outputFaceBlendshapes: true,
      minFaceDetectionConfidence: CROP_DETECTION_CONFIDENCE,
      minFacePresenceConfidence: CROP_DETECTION_CONFIDENCE,
    })
  );

  return { face: face.model, pose: pose.model, gestures: gestures.model, cropFace: cropFace.model, delegate: face.delegate };
}

const { NOSE, L_EAR, R_EAR, L_SH, R_SH } = POSE_LANDMARKS;
const cropCanvas = document.createElement('canvas');
cropCanvas.width = cropCanvas.height = HEAD_CROP_SIZE;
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
 * Returns detected faces, body poses, and recognized hand gestures with landmarks.
 */
let lastPoses = [];
let lastHands = [];
let lastCropFaces = [];
let lastBodyHeads = [];

export function detectPeople(models, source, timestamp, { refreshBodies = true, hands: wantHands = true } = {}) {
  const W = source.videoWidth || source.naturalWidth || source.width;
  const H = source.videoHeight || source.naturalHeight || source.height;

  const full = timed('face (full frame)', () => models.face.detectForVideo(source, timestamp));
  const faces = full.faceLandmarks.map((lm, i) => ({
    landmarks: lm,
    blendshapes: blendshapeMap(full.faceBlendshapes?.[i]),
    viaCrop: false,
  }));
  if (!refreshBodies) {
    // Keep last frame's far-away faces and side-on heads unless the full-frame model now covers them.
    for (const f of [...lastCropFaces, ...lastBodyHeads]) {
      if (faces.length >= MAX_FACES) break;
      if (!faces.some((g) => g.landmarks && pointNearFace(headPoint(f), g.landmarks))) faces.push(f);
    }
    return { faces, poses: lastPoses, hands: lastHands };
  }

  const poses = timed('body pose', () => models.pose.detectForVideo(source, timestamp + 0.5)).landmarks;
  // Hand gestures only matter for people in view; skip the model when nobody is.
  const result = wantHands ? timed('hand gestures', () => models.gestures.recognizeForVideo(source, timestamp + 1)) : { landmarks: [], gestures: [] };
  const hands = result.landmarks.map((landmarks, i) => ({ landmarks, gestures: result.gestures[i] }));
  lastPoses = poses;
  lastHands = hands;
  lastCropFaces = [];
  lastBodyHeads = [];

  for (const pose of poses) {
    if (faces.length >= MAX_FACES) break;
    const nose = pose[NOSE];
    if (!nose || faces.some((f) => f.landmarks && pointNearFace(nose, f.landmarks))) continue;

    // Crop size from shoulder width (or ear distance if shoulders are hidden).
    const shW = Math.abs(pose[L_SH].x - pose[R_SH].x) * W;
    const earW = Math.abs(pose[L_EAR].x - pose[R_EAR].x) * W;
    const side = Math.max(shW * 1.6, earW * 3, 64);
    const sx = nose.x * W - side / 2, sy = nose.y * H - side / 2;

    cropCtx.fillStyle = '#000';
    cropCtx.fillRect(0, 0, HEAD_CROP_SIZE, HEAD_CROP_SIZE);
    cropCtx.drawImage(source, sx, sy, side, side, 0, 0, HEAD_CROP_SIZE, HEAD_CROP_SIZE);
    const r = timed('face (head crop)', () => models.cropFace.detect(cropCanvas));
    if (!r.faceLandmarks.length) {
      // No readable face (turned to the side, facing away, or too far): the body still
      // shows where their head is, so they still count as a person.
      const head = headFromPose(pose);
      if (head) {
        faces.push(head);
        lastBodyHeads.push(head);
      }
      continue;
    }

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

  return { faces, poses, hands };
}

/** A point at the middle of a detected face or body-only head. */
function headPoint(f) {
  if (f.landmarks) return f.landmarks[1];
  return { x: f.box.x + f.box.w / 2, y: f.box.y + f.box.h / 2 };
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
