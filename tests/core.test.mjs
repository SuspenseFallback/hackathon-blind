// Run: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTracker } from '../src/core/tracker.js';
import { createAnnouncer, summarize, personName, describePerson } from '../src/core/announcer.js';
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

test('announcer: one update every 10 s with intro, emotion change, short thumb cue, leaving', () => {
  const ann = createAnnouncer({ intervalMs: 10000 });
  const t = { id: 1, box: box(0.05), state: { emotion: { key: 'neutral', phrase: 'calm' }, cues: {} } };
  assert.equal(ann.tick([t], [{ type: 'appeared', track: t }], 0), null, 'waits to know who they are');
  // No identity after 1.5 s: the very first introduction is said straight away anyway.
  assert.equal(ann.tick([t], [], 1600), 'Someone is on your left, nearby. They look calm.');
  t.state.emotion = { key: 'happy', phrase: 'happy' };
  assert.equal(ann.tick([t], [], 2600), null, 'waits for the next 10 s update');
  assert.equal(ann.tick([t], [], 11599), null);
  assert.equal(ann.tick([t], [], 11600), 'The person on your left now looks happy.');
  assert.equal(ann.tick([t], [], 21600), null, 'nothing changed');
  t.state.cues = { thumbsUp: true };
  assert.equal(ann.tick([t], [], 22000), null);
  t.state.cues = {};
  assert.equal(ann.tick([t], [], 23000), null);
  assert.equal(ann.tick([t], [], 31600), 'The person on your left gave a thumbs-up.', 'a short gesture still makes the next update');
  assert.equal(ann.tick([], [{ type: 'left', track: t }], 32000), null, 'leaving is not announced straight away');
  assert.equal(ann.tick([], [], 41000), null);
  assert.equal(ann.tick([], [], 41600), 'The person on your left has gone.');
  assert.equal(ann.tick([], [], 51600), null);
});

test('announcer waits briefly for a new face\'s expression, and for speech to finish', () => {
  const ann = createAnnouncer();
  const u = { id: 1, box: box(0.05), state: { cues: {} } };
  assert.equal(ann.tick([u], [{ type: 'appeared', track: u }], 0), null, 'waits for an expression');
  assert.equal(ann.tick([u], [], 1000), null);
  assert.equal(ann.tick([u], [], 1600, { speaking: true }), null, 'never talks over speech');
  assert.equal(ann.tick([u], [], 1700), 'Someone is on your left, nearby. They are there.');
});

test('summary and names for several people', () => {
  const mk = (x, phrase, cues = {}) => ({ box: box(x), state: { emotion: { key: phrase, phrase }, cues } });
  const a = mk(0.05, 'happy'), b = mk(0.42, 'calm', { thumbsDown: true }), c = mk(0.8, 'a little down');
  assert.equal(personName(b, [a, b, c]), 'the person in the middle');
  assert.equal(
    summarize([c, a, b]),
    '3 people. The person on your far left looks happy. The person in the middle looks calm and is giving a thumbs-down. The person on your far right looks a little down.'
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

test('announcer with letters batches news into one update', () => {
  const ann = createAnnouncer({ intervalMs: 10000 });
  const a = { id: 1, box: box(0.05), state: { person: { letter: 'A' }, emotion: { key: 'happy', phrase: 'happy' }, cues: {} } };
  assert.equal(ann.tick([a], [{ type: 'appeared', track: a }], 0), "Someone new is on your left. I'll call them Person A. They look happy.");
  assert.equal(ann.lastKind, 'intro');
  assert.equal(ann.lastTrack, a);
  const b = { id: 2, box: box(0.75), state: { person: { letter: 'B' }, emotion: { key: 'neutral', phrase: 'calm' }, cues: {} } };
  assert.equal(ann.tick([a, b], [{ type: 'appeared', track: b }], 3000), null);
  a.state.emotion = { key: 'sad', phrase: 'a little down' };
  assert.equal(ann.tick([a, b], [], 6000), null);
  assert.equal(
    ann.tick([a, b], [], 10000),
    "Someone new is on your right. I'll call them Person B. They look calm. Person A, on your left, now looks a little down."
  );
  assert.equal(ann.lastKind, 'update');
  assert.equal(summarize([b, a]), '2 people. Person A, on your left, looks a little down. Person B, on your right, looks calm.');
  assert.equal(ann.tick([b], [{ type: 'left', track: a }], 12000), null);
  assert.equal(ann.tick([b], [], 20000), 'Person A has gone.');
  assert.equal(ann.lastKind, 'leave');
});

test('announcer: several people arriving and leaving together', () => {
  const ann = createAnnouncer({ intervalMs: 10000 });
  const a = { id: 1, box: box(0.05), state: { person: { letter: 'A' }, emotion: { key: 'happy', phrase: 'happy' }, cues: {} } };
  const b = { id: 2, box: box(0.75), state: { person: { letter: 'B' }, emotion: { key: 'neutral', phrase: 'calm' }, cues: {} } };
  assert.equal(
    ann.tick([b, a], [{ type: 'appeared', track: a }, { type: 'appeared', track: b }], 0),
    'Two new people. Person A, on your left, looks happy. Person B, on your right, looks calm.'
  );
  assert.equal(ann.tick([], [{ type: 'left', track: a }], 4000), null);
  assert.equal(ann.tick([], [{ type: 'left', track: b }], 6000), null);
  assert.equal(ann.tick([], [], 10000), 'Person A and Person B have gone.');
});

test('a tap counts as a full update and restarts the 10 s timer', () => {
  const ann = createAnnouncer();
  const a = { id: 1, box: box(0.05), state: { person: { letter: 'A' }, emotion: { key: 'happy', phrase: 'happy' }, cues: {} } };
  ann.tick([a], [{ type: 'appeared', track: a }], 0);
  const b = { id: 2, box: box(0.75), state: { person: { letter: 'B' }, emotion: { key: 'neutral', phrase: 'calm' }, cues: {} } };
  a.state.emotion = { key: 'sad', phrase: 'a little down' };
  ann.tick([a, b], [{ type: 'appeared', track: b }], 3000);
  ann.markDescribed([a, b], 4000); // the user tapped and heard about both
  assert.equal(ann.tick([a, b], [], 10000), null, 'timer restarted by the tap');
  assert.equal(ann.tick([a, b], [], 14000), null, 'nothing new since the tap');
  a.state.cues = { thumbsUp: true };
  assert.equal(ann.tick([a, b], [], 15000), null);
  assert.equal(ann.tick([a, b], [], 24000), 'Person A, on your left, is giving a thumbs-up.');
});

// --- voice questions + supported gesture cues --------------------------------
import { answerOffline } from '../src/core/offline-answer.js';
import { matchHands, updateCues } from '../src/core/cues.js';

const person = (x, letter, extra = {}) => ({ box: box(x), state: { person: { letter }, emotion: { key: 'happy', phrase: 'happy' }, cues: {}, ...extra } });

test('offline answers to spoken questions', () => {
  const a = person(0.05, 'A');
  const b = person(0.75, 'B', { emotion: { key: 'sad', phrase: 'a little down' } });
  const all = [a, b];
  assert.doesNotMatch(answerOffline('Is she looking at me?', [a]), /looking at you|looking away/);
  assert.doesNotMatch(answerOffline('Is person B talking to me?', all), /talking to you|talking to someone else/);
  assert.equal(answerOffline('how does person b feel', all), 'Person B, on your right, looks a little down.');
  assert.match(answerOffline('who is here?', all), /^2 people\./);
  a.state.cues = { thumbsUp: true };
  assert.equal(answerOffline('Is person A giving a thumbs up?', all), 'Person A, on your left, is giving a thumbs-up.');
  assert.equal(answerOffline('anything', []), "I don't see anyone right now.");
  assert.equal(answerOffline('is person C happy', all), "I can't see anyone there right now.");
});

test('built-in thumb gesture categories are matched to the person and confidence-gated', () => {
  const pose = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 0.1 }));
  pose[0] = { x: 0.5, y: 0.2, z: 0, visibility: 0.99 };
  pose[11] = { x: 0.6, y: 0.35, z: 0, visibility: 0.99 };
  pose[12] = { x: 0.4, y: 0.35, z: 0, visibility: 0.99 };
  pose[15] = { x: 0.5, y: 0.65, z: 0, visibility: 0.99 };
  pose[16] = { x: 0.62, y: 0.65, z: 0, visibility: 0.99 };
  const hand = (categoryName, score = 0.9) => ({
    landmarks: Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.65, z: 0 })),
    gestures: [{ categoryName, score }],
  });
  const face = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.2 }));
  face[234] = { x: 0.45, y: 0.2 }; face[454] = { x: 0.55, y: 0.2 };
  const box = { x: 0.45, y: 0.12, w: 0.1, h: 0.14 };

  const up = hand('Thumb_Up');
  assert.deepEqual(matchHands(pose, [up], [pose]), [up]);
  const state = {};
  let cues;
  for (let t = 0; t <= 700; t += 100) {
    cues = updateCues(state, { box, faceLandmarks: face, pose, hands: [up] }, t);
  }
  assert.equal(cues.thumbsUp, true);
  assert.notEqual(cues.thumbsDown, true);

  const downState = {};
  const down = hand('Thumb_Down');
  for (let t = 0; t <= 700; t += 100) {
    cues = updateCues(downState, { box, faceLandmarks: face, pose, hands: [down] }, t);
  }
  assert.equal(cues.thumbsDown, true);
  assert.notEqual(cues.thumbsUp, true);

  const uncertain = hand('Thumb_Up', 0.59);
  const uncertainState = {};
  for (let t = 0; t <= 700; t += 100) {
    cues = updateCues(uncertainState, { box, faceLandmarks: face, pose, hands: [uncertain] }, t);
  }
  assert.notEqual(cues.thumbsUp, true);
});

test('announcer ignores removed body cues and reports thumbs gestures', () => {
  const ann = createAnnouncer();
  const t = { id: 1, box: box(0.05), state: { person: { letter: 'A' }, emotion: { key: 'happy', phrase: 'happy' }, cues: {} } };
  ann.tick([t], [{ type: 'appeared', track: t }], 0);
  t.state.cues = { handOut: true, waving: true, armsCrossed: true, sittingDown: true };
  assert.equal(ann.tick([t], [], 10000), null);
  t.state.cues = { thumbsUp: true };
  assert.equal(ann.tick([t], [], 12000), null);
  assert.equal(ann.tick([t], [], 20000), 'Person A, on your left, is giving a thumbs-up.');
});

test('announcer phrases thumb cues', () => {
  const ann = createAnnouncer();
  const t = { id: 1, box: box(0.05), state: { person: { letter: 'A' }, emotion: { key: 'neutral', phrase: 'calm' }, cues: {} } };
  ann.tick([t], [{ type: 'appeared', track: t }], 0);
  t.state.cues = { thumbsDown: true };
  assert.equal(ann.tick([t], [], 10000), 'Person A, on your left, is giving a thumbs-down.');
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
    const ann = createAnnouncer({ varied: true });
    const t = { id: 1, box: box(0.05), state: { person: { letter: 'A' }, emotion: { key: 'neutral', phrase: 'calm' }, cues: {} } };
    seen.add(ann.tick([t], [{ type: 'appeared', track: t }], 0));
    t.state.emotion = { key: 'happy', phrase: 'happy' };
    seen.add(ann.tick([t], [], 10000));
    t.state.cues = { thumbsUp: true };
    seen.add(ann.tick([t], [], 20000));
  }
  const all = [...seen];
  for (const s of all) assert.match(s, /^[A-Z].*\.$/, s); // capitalised, ends with a full stop
  assert.ok(all.some((s) => s.startsWith("There's someone new")));
  assert.ok(all.some((s) => s.includes('is smiling now')));
  assert.ok(all.some((s) => s.includes('is giving a thumbs-up')));
  assert.ok(all.length >= 6, `only ${all.length} distinct sentences`);
  const ann = createAnnouncer({ varied: true });
  const u = { id: 2, box: box(0.05), state: { emotion: { key: 'neutral', phrase: 'calm' }, cues: {} } };
  ann.tick([u], [{ type: 'appeared', track: u }], 0);
  ann.tick([u], [], 1600);
  u.state.cues = { thumbsDown: true };
  for (let k = 0; k < 20; k++) {
    const s = ann.tick([u], [], 6000 + k * 4000);
    if (s) assert.match(s, /thumbs-down/);
    u.state.cues = k % 2 ? { thumbsDown: true } : {};
  }
});

// --- per-person memory, face recognition and reliable leaves ---------------------
test('a track handover keeps what was said about the person (letter-based memory)', () => {
  const ann = createAnnouncer();
  const a1 = { id: 1, box: box(0.1), state: { person: { letter: 'A' }, emotion: { key: 'neutral', phrase: 'calm' }, cues: {} } };
  assert.match(ann.tick([a1], [{ type: 'appeared', track: a1 }], 0), /Person A/);
  // Same person, new track (tracker lost them briefly), same expression: nothing to say.
  const a2 = { id: 2, box: box(0.12), state: { person: { letter: 'A', returning: true, resumed: true }, emotion: { key: 'neutral', phrase: 'calm' }, cues: {} } };
  assert.equal(ann.tick([a2], [{ type: 'appeared', track: a2 }, { type: 'left', track: a1 }], 3000), null);
  assert.equal(ann.tick([a2], [], 10000), null, 'no "has gone" and no re-introduction');
  a2.state.emotion = { key: 'happy', phrase: 'happy' };
  assert.equal(ann.tick([a2], [], 20000), 'Person A, on your left, now looks happy.');
});

test('a resumed person mid-gap is never announced as gone or new', () => {
  const ann = createAnnouncer();
  const a1 = { id: 1, box: box(0.1), state: { person: { letter: 'A' }, emotion: { key: 'neutral', phrase: 'calm' }, cues: {} } };
  ann.tick([a1], [{ type: 'appeared', track: a1 }], 0);
  // Track lost; the new track doesn't know who it is yet (face recognition still deciding).
  const a2 = { id: 2, box: box(0.12), state: { emotion: { key: 'neutral', phrase: 'calm' }, cues: {} } };
  assert.equal(ann.tick([a2], [{ type: 'left', track: a1 }, { type: 'appeared', track: a2 }], 4000), null);
  a2.state.person = { letter: 'A', returning: true, resumed: true };
  assert.equal(ann.tick([a2], [], 5000), null);
  assert.equal(ann.tick([a2], [], 10000), null);
});

test('leaves wait out speech, come first in the update, and combine', () => {
  const ann = createAnnouncer();
  const a = { id: 1, box: box(0.1), state: { person: { letter: 'A' }, emotion: { key: 'neutral', phrase: 'calm' }, cues: {} } };
  const b = { id: 2, box: box(0.7), state: { person: { letter: 'B' }, emotion: { key: 'neutral', phrase: 'calm' }, cues: {} } };
  const c = { id: 3, box: box(0.4), state: { person: { letter: 'C' }, emotion: { key: 'happy', phrase: 'happy' }, cues: {} } };
  ann.tick([a, b, c], [a, b, c].map((track) => ({ type: 'appeared', track })), 0);
  c.state.emotion = { key: 'sad', phrase: 'a little down' }; // C also has news...
  // A and B leave while the app is still talking.
  assert.equal(ann.tick([c], [{ type: 'left', track: a }, { type: 'left', track: b }], 6000, { speaking: true }), null);
  assert.equal(ann.tick([c], [], 10000, { speaking: true }), null);
  // ...said once speech ends, in one update, leaves first.
  assert.equal(ann.tick([c], [], 12000), 'Person A and Person B have gone. Person C, in front of you, now looks a little down.');
});

test('someone who left and came back is introduced again', () => {
  const ann = createAnnouncer({ intervalMs: 10000 });
  const a = { id: 1, box: box(0.1), state: { person: { letter: 'A' }, emotion: { key: 'neutral', phrase: 'calm' }, cues: {} } };
  ann.tick([a], [{ type: 'appeared', track: a }], 0);
  assert.equal(ann.tick([], [{ type: 'left', track: a }], 5000), null);
  assert.equal(ann.tick([], [], 10000), 'Person A has gone.');
  const back = { id: 2, box: box(0.6), state: { person: { letter: 'A', returning: true }, emotion: { key: 'happy', phrase: 'happy' }, cues: {} } };
  assert.equal(ann.tick([back], [{ type: 'appeared', track: back }], 14000), null);
  assert.equal(ann.tick([back], [], 20000), 'Person A is back, on your right. They look happy.');
});

test('concise wording: short automatic announcements', () => {
  const ann = createAnnouncer({ intervalMs: 10000, concise: true });
  const a = { id: 1, box: box(0.05), state: { person: { letter: 'A' }, emotion: { key: 'neutral', phrase: 'calm' }, cues: {} } };
  assert.equal(ann.tick([a], [{ type: 'appeared', track: a }], 0), 'New person on your left: Person A. They look calm.');
  a.state.emotion = { key: 'happy', phrase: 'happy' };
  assert.equal(ann.tick([a], [], 10000), 'Person A now looks happy.');
  ann.tick([], [{ type: 'left', track: a }], 15000);
  assert.equal(ann.tick([], [], 20000), 'Person A left.');
  const back = { id: 2, box: box(0.7), state: { person: { letter: 'A', returning: true }, emotion: { key: 'happy', phrase: 'happy' }, cues: {} } };
  ann.tick([back], [{ type: 'appeared', track: back }], 25000);
  assert.equal(ann.tick([back], [], 30000), 'Person A is back, on your right. They look happy.');
});

// --- people whose face can't be read (side profile, facing away) ------------------
import { headFromPose } from '../src/core/body-head.js';

const pt = (x, y, visibility = 0.9) => ({ x, y, visibility });
function body({ nose = 0.9, lEar = 0.9, rEar = 0.9, shoulders = 0.9 } = {}) {
  const p = [];
  p[0] = pt(0.5, 0.3, nose); // nose
  p[7] = pt(0.47, 0.29, lEar); // left ear
  p[8] = pt(0.53, 0.29, rEar); // right ear
  p[11] = pt(0.42, 0.42, shoulders); // left shoulder
  p[12] = pt(0.58, 0.42, shoulders); // right shoulder
  return p;
}

test('a head is found from the body when the face is turned to the side or away', () => {
  const side = headFromPose(body({ rEar: 0.1 }));
  assert.equal(side.view, 'side');
  assert.equal(side.landmarks, null);
  const c = { x: side.box.x + side.box.w / 2, y: side.box.y + side.box.h / 2 };
  assert.ok(Math.abs(c.x - 0.485) < 0.05 && Math.abs(c.y - 0.3) < 0.05, `head box centred on the head: ${JSON.stringify(c)}`);
  assert.ok(side.box.w > 0.05 && side.box.w < 0.2, `head-sized box: ${side.box.w}`);
  assert.equal(headFromPose(body({ nose: 0.1 })).view, 'away');
  assert.equal(headFromPose(body()).view, 'unclear');
  assert.equal(headFromPose(body({ nose: 0.1, lEar: 0.1, rEar: 0.1 })), null, 'no head visible');
  assert.equal(headFromPose(body({ shoulders: 0.1 })), null, 'no shoulders: likely not a person');
});

test('someone turned to the side is introduced and described without a guessed expression', () => {
  const ann = createAnnouncer();
  const t = { id: 1, box: box(0.05), state: { person: { letter: 'A' }, view: 'side', emotion: { key: 'happy', phrase: 'happy' }, cues: {} } };
  assert.equal(ann.tick([t], [{ type: 'appeared', track: t }], 0), "Someone new is on your left. I'll call them Person A. They are turned to the side.");
  assert.equal(summarize([t]), 'Person A is on your left, nearby. They are turned to the side.');
  t.state.cues = { thumbsUp: true };
  assert.equal(describePerson(t), 'is turned to the side and is giving a thumbs-up');
  assert.equal(answerOffline('Is person A happy?', [t]), "Person A, on your left, is turned to the side, so I can't see their expression.");
  const away = { box: box(0.7), state: { person: { letter: 'B' }, view: 'away', cues: {} } };
  assert.equal(describePerson(away), 'is facing away');
});

test('a body facing the camera with no readable face needs both shoulders to count', () => {
  const oneShoulder = body();
  oneShoulder[12] = pt(0.58, 0.42, 0.2);
  assert.equal(headFromPose(oneShoulder), null);
  const sideOneShoulder = body({ rEar: 0.1 });
  sideOneShoulder[12] = pt(0.58, 0.42, 0.2);
  assert.equal(headFromPose(sideOneShoulder).view, 'side', 'side-on people often hide one shoulder');
});

// --- default 3 s batching and quick exits -------------------------------------
import { ANNOUNCE_INTERVAL_MS, LEAVE_ANNOUNCE_DELAY_MS } from '../src/constants.js';

const personA = (x = 0.1) => ({ id: Math.random(), box: box(x), state: { person: { letter: 'A' }, emotion: { key: 'neutral', phrase: 'calm' }, cues: {} } });

test('default timing: updates come every ANNOUNCE_INTERVAL_MS', () => {
  const ann = createAnnouncer({ concise: true });
  const a = personA();
  ann.tick([a], [{ type: 'appeared', track: a }], 0); // first intro: straight away
  a.state.emotion = { key: 'happy', phrase: 'happy' };
  assert.equal(ann.tick([a], [], ANNOUNCE_INTERVAL_MS - 1), null);
  assert.equal(ann.tick([a], [], ANNOUNCE_INTERVAL_MS), 'Person A now looks happy.');
});

test('a quick exit and return is not announced at all (no "left", no "is back")', () => {
  const ann = createAnnouncer({ concise: true });
  const a = personA();
  ann.tick([a], [{ type: 'appeared', track: a }], 0);
  // Gone, and the next update is due, but they haven't been gone long enough yet...
  assert.equal(ann.tick([], [{ type: 'left', track: a }], 5000), null);
  assert.equal(ann.tick([], [], 5000 + LEAVE_ANNOUNCE_DELAY_MS - 1), null);
  // ...and they're back (face recognition: same letter, "returning").
  const back = { ...personA(0.6), state: { ...personA().state, person: { letter: 'A', returning: true } } };
  for (let t = 5000 + LEAVE_ANNOUNCE_DELAY_MS; t <= 20000; t += 500) {
    assert.equal(ann.tick([back], t === 5000 + LEAVE_ANNOUNCE_DELAY_MS ? [{ type: 'appeared', track: back }] : [], t), null, `nothing said at ${t}`);
  }
});

test('back after "left" was due but before it was said: still silent', () => {
  const ann = createAnnouncer({ concise: true });
  const a = personA();
  ann.tick([a], [{ type: 'appeared', track: a }], 0);
  ann.tick([], [{ type: 'left', track: a }], 1000); // next update not due until 3000
  const back = { ...personA(), state: { ...personA().state, person: { letter: 'A', returning: true } } };
  assert.equal(ann.tick([back], [{ type: 'appeared', track: back }], 2800), null); // back before the update
  assert.equal(ann.tick([back], [], 3000), null);
  assert.equal(ann.tick([back], [], 9000), null);
});

test('a real exit is announced soon after LEAVE_ANNOUNCE_DELAY_MS, then a return is', () => {
  const ann = createAnnouncer({ concise: true });
  const a = personA();
  ann.tick([a], [{ type: 'appeared', track: a }], 0);
  assert.equal(ann.tick([], [{ type: 'left', track: a }], 5000), null);
  let said = null, at = null;
  for (let t = 5000; t <= 12000 && !said; t += 100) { said = ann.tick([], [], t); at = t; }
  assert.equal(said, 'Person A left.');
  assert.ok(at >= 5000 + LEAVE_ANNOUNCE_DELAY_MS && at <= 5000 + LEAVE_ANNOUNCE_DELAY_MS + 100, `said at ${at}`);
  const back = { ...personA(0.6), state: { ...personA().state, person: { letter: 'A', returning: true } } };
  ann.tick([back], [{ type: 'appeared', track: back }], 9000);
  assert.equal(ann.tick([back], [], at + ANNOUNCE_INTERVAL_MS), 'Person A is back, on your right. They look calm.');
});
