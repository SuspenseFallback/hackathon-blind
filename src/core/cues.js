// Body-language and gaze cues from MediaPipe landmarks. Pure logic.

// Pose landmark indices (MediaPipe BlazePose):
const NOSE = 0, L_SH = 11, R_SH = 12, L_EL = 13, R_EL = 14, L_WR = 15, R_WR = 16, L_HIP = 23, R_HIP = 24;
// Face mesh indices:
const NOSE_TIP = 1, FACE_R_EDGE = 234, FACE_L_EDGE = 454;

const vis = (p, min = 0.5) => p && (p.visibility ?? 1) >= min;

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

/**
 * Updates per-person cue state and returns the current cues.
 * state: persistent object for this person. box: face box. pose: landmarks or null.
 * blendshapes: face muscle scores (for talking).
 * actionable: also compute the actionable cues (talking to you / someone else, hand held out).
 */
export function updateCues(state, { box, faceLandmarks, pose, blendshapes = {} }, now, { actionable = false } = {}) {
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
