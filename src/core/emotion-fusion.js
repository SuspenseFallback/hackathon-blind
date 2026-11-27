// Combines the emotion classifier with MediaPipe blendshapes, smooths over
// time, and turns it into a short, hedged phrase. Pure logic.

// How sure we must be before naming each emotion. The classifier over-reads
// negative emotions on resting webcam faces, and some words are alarming to
// hear (e.g. "disgusted"), so those need much stronger evidence.
// If the top emotion misses its bar, the next one that passes is used, else neutral.
export const MIN_CONFIDENCE = {
  happiness: 0.15,
  surprise: 0.3,
  sadness: 0.45,
  fear: 0.45,
  anger: 0.5,
  contempt: 0.5,
  disgust: 0.65,
};

/** Blend new classifier probabilities into the person's running average. */
export function smoothProbs(state, probs, alpha = 0.45) {
  if (!state.probs) state.probs = { ...probs };
  else for (const k in probs) state.probs[k] = state.probs[k] * (1 - alpha) + probs[k] * alpha;
  return state.probs;
}

const avg = (a, b) => ((a ?? 0) + (b ?? 0)) / 2;

/** Adjust the classifier with facial muscle signals (MediaPipe blendshapes, 0..1). */
export function fuse(probs, bs = {}) {
  const p = { ...probs };
  const smile = avg(bs.mouthSmileLeft, bs.mouthSmileRight);
  const jaw = bs.jawOpen ?? 0;
  const browUp = Math.max(bs.browInnerUp ?? 0, avg(bs.browOuterUpLeft, bs.browOuterUpRight));
  const eyeWide = avg(bs.eyeWideLeft, bs.eyeWideRight);
  const frown = avg(bs.mouthFrownLeft, bs.mouthFrownRight);
  const browDown = avg(bs.browDownLeft, bs.browDownRight);
  const squint = avg(bs.eyeSquintLeft, bs.eyeSquintRight);
  const press = avg(bs.mouthPressLeft, bs.mouthPressRight);
  const stretch = avg(bs.mouthStretchLeft, bs.mouthStretchRight);

  // AffectNet models often read a gentle closed-mouth smile as "contempt".
  // Contempt is a one-sided smirk; a symmetric smile is happiness.
  const smileAsym = Math.abs((bs.mouthSmileLeft ?? 0) - (bs.mouthSmileRight ?? 0));
  if (smile > 0.4 && smileAsym < 0.2) {
    p.happiness += p.contempt * 0.9;
    p.contempt *= 0.1;
  }
  if (smile > 0.45) p.happiness += 0.35 * smile;
  if (smile < 0.08) p.happiness *= 0.6;

  if (smile < 0.3) {
    // Surprise: raised brows / wide eyes, stronger with a dropped jaw.
    if (browUp > 0.3 || eyeWide > 0.25) p.surprise += 0.12 + 0.35 * Math.min(1, jaw * 1.8);
    // Fear: brows up + wide eyes + lips stretched sideways.
    if (browUp > 0.3 && eyeWide > 0.25 && stretch > 0.15) p.fear += 0.25;
    // Anger: brows pulled down + squint or pressed lips.
    if (browDown > 0.3 && (squint > 0.3 || press > 0.2)) p.anger += 0.3 * browDown;
  }
  if (frown > 0.3) p.sadness += 0.15 * frown;

  const sum = Object.values(p).reduce((a, b) => a + b, 0);
  for (const k in p) p[k] /= sum;
  return { p, smile, jaw };
}

/**
 * Returns { key, phrase, label, confidence }.
 * key: coarse category, used to decide if the expression "changed".
 */
export function describeEmotion(probs, bs) {
  const { p, smile, jaw } = fuse(probs, bs);
  const ranked = Object.keys(p).sort((a, b) => p[b] - p[a]);
  const top = ranked.find((k) => k !== 'neutral' && p[k] >= (MIN_CONFIDENCE[k] ?? 0) && p[k] >= p.neutral * 0.8) ?? 'neutral';
  const c = p[top];

  switch (top) {
    case 'happiness':
      if (c > 0.7 && (jaw > 0.25 || smile > 0.7)) return out('excited', 'happy and excited', 'Excited', c);
      if (c > 0.55) return out('happy', 'happy', 'Happy', c);
      return out('happy', 'pleased', 'Happy', c);
    case 'surprise':
      return out('surprised', c > 0.55 ? 'surprised' : 'a little surprised', 'Surprised', c);
    case 'sadness':
      return out('sad', c > 0.65 ? 'sad' : 'a little down', 'Sad', c);
    case 'anger':
      return out('angry', c > 0.75 ? 'angry' : 'frustrated', 'Angry', c);
    case 'contempt':
      return out('unimpressed', 'unimpressed', 'Contempt', c);
    case 'disgust':
      return out('displeased', 'displeased', 'Disgust', c);
    case 'fear':
      return out('worried', c > 0.65 ? 'worried' : 'a bit nervous', 'Fear', c);
    default:
      return out('neutral', 'calm', 'Neutral', p.neutral);
  }
}

const out = (key, phrase, label, confidence) => ({ key, phrase, label, confidence });

/**
 * Only switch to a new expression once it has held for `holdMs`.
 * Returns the stable emotion for this person.
 */
export function stabilize(state, emo, now, holdMs = 1200) {
  if (!state.stable || emo.key === state.stable.key) {
    state.stable = emo; // first reading, or same category (refresh phrase/confidence)
    state.candidate = null;
    return emo;
  }
  if (!state.candidate || state.candidate.key !== emo.key) state.candidate = { key: emo.key, since: now };
  if (now - state.candidate.since >= holdMs) {
    state.stable = emo;
    state.candidate = null;
  }
  return state.stable;
}
