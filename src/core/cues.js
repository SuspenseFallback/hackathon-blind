// Body-language and gaze cues from MediaPipe landmarks. Pure logic.

import { POSE_LANDMARKS, FACE_LANDMARKS, HAND_LANDMARKS } from '../constants.js';

const { NOSE, L_SH, R_SH, L_EL, R_EL, L_WR, R_WR, L_HIP, R_HIP, L_KNEE, R_KNEE, L_ANKLE, R_ANKLE } = POSE_LANDMARKS;
const { NOSE_TIP, FACE_R_EDGE, FACE_L_EDGE } = FACE_LANDMARKS;
const { WRIST, THUMB_MCP, THUMB_TIP, INDEX_PIP, INDEX_TIP, MIDDLE_MCP, MIDDLE_PIP, MIDDLE_TIP, RING_PIP, RING_TIP, PINKY_PIP, PINKY_TIP } = HAND_LANDMARKS;

const vis = (p, min = 0.5) => p && (p.visibility ?? 1) >= min;
const POSTURE_HOLD_MS = 700;
const POSTURE_CUE_MS = 1200;

/** Head turn from face mesh: ~0 facing camera, ±0.3+ turned away. */
export function headYaw(faceLandmarks) {
  const n = faceLandmarks[NOSE_TIP], r = faceLandmarks[FACE_R_EDGE], l = faceLandmarks[FACE_L_EDGE];
  const width = Math.abs(l.x - r.x) || 1e-6;
  return (n.x - (l.x + r.x) / 2) / width;
}

/** Pick the pose (if any) whose nose sits inside/near this face box. */
export function matchPose(box, poses) {
  let best = null, bestD = Infinity;
  for (const p of poses) {
    const n = p[NOSE];
    if (!n) continue;
    const d = Math.hypot(n.x - (box.x + box.w / 2), n.y - (box.y + box.h / 2));
    if (d < box.w * 1.0 && d < bestD) { best = p; bestD = d; }
  }
  return best;
}

/** Associate detected hands with the closest person's pose wrists. */
export function matchHands(pose, hands, poses = [pose]) {
  if (!pose) return [];
  const shoulderWidth = Math.hypot(pose[L_SH].x - pose[R_SH].x, pose[L_SH].y - pose[R_SH].y);
  const wristPoints = (p) => [p[L_WR], p[R_WR]].filter((w) => vis(w, 0.3));
  const ownWrists = wristPoints(pose);
  if (!ownWrists.length || !shoulderWidth) return [];

  return hands.filter((hand) => {
    const wrist = hand[WRIST];
    if (!wrist) return false;
    let nearestPose = null, nearestDistance = Infinity;
    for (const candidate of poses) {
      for (const candidateWrist of wristPoints(candidate)) {
        const d = Math.hypot(wrist.x - candidateWrist.x, wrist.y - candidateWrist.y);
        if (d < nearestDistance) {
          nearestPose = candidate;
          nearestDistance = d;
        }
      }
    }
    return nearestPose === pose && nearestDistance < shoulderWidth * 0.75;
  });
}

/**
 * Updates per-person cue state and returns the current cues.
 * state: persistent object for this person. box: face box. pose: landmarks or null.
 * blendshapes: face muscle scores (for talking).
 * actionable: also compute the actionable cues (talking to you / someone else, hand held out).
 */
export function updateCues(state, { box, faceLandmarks, pose, hands = [], blendshapes = {} }, now, { actionable = false } = {}) {
  const cues = {};

  // Gaze
  const yaw = headYaw(faceLandmarks);
  state.yaw = state.yaw == null ? yaw : state.yaw * 0.6 + yaw * 0.4;
  cues.lookingAtYou = Math.abs(state.yaw) < 0.12;
  cues.lookingAway = Math.abs(state.yaw) > 0.25;

  // Approaching: face growing quickly vs. a slow baseline
  state.fastW = state.fastW == null ? box.w : state.fastW * 0.7 + box.w * 0.3;
  state.slowW = state.slowW == null ? box.w : state.slowW * 0.97 + box.w * 0.03;
  cues.comingCloser = state.fastW > state.slowW * 1.25;

  updatePosture(state, pose, now, cues);

  if (pose && vis(pose[L_SH]) && vis(pose[R_SH])) {
    const ls = pose[L_SH], rs = pose[R_SH];
    const shW = Math.abs(ls.x - rs.x) || 1e-6;
    const shY = (ls.y + rs.y) / 2;
    const hipY = vis(pose[L_HIP], 0.3) && vis(pose[R_HIP], 0.3) ? (pose[L_HIP].y + pose[R_HIP].y) / 2 : shY + shW * 1.6;
    const lw = pose[L_WR], rw = pose[R_WR];

    // Hand raised: a wrist above the nose
    const nose = pose[NOSE];
    const raised = [lw, rw].filter((w) => vis(w) && w.y < nose.y);
    cues.handRaised = raised.length > 0;

    // Waving: a raised wrist moving side to side
    state.wristX = (state.wristX || []).filter((s) => now - s.t < 1200);
    if (raised.length) state.wristX.push({ t: now, x: raised[0].x });
    cues.waving = cues.handRaised && isOscillating(state.wristX, shW * 0.25);

    // Arms crossed: both wrists at chest height, on the opposite side of the body
    if (vis(lw, 0.4) && vis(rw, 0.4)) {
      const chest = (w) => w.y > shY && w.y < hipY + shW * 0.2;
      const swapped = Math.sign(lw.x - rw.x) !== Math.sign(ls.x - rs.x);
      const nearOppositeElbows =
        vis(pose[L_EL], 0.3) && vis(pose[R_EL], 0.3) &&
        Math.hypot(lw.x - pose[R_EL].x, lw.y - pose[R_EL].y) < shW * 0.6 &&
        Math.hypot(rw.x - pose[L_EL].x, rw.y - pose[L_EL].y) < shW * 0.6;
      cues.armsCrossed = chest(lw) && chest(rw) && (swapped || nearOppositeElbows);
    }

    // Hand on face: a wrist inside the (expanded) face box
    const inFace = (w) =>
      vis(w) && w.x > box.x - box.w * 0.3 && w.x < box.x + box.w * 1.3 && w.y > box.y - box.h * 0.2 && w.y < box.y + box.h * 1.4;
    cues.handOnFace = !cues.handRaised && (inFace(lw) || inFace(rw));
  }

  const thumbs = hands.map(thumbDirection);
  cues.thumbsUp = thumbs.includes('up');
  cues.thumbsDown = thumbs.includes('down');

  if (actionable) {
    // Talking: the jaw keeps opening and closing over the last ~1.5s.
    state.jaw = (state.jaw || []).filter((j) => now - j.t < 1500);
    state.jaw.push({ t: now, v: blendshapes.jawOpen ?? 0 });
    const talking = isTalking(state.jaw);
    // Facing you (not turned away) while talking = probably talking to you.
    cues.talkingToYou = talking && !cues.lookingAway;
    cues.talkingToOther = talking && cues.lookingAway;

    // Hand held out (e.g. for a handshake): a wrist between chest and hip
    // height, clearly closer to the camera than the shoulders.
    if (pose && vis(pose[L_SH]) && vis(pose[R_SH])) {
      const ls = pose[L_SH], rs = pose[R_SH];
      const shW = Math.abs(ls.x - rs.x) || 1e-6;
      const shY = (ls.y + rs.y) / 2, shZ = (ls.z + rs.z) / 2;
      const out = (w) => vis(w, 0.6) && w.y > shY && w.y < shY + shW * 1.8 && shZ - w.z > shW * 0.6;
      cues.handOut = !cues.armsCrossed && !cues.handRaised && (out(pose[L_WR]) || out(pose[R_WR]));
    }
  }

  // Debounce: a cue must hold for ~0.5s before it counts.
  state.cueSince = state.cueSince || {};
  const stable = {};
  for (const [k, v] of Object.entries(cues)) {
    if (!v) { delete state.cueSince[k]; continue; }
    state.cueSince[k] ??= now;
    stable[k] = now - state.cueSince[k] >= (k === 'waving' ? 200 : 500);
  }
  return stable;
}

function updatePosture(state, pose, now, cues) {
  const posture = classifyPosture(pose);
  if (posture) {
    if (state.postureCandidate !== posture) {
      state.postureCandidate = posture;
      state.postureCandidateSince = now;
    } else if (now - state.postureCandidateSince >= POSTURE_HOLD_MS) {
      if (!state.posture) state.posture = posture;
      else if (state.posture !== posture) {
        state.posture = posture;
        state.postureCue = posture === 'standing' ? 'standingUp' : 'sittingDown';
        state.postureCueAt = now;
      }
    }
  }

  if (state.postureCue && now - state.postureCueAt < POSTURE_CUE_MS) cues[state.postureCue] = true;
  else state.postureCue = null;
}

function classifyPosture(pose) {
  if (!pose) return null;
  const legs = [
    [L_HIP, L_KNEE, L_ANKLE],
    [R_HIP, R_KNEE, R_ANKLE],
  ].filter(([hip, knee, ankle]) => vis(pose[hip]) && vis(pose[knee]) && vis(pose[ankle]));
  if (!legs.length) return null;

  const angles = legs.map(([hip, knee, ankle]) => jointAngle(pose[hip], pose[knee], pose[ankle]));
  const hipY = legs.reduce((sum, [hip]) => sum + pose[hip].y, 0) / legs.length;
  const kneeY = legs.reduce((sum, [, knee]) => sum + pose[knee].y, 0) / legs.length;
  const legLength = legs.reduce((sum, [hip, , ankle]) => sum + distance(pose[hip], pose[ankle]), 0) / legs.length;
  const angle = angles.reduce((sum, value) => sum + value, 0) / angles.length;

  if (angle < 130 && hipY > kneeY - legLength * 0.55) return 'sitting';
  if (angle > 155 && hipY < kneeY - legLength * 0.1) return 'standing';
  return null;
}

function jointAngle(a, joint, b) {
  const ax = a.x - joint.x, ay = a.y - joint.y, az = (a.z ?? 0) - (joint.z ?? 0);
  const bx = b.x - joint.x, by = b.y - joint.y, bz = (b.z ?? 0) - (joint.z ?? 0);
  const aLength = Math.hypot(ax, ay, az), bLength = Math.hypot(bx, by, bz);
  if (!aLength || !bLength) return 0;
  const cosine = Math.max(-1, Math.min(1, (ax * bx + ay * by + az * bz) / (aLength * bLength)));
  return Math.acos(cosine) * (180 / Math.PI);
}

function thumbDirection(hand) {
  const wrist = hand[WRIST], thumbMcp = hand[THUMB_MCP], thumbTip = hand[THUMB_TIP], middleMcp = hand[MIDDLE_MCP];
  if (!wrist || !thumbMcp || !thumbTip || !middleMcp) return null;
  const scale = distance(wrist, middleMcp);
  if (!scale || distance(thumbMcp, thumbTip) < scale * 0.45) return null;

  const fingers = [
    [INDEX_PIP, INDEX_TIP],
    [MIDDLE_PIP, MIDDLE_TIP],
    [RING_PIP, RING_TIP],
    [PINKY_PIP, PINKY_TIP],
  ];
  const curled = fingers.every(([pipIndex, tipIndex]) => {
    const pip = hand[pipIndex], tip = hand[tipIndex];
    return pip && tip && distance(tip, wrist) < distance(pip, wrist) + scale * 0.2;
  });
  if (!curled) return null;

  const vertical = thumbTip.y - thumbMcp.y;
  if (vertical < -scale * 0.25) return 'up';
  if (vertical > scale * 0.25) return 'down';
  return null;
}

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y, (a.z ?? 0) - (b.z ?? 0));
}

/** Jaw opening and closing repeatedly (speech), not a single yawn or a held smile. */
export function isTalking(samples) {
  if (samples.length < 8) return false;
  const vals = samples.map((s) => s.v);
  if (Math.max(...vals) - Math.min(...vals) < 0.1) return false;
  let changes = 0, dir = 0;
  for (let i = 1; i < vals.length; i++) {
    const d = vals[i] - vals[i - 1];
    if (Math.abs(d) < 0.025) continue;
    const nd = Math.sign(d);
    if (dir && nd !== dir) changes++;
    dir = nd;
  }
  return changes >= 3;
}

function isOscillating(samples, minSwing) {
  if (samples.length < 5) return false;
  let changes = 0, dir = 0, lastExtreme = samples[0].x;
  for (const s of samples) {
    const d = s.x - lastExtreme;
    if (Math.abs(d) < minSwing) continue;
    const nd = Math.sign(d);
    if (dir && nd !== dir) changes++;
    dir = nd;
    lastExtreme = s.x;
  }
  return changes >= 1;
}
