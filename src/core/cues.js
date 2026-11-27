// Matches recognized thumbs gestures to tracked people. Pure logic.

import { POSE_LANDMARKS, HAND_LANDMARKS } from '../constants.js';

const { NOSE, L_SH, R_SH, L_WR, R_WR } = POSE_LANDMARKS;
const { WRIST } = HAND_LANDMARKS;
const THUMB_GESTURE_THRESHOLD = 0.6;

const vis = (p, min = 0.5) => p && (p.visibility ?? 1) >= min;

/** Pick the pose (if any) whose nose sits inside/near this face box. */
export function matchPose(box, poses) {
  let best = null, bestD = Infinity;
  for (const p of poses) {
    const n = p[NOSE];
    if (!n) continue;
    const d = Math.hypot(n.x - (box.x + box.w / 2), n.y - (box.y + box.h / 2));
    if (d < box.w && d < bestD) { best = p; bestD = d; }
  }
  return best;
}

/** Associate recognized gestures with the closest person's pose wrists. */
export function matchHands(pose, hands, poses = [pose]) {
  if (!pose) return [];
  const shoulderWidth = Math.hypot(pose[L_SH].x - pose[R_SH].x, pose[L_SH].y - pose[R_SH].y);
  const wristPoints = (p) => [p[L_WR], p[R_WR]].filter((w) => vis(w, 0.3));
  if (!wristPoints(pose).length || !shoulderWidth) return [];

  return hands.filter((hand) => {
    const wrist = hand.landmarks[WRIST];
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

/** Stable thumbs-up/down cues from MediaPipe's built-in gesture categories. */
export function updateCues(state, { hands = [] }, now) {
  const categories = hands.flatMap((hand) => hand.gestures ?? []);
  const cues = {
    thumbsUp: categories.some((gesture) => gesture.categoryName === 'Thumb_Up' && gesture.score >= THUMB_GESTURE_THRESHOLD),
    thumbsDown: categories.some((gesture) => gesture.categoryName === 'Thumb_Down' && gesture.score >= THUMB_GESTURE_THRESHOLD),
  };

  state.cueSince ??= {};
  const stable = {};
  for (const [cue, active] of Object.entries(cues)) {
    if (!active) {
      delete state.cueSince[cue];
      continue;
    }
    state.cueSince[cue] ??= now;
    stable[cue] = now - state.cueSince[cue] >= 500;
  }
  return stable;
}
