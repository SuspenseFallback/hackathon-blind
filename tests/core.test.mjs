// Run: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTracker } from '../src/core/tracker.js';
import { createAnnouncer, summarize, personName } from '../src/core/announcer.js';
import { describeEmotion, stabilize } from '../src/core/emotion-fusion.js';

const box = (x, w = 0.15) => ({ x, y: 0.3, w, h: w * 1.2 });
const P = (over) => ({ anger: 0.02, contempt: 0.02, disgust: 0.02, fear: 0.02, happiness: 0.02, neutral: 0.86, sadness: 0.02, surprise: 0.02, ...over });

test('tracker confirms after 400ms, keeps ids, reports leaving', () => {
  const tr = createTracker();
  let r = tr.update([{ box: box(0.1) }], 0);
  assert.equal(r.visible.length, 0);
  r = tr.update([{ box: box(0.11) }], 450);
  assert.equal(r.events[0].type, 'appeared');
  const id = r.visible[0].id;
  r = tr.update([{ box: box(0.12) }, { box: box(0.7) }], 500);
  assert.equal(r.visible.find((t) => t.box.x < 0.5).id, id);
  r = tr.update([{ box: box(0.7) }], 2000);
  assert.ok(r.events.some((e) => e.type === 'left' && e.track.id === id));
});

test('describeEmotion: smile -> happy, big grin + open jaw -> excited, weak negative -> neutral', () => {
  assert.equal(describeEmotion(P({ happiness: 0.6, neutral: 0.3 }), { mouthSmileLeft: 0.6, mouthSmileRight: 0.6 }).key, 'happy');
  assert.equal(describeEmotion(P({ happiness: 0.8, neutral: 0.1 }), { mouthSmileLeft: 0.9, mouthSmileRight: 0.9, jawOpen: 0.5 }).key, 'excited');
  assert.equal(describeEmotion(P({ sadness: 0.4, neutral: 0.38 }), {}).key, 'neutral');
  // symmetric gentle smile misread as contempt -> happy; one-sided smirk stays contempt
  assert.equal(describeEmotion(P({ contempt: 0.56, happiness: 0.33, neutral: 0.11 }), { mouthSmileLeft: 0.6, mouthSmileRight: 0.64 }).key, 'happy');
  assert.equal(describeEmotion(P({ contempt: 0.7, neutral: 0.2 }), { mouthSmileLeft: 0.5, mouthSmileRight: 0.05 }).key, 'unimpressed');
  assert.equal(describeEmotion(P({ sadness: 0.8, neutral: 0.1 }), {}).phrase, 'sad');
});

test('stabilize waits 1.2s before switching, flicker resets the timer', () => {
  const s = {};
  stabilize(s, { key: 'neutral' }, 0);
  assert.equal(stabilize(s, { key: 'happy' }, 100).key, 'neutral');
  assert.equal(stabilize(s, { key: 'happy' }, 800).key, 'neutral');
  assert.equal(stabilize(s, { key: 'sad' }, 900).key, 'neutral'); // flicker to another emotion
  assert.equal(stabilize(s, { key: 'happy' }, 1000).key, 'neutral'); // timer restarted at 1000
  assert.equal(stabilize(s, { key: 'happy' }, 2300).key, 'happy');
});

test('announcer: intro, emotion change, cooldown, leaving; grammar', () => {
  const ann = createAnnouncer();
  const t = { id: 1, box: box(0.05), state: { emotion: { key: 'neutral', phrase: 'calm' }, cues: { lookingAtYou: true } } };
  assert.equal(ann.tick([t], [{ type: 'appeared', track: t }], 0), null, 'waits for identity');
  let s = ann.tick([t], [], 1600); // no identity after 1.5s -> intro anyway
  assert.equal(s, 'Someone is on your left, nearby. They look calm and are looking at you.');
  t.state.emotion = { key: 'happy', phrase: 'happy' };
  assert.equal(ann.tick([t], [], 2600), null, 'global cooldown');
  assert.equal(ann.tick([t], [], 5700), 'The person on your left now looks happy.');
  assert.equal(ann.tick([t], [], 9000), null, 'nothing changed');
  t.state.cues = { waving: true, lookingAtYou: true };
  // Waving is urgent: skips the per-person cooldown (global 2.5s cooldown already passed).
  assert.equal(ann.tick([t], [], 9100), 'The person on your left is waving at you.');
  assert.equal(ann.tick([t], [], 10000), null, 'already announced');
  assert.equal(ann.tick([], [{ type: 'left', track: t }], 20000), 'The person on your left has gone.');
});

test('summary and names for several people', () => {
  const mk = (x, phrase, cues = {}) => ({ box: box(x), state: { emotion: { key: phrase, phrase }, cues } });
  const a = mk(0.05, 'happy'), b = mk(0.42, 'calm', { armsCrossed: true }), c = mk(0.8, 'a little down');
  assert.equal(personName(b, [a, b, c]), 'the person in the middle');
  assert.equal(
    summarize([c, a, b]),
    '3 people. The person on your far left looks happy. The person in the middle looks calm and has their arms crossed. The person on your far right looks a little down.'
  );
  assert.equal(summarize([]), "I don't see anyone right now.");
});

test('disgust needs strong evidence; falls back to next emotion or neutral', () => {
  assert.equal(describeEmotion(P({ disgust: 0.6, neutral: 0.2, sadness: 0.1 }), {}).key, 'neutral');
  assert.equal(describeEmotion(P({ disgust: 0.6, sadness: 0.3, neutral: 0.02 }), {}).key, 'neutral'); // sadness < its bar too
  assert.equal(describeEmotion(P({ disgust: 0.85, neutral: 0.05 }), {}).key, 'displeased');
});

test('facial signals make surprise, fear and anger reachable', () => {
  const surprisedFace = { browInnerUp: 0.6, browOuterUpLeft: 0.5, browOuterUpRight: 0.5, eyeWideLeft: 0.4, eyeWideRight: 0.4, jawOpen: 0.4 };
  assert.equal(describeEmotion(P({ surprise: 0.2, neutral: 0.6 }), surprisedFace).key, 'surprised');
  const angryFace = { browDownLeft: 0.7, browDownRight: 0.7, eyeSquintLeft: 0.5, eyeSquintRight: 0.5, mouthPressLeft: 0.4, mouthPressRight: 0.4 };
  assert.equal(describeEmotion(P({ anger: 0.4, neutral: 0.4 }), angryFace).key, 'angry');
  const fearFace = { browInnerUp: 0.6, eyeWideLeft: 0.5, eyeWideRight: 0.5, mouthStretchLeft: 0.4, mouthStretchRight: 0.4 };
  assert.equal(describeEmotion(P({ fear: 0.35, surprise: 0.1, neutral: 0.4 }), fearFace).key, 'worried');
  // A resting face stays neutral.
  assert.equal(describeEmotion(P({}), { browInnerUp: 0.1, jawOpen: 0.05 }).key, 'neutral');
});

test('tracker confirms a flickering (distant) face that is missed every other frame', () => {
  const tr = createTracker();
  let appeared = false;
  for (let t = 0; t <= 800; t += 66) {
    const seen = Math.round(t / 66) % 2 === 0;
    const r = tr.update(seen ? [{ box: box(0.3, 0.05) }] : [], t);
    if (r.events.some((e) => e.type === 'appeared')) appeared = true;
  }
  assert.ok(appeared);
});

test('tracker handles two people at once', () => {
  const tr = createTracker();
  let r;
  for (let t = 0; t <= 600; t += 66) r = tr.update([{ box: box(0.15, 0.06) }, { box: box(0.7, 0.06) }], t);
  assert.equal(r.visible.length, 2);
  assert.notEqual(r.visible[0].id, r.visible[1].id);
});

test('announcer with letters', () => {
  const ann = createAnnouncer();
  const a = { id: 1, box: box(0.05), state: { person: { letter: 'A' }, emotion: { key: 'happy', phrase: 'happy' }, cues: {} } };
  assert.equal(ann.tick([a], [{ type: 'appeared', track: a }], 0), "Someone new is on your left. I'll call them Person A. They look happy.");
  const b = { id: 2, box: box(0.75), state: { person: { letter: 'B' }, emotion: { key: 'neutral', phrase: 'calm' }, cues: {} } };
  assert.equal(ann.tick([a, b], [{ type: 'appeared', track: b }], 3000), "Someone new is on your right. I'll call them Person B. They look calm.");
  a.state.emotion = { key: 'sad', phrase: 'a little down' };
  assert.equal(ann.tick([a, b], [], 6000), 'Person A, on your left, now looks a little down.');
  assert.equal(summarize([b, a]), '2 people. Person A, on your left, looks a little down. Person B, on your right, looks calm.');
  assert.equal(ann.tick([b], [{ type: 'left', track: a }], 9000), 'Person A has gone.');
});

// --- voice questions + actionable cues ---------------------------------------
import { answerOffline } from '../src/core/offline-answer.js';
import { matchHands, updateCues, isTalking } from '../src/core/cues.js';

const person = (x, letter, extra = {}) => ({ box: box(x), state: { person: { letter }, emotion: { key: 'happy', phrase: 'happy' }, cues: {}, ...extra } });

test('offline answers to spoken questions', () => {
  const a = person(0.05, 'A', { cues: { lookingAtYou: true } });
  const b = person(0.75, 'B', { emotion: { key: 'sad', phrase: 'a little down' }, cues: { lookingAway: true, talkingToOther: true } });
  const all = [a, b];
  assert.equal(answerOffline('Is she looking at me?', [a]), 'Person A, on your left, seems to be looking at you.');
  assert.equal(answerOffline('is the person on the right looking at me', all), 'Person B, on your right, is looking away.');
  assert.equal(answerOffline('Is person B talking to me?', all), 'Person B, on your right, seems to be talking to someone else.');
  assert.equal(answerOffline('how does person b feel', all), 'Person B, on your right, looks a little down.');
  assert.match(answerOffline('who is here?', all), /^2 people\./);
  a.state.cues = { thumbsUp: true, standingUp: true };
  assert.equal(answerOffline('Is person A giving a thumbs up?', all), 'Person A, on your left, is giving a thumbs-up.');
  assert.equal(answerOffline('Did person A stand up?', all), 'Person A, on your left, is standing up.');
  assert.equal(answerOffline('anything', []), "I don't see anyone right now.");
  assert.equal(answerOffline('is person C happy', all), "I can't see anyone there right now.");
});

test('talking detection: repeated jaw movement yes, still or single yawn no', () => {
  const series = (vals) => vals.map((v, i) => ({ t: i * 66, v }));
  assert.ok(isTalking(series([0.05, 0.3, 0.08, 0.35, 0.1, 0.28, 0.06, 0.32, 0.1])));
  assert.ok(!isTalking(series([0.05, 0.05, 0.06, 0.05, 0.05, 0.06, 0.05, 0.05, 0.05])));
  assert.ok(!isTalking(series([0.05, 0.2, 0.4, 0.6, 0.6, 0.6, 0.4, 0.2, 0.05]))); // one yawn
});

test('hand held out toward the camera is detected (actionable only)', () => {
  const P = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 0.1 }));
  const set = (i, x, y, z, v = 0.99) => (P[i] = { x, y, z, visibility: v });
  set(0, 0.5, 0.2, -0.3); set(11, 0.6, 0.35, 0); set(12, 0.4, 0.35, 0);
  set(23, 0.57, 0.65, 0, 0.9); set(24, 0.43, 0.65, 0, 0.9);
  set(15, 0.55, 0.5, -0.25); // left wrist: chest height, much closer than shoulders
  const face = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.2 }));
  face[234] = { x: 0.45, y: 0.2 }; face[454] = { x: 0.55, y: 0.2 }; face[1] = { x: 0.5, y: 0.2 };
  const fbox = { x: 0.45, y: 0.12, w: 0.1, h: 0.14 };
  const s1 = {}, s2 = {};
  let on, off;
  for (let t = 0; t <= 700; t += 66) {
    on = updateCues(s1, { box: fbox, faceLandmarks: face, pose: P }, t, { actionable: true });
    off = updateCues(s2, { box: fbox, faceLandmarks: face, pose: P }, t, { actionable: false });
  }
  assert.equal(on.handOut, true);
  assert.equal(off.handOut, undefined);
});

test('sitting and standing transitions are detected after the posture settles', () => {
  const pose = (sitting) => {
    const p = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 0.1 }));
    const set = (i, x, y, v = 0.99) => (p[i] = { x, y, z: 0, visibility: v });
    set(0, 0.5, 0.2); set(11, 0.6, 0.35); set(12, 0.4, 0.35);
    if (sitting) {
      set(23, 0.45, 0.5); set(25, 0.5, 0.62); set(27, 0.7, 0.62);
      set(24, 0.55, 0.5); set(26, 0.6, 0.62); set(28, 0.8, 0.62);
    } else {
      set(23, 0.45, 0.45); set(25, 0.45, 0.62); set(27, 0.45, 0.82);
      set(24, 0.55, 0.45); set(26, 0.55, 0.62); set(28, 0.55, 0.82);
    }
    return p;
  };
  const face = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.2 }));
  face[234] = { x: 0.45, y: 0.2 }; face[454] = { x: 0.55, y: 0.2 };
  const box = { x: 0.45, y: 0.12, w: 0.1, h: 0.14 };
  const state = {};
  const update = (p, t) => updateCues(state, { box, faceLandmarks: face, pose: p }, t);

  let cues;
  for (let t = 0; t <= 700; t += 100) cues = update(pose(true), t);
  assert.notEqual(cues.sittingDown, true, 'initial posture establishes a baseline');

  for (let t = 800; t <= 2000; t += 100) cues = update(pose(false), t);
  assert.equal(cues.standingUp, true);

  for (let t = 2100; t <= 3300; t += 100) cues = update(pose(true), t);
  assert.equal(cues.sittingDown, true);
});

test('thumbs up and down require a curled fist and match the person by wrist', () => {
  const pose = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 0.1 }));
  pose[0] = { x: 0.5, y: 0.2, z: 0, visibility: 0.99 };
  pose[11] = { x: 0.6, y: 0.35, z: 0, visibility: 0.99 };
  pose[12] = { x: 0.4, y: 0.35, z: 0, visibility: 0.99 };
  pose[15] = { x: 0.5, y: 0.65, z: 0, visibility: 0.99 };
  pose[16] = { x: 0.62, y: 0.65, z: 0, visibility: 0.99 };
  const hand = (direction) => {
    const h = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.6, z: 0 }));
    h[0] = { x: 0.5, y: 0.65, z: 0 };
    h[2] = { x: 0.57, y: 0.57, z: 0 };
    h[4] = { x: 0.57, y: direction === 'up' ? 0.38 : 0.78, z: 0 };
    h[9] = { x: 0.5, y: 0.48, z: 0 };
    h[6] = { x: 0.56, y: 0.58, z: 0 }; h[8] = { x: 0.51, y: 0.62, z: 0 };
    h[10] = { x: 0.5, y: 0.55, z: 0 }; h[12] = { x: 0.49, y: 0.62, z: 0 };
    h[14] = { x: 0.44, y: 0.58, z: 0 }; h[16] = { x: 0.49, y: 0.63, z: 0 };
    h[18] = { x: 0.4, y: 0.6, z: 0 }; h[20] = { x: 0.47, y: 0.64, z: 0 };
    return h;
  };
  const face = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.2 }));
  face[234] = { x: 0.45, y: 0.2 }; face[454] = { x: 0.55, y: 0.2 };
  const box = { x: 0.45, y: 0.12, w: 0.1, h: 0.14 };

  const up = hand('up');
  assert.deepEqual(matchHands(pose, [up], [pose]), [up]);
  const state = {};
  let cues;
  for (let t = 0; t <= 700; t += 100) {
    cues = updateCues(state, { box, faceLandmarks: face, pose, hands: [up] }, t);
  }
  assert.equal(cues.thumbsUp, true);
  assert.notEqual(cues.thumbsDown, true);

  const downState = {};
  const down = hand('down');
  for (let t = 0; t <= 700; t += 100) {
    cues = updateCues(downState, { box, faceLandmarks: face, pose, hands: [down] }, t);
  }
  assert.equal(cues.thumbsDown, true);
  assert.notEqual(cues.thumbsUp, true);
});

test('announcer: actionable cues are urgent and phrased; off = ignored', () => {
  const mk = () => ({ id: 1, box: box(0.05), state: { person: { letter: 'A' }, emotion: { key: 'happy', phrase: 'happy' }, cues: {} } });
  const on = createAnnouncer({ actionable: true }), off = createAnnouncer({ actionable: false });
  const t1 = mk(), t2 = mk();
  on.tick([t1], [{ type: 'appeared', track: t1 }], 0);
  off.tick([t2], [{ type: 'appeared', track: t2 }], 0);
  t1.state.cues = { talkingToYou: true };
  t2.state.cues = { talkingToYou: true };
  assert.equal(on.tick([t1], [], 2600), 'Person A, on your left, seems to be talking to you.');
  assert.equal(off.tick([t2], [], 2600), null);
  t1.state.cues = { handOut: true };
  assert.equal(on.tick([t1], [], 5200), 'Person A, on your left, is holding out a hand, maybe for a handshake.');
});

test('announcer phrases new posture and thumb cues', () => {
  const ann = createAnnouncer();
  const t = { id: 1, box: box(0.05), state: { person: { letter: 'A' }, emotion: { key: 'neutral', phrase: 'calm' }, cues: {} } };
  ann.tick([t], [{ type: 'appeared', track: t }], 0);
  t.state.cues = { thumbsUp: true, standingUp: true };
  assert.equal(ann.tick([t], [], 5000), 'Person A, on your left, is giving a thumbs-up and is standing up.');
});

// --- phrasing ---------------------------------------------------------
import { pick } from '../src/core/phrasing.js';

test('varied wording never repeats twice in a row', () => {
  let prev = null;
  for (let i = 0; i < 50; i++) {
    const w = pick('t', ['a', 'b', 'c'], true);
    assert.notEqual(w, prev);
    prev = w;
  }
  assert.equal(pick('t', ['a', 'b', 'c'], false), 'a');
});

test('varied announcements stay grammatical', () => {
  const seen = new Set();
  for (let i = 0; i < 40; i++) {
    const ann = createAnnouncer({ actionable: true, varied: true });
    const t = { id: 1, box: box(0.05), state: { person: { letter: 'A' }, emotion: { key: 'neutral', phrase: 'calm' }, cues: {} } };
    seen.add(ann.tick([t], [{ type: 'appeared', track: t }], 0));
    t.state.emotion = { key: 'happy', phrase: 'happy' };
    seen.add(ann.tick([t], [], 5000));
    t.state.cues = { waving: true, lookingAtYou: true };
    seen.add(ann.tick([t], [], 8000));
  }
  const all = [...seen];
  for (const s of all) assert.match(s, /^[A-Z].*\.$/, s); // capitalised, ends with a full stop
  assert.ok(all.some((s) => s.startsWith("There's someone new")));
  assert.ok(all.some((s) => s.includes('is smiling now')));
  assert.ok(all.some((s) => s.startsWith('Heads up, Person A')));
  assert.ok(all.length >= 6, `only ${all.length} distinct sentences`);
  // no-letter subject after "Heads up" is lower-cased
  const ann = createAnnouncer({ actionable: true, varied: true });
  const u = { id: 2, box: box(0.05), state: { emotion: { key: 'neutral', phrase: 'calm' }, cues: {} } };
  ann.tick([u], [{ type: 'appeared', track: u }], 0);
  ann.tick([u], [], 1600);
  u.state.cues = { waving: true };
  for (let k = 0; k < 20; k++) {
    const s = ann.tick([u], [], 5000 + k * 3000);
    if (s) assert.doesNotMatch(s, /Heads up, The/);
    u.state.cues = k % 2 ? { waving: true } : {};
  }
});
