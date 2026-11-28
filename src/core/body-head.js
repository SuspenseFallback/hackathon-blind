// Finds a person's head from body (pose) landmarks when the face model can't read
// their face: turned to the side, facing away, or too far/blurry. Pure logic.
import { POSE_LANDMARKS } from '../constants.js';

const { NOSE, L_EAR, R_EAR, L_SH, R_SH } = POSE_LANDMARKS;
// Stricter than the face model's own bar: a body-only "person" with a vague head is
// more often a false detection (a coat on a chair, a poster) than a real person.
const seen = (p, min = 0.65) => p && (p.visibility ?? 1) >= min;

/**
 * A head box from body landmarks, for someone whose face the face model can't read.
 * view: 'side' (one ear and the nose showing), 'away' (back of the head: ears but no
 * nose), or 'unclear' (facing the camera, but the face is too small or blurry).
 * Returns null if the body doesn't clearly show a head and shoulders.
 */
export function headFromPose(pose) {
  const nose = pose[NOSE], lEar = pose[L_EAR], rEar = pose[R_EAR], lSh = pose[L_SH], rSh = pose[R_SH];
  const ears = [lEar, rEar].filter((p) => seen(p));
  const noseSeen = seen(nose);
  if (!ears.length && !noseSeen) return null; // no head visible
  if (!seen(lSh) && !seen(rSh)) return null; // a body without shoulders is likely a false detection
  // Facing the camera but no face found: only trust it with both shoulders clearly visible.
  if (noseSeen && ears.length === 2 && !(seen(lSh) && seen(rSh))) return null;

  const head = [...ears, ...(noseSeen ? [nose] : [])];
  const cx = head.reduce((a, p) => a + p.x, 0) / head.length;
  const cy = head.reduce((a, p) => a + p.y, 0) / head.length;
  // Head size from whatever is visible: ear distance, shoulder width, or neck length
  // (shoulder width and ear distance both shrink when someone turns side-on; the neck doesn't).
  const shoulders = [lSh, rSh].filter((p) => seen(p));
  const shY = shoulders.reduce((a, p) => a + p.y, 0) / shoulders.length;
  const earW = lEar && rEar ? Math.abs(lEar.x - rEar.x) : 0;
  const shW = lSh && rSh ? Math.abs(lSh.x - rSh.x) : 0;
  const w = Math.max(earW * 1.5, shW * 0.45, (shY - cy) * 0.9, 0.03);
  const h = w * 1.25;

  const view = !noseSeen ? 'away' : ears.length === 1 ? 'side' : 'unclear';
  return {
    landmarks: null,
    box: { x: cx - w / 2, y: cy - h * 0.45, w, h },
    blendshapes: {},
    viaCrop: false,
    view,
  };
}

