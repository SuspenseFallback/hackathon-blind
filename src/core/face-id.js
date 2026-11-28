// Face recognition ("face fingerprints") within one session. Pure logic: no browser APIs.
//
// 1. fivePoints(): the 5 points face-recognition models are aligned with
//    (eyes, nose tip, mouth corners), taken from MediaPipe's face mesh.
// 2. similarityTransform(): the rotation + scale + shift that lines those points
//    up with the model's standard 112x112 face template.
// 3. createFaceRegistry(): remembers each person's fingerprint (in memory only)
//    and decides whether someone who appears is a person seen before.
import { FACE_MESH_POINTS, FACE_ID_TEMPLATE, PERSON_LETTERS } from '../constants.js';

/**
 * The 5 alignment points in pixels, in the order the template expects:
 * eye on the image's left, eye on the image's right, nose tip,
 * mouth corner on the image's left, mouth corner on the image's right.
 * landmarks: MediaPipe face mesh (normalized 0..1). W, H: image size in pixels.
 */
export function fivePoints(landmarks, W, H) {
  const px = (i) => ({ x: landmarks[i].x * W, y: landmarks[i].y * H });
  const byX = (a, b) => (a.x <= b.x ? [a, b] : [b, a]);
  const [eyeL, eyeR] = byX(px(FACE_MESH_POINTS.EYE_A), px(FACE_MESH_POINTS.EYE_B));
  const [mouthL, mouthR] = byX(px(FACE_MESH_POINTS.MOUTH_A), px(FACE_MESH_POINTS.MOUTH_B));
  return [eyeL, eyeR, px(FACE_MESH_POINTS.NOSE_TIP), mouthL, mouthR];
}

/** Distance between the eyes in pixels: a measure of how big (close) the face is. */
export const eyeDistance = (pts) => Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);

/**
 * How much the head is turned: 0 = facing the camera, ~0.5+ = side-on.
 * The nose tip sits halfway between the eyes when facing forward.
 */
export function headTurn(pts) {
  const mid = (pts[0].x + pts[1].x) / 2;
  return Math.abs(pts[2].x - mid) / (eyeDistance(pts) || 1);
}

/**
 * Least-squares similarity transform (rotation, uniform scale, shift) mapping
 * src points onto dst points. Returns { a, b, tx, ty } meaning:
 *   x' = a*x - b*y + tx
 *   y' = b*x + a*y + ty
 * (In canvas terms: ctx.setTransform(a, b, -b, a, tx, ty).)
 */
export function similarityTransform(src, dst = FACE_ID_TEMPLATE) {
  const n = src.length;
  const ms = { x: 0, y: 0 }, md = { x: 0, y: 0 };
  for (let i = 0; i < n; i++) {
    ms.x += src[i].x / n; ms.y += src[i].y / n;
    md.x += dst[i][0] / n; md.y += dst[i][1] / n;
  }
  // Treat points as complex numbers: (a + bi) = sum(Q * conj(P)) / sum(|P|^2)
  let re = 0, im = 0, norm = 0;
  for (let i = 0; i < n; i++) {
    const px = src[i].x - ms.x, py = src[i].y - ms.y;
    const qx = dst[i][0] - md.x, qy = dst[i][1] - md.y;
    re += qx * px + qy * py;
    im += qy * px - qx * py;
    norm += px * px + py * py;
  }
  const a = re / (norm || 1), b = im / (norm || 1);
  return { a, b, tx: md.x - (a * ms.x - b * ms.y), ty: md.y - (b * ms.x + a * ms.y) };
}

/** Scale a vector to length 1 (so cosine similarity is just a dot product). */
export function normalize(v) {
  let s = 0;
  for (const x of v) s += x * x;
  const n = Math.sqrt(s) || 1;
  return Float32Array.from(v, (x) => x / n);
}

/** Cosine similarity of two length-1 vectors: 1 = identical, ~0 = unrelated. */
export function cosine(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

/**
 * Remembers the people seen this session (in memory only; nothing is stored or sent).
 * Identity is only claimed when the match is clear: if a face is close to more than
 * one past person, or not close enough to anyone, it's treated as someone new.
 */
export function createFaceRegistry({ matchThreshold, margin, maxSamples }) {
  const people = []; // { letter, sum: Float32Array | null, samples, present, retired }
  let nextLetter = 0;

  const fingerprint = (p) => (p.sum ? normalize(p.sum) : null);

  /**
   * Who is this new face? emb: their fingerprint (length-1), or null if no good
   * view of the face was available.
   * visibleLetters: letters of the OTHER people on screen right now. Everyone else is a
   * candidate, including someone whose old track only just dropped out (a fast move can
   * make the tracker start a new track for the same person; that's not someone new).
   * Returns { letter, returning, resumed, score, runnerUp }:
   *   returning: matched someone seen before
   *   resumed:   ...who was still counted as here (so: same person, say nothing)
   */
  function identify(emb, { visibleLetters = [] } = {}) {
    let best = null, second = null;
    if (emb) {
      const scored = people
        .filter((p) => !p.retired && p.sum && !visibleLetters.includes(p.letter))
        .map((p) => ({ p, score: cosine(emb, fingerprint(p)) }))
        .sort((x, y) => y.score - x.score);
      [best, second] = scored;
      if (best && best.score >= matchThreshold) {
        const clear = !second || best.score - second.score >= margin;
        // Two candidates that also match EACH OTHER are one person recorded twice
        // (an earlier miss). Merge them instead of refusing to choose, or every later
        // return would fail the same way.
        const duplicate = second && !clear && cosine(fingerprint(best.p), fingerprint(second.p)) >= matchThreshold;
        if (clear || duplicate) {
          if (duplicate) merge(best.p, second.p);
          const resumed = best.p.present;
          best.p.present = true;
          addSample(best.p.letter, emb);
          return { letter: best.p.letter, returning: true, resumed, score: best.score, runnerUp: second?.score ?? null };
        }
      }
    }
    const letter = PERSON_LETTERS[nextLetter++ % PERSON_LETTERS.length];
    people.push({ letter, sum: null, samples: 0, present: true, retired: false });
    if (emb) addSample(letter, emb);
    return { letter, returning: false, resumed: false, score: best?.score ?? null, runnerUp: second?.score ?? null };
  }

  /** Fold a duplicate record into the real one; the duplicate stops competing. */
  function merge(into, dup) {
    into.sum = into.sum.map((v, i) => v + dup.sum[i]);
    into.samples += dup.samples;
    dup.retired = true;
    dup.present = false;
  }

  /** Add another good view of someone's face (makes later matching more reliable). */
  function addSample(letter, emb) {
    const p = people.find((x) => x.letter === letter && x.present);
    if (!p || !emb || p.samples >= maxSamples) return;
    p.sum = p.sum ? p.sum.map((v, i) => v + emb[i]) : Float32Array.from(emb);
    p.samples++;
  }

  function left(letter) {
    const p = people.find((x) => x.letter === letter && x.present);
    if (p) p.present = false;
  }

  /** The same person picked up again by position (no face to compare): mark them here. */
  function rejoin(letter) {
    const p = people.find((x) => x.letter === letter && !x.retired);
    if (p) p.present = true;
  }

  return { identify, addSample, left, rejoin, get people() { return people; } };
}
