// Face recognition logic (core/face-id.js): alignment maths and matching rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { similarityTransform, fivePoints, headTurn, eyeDistance, normalize, cosine, createFaceRegistry } from '../src/core/face-id.js';
import { createAnnouncer } from '../src/core/announcer.js';
import { FACE_ID_TEMPLATE, FACE_MESH_POINTS } from '../src/constants.js';

const apply = ({ a, b, tx, ty }, p) => ({ x: a * p.x - b * p.y + tx, y: b * p.x + a * p.y + ty });

test('alignment: a rotated, scaled, shifted face maps back onto the template', () => {
  const ang = (25 * Math.PI) / 180, scale = 3.2, shift = { x: 400, y: 170 };
  // Make a "camera" face by moving the template, then check we can undo it.
  const src = FACE_ID_TEMPLATE.map(([x, y]) => ({
    x: scale * (x * Math.cos(ang) - y * Math.sin(ang)) + shift.x,
    y: scale * (x * Math.sin(ang) + y * Math.cos(ang)) + shift.y,
  }));
  const T = similarityTransform(src);
  src.forEach((p, i) => {
    const q = apply(T, p);
    assert.ok(Math.abs(q.x - FACE_ID_TEMPLATE[i][0]) < 1e-6 && Math.abs(q.y - FACE_ID_TEMPLATE[i][1]) < 1e-6);
  });
});

test('five points come out left/right sorted; head turn and eye distance', () => {
  const lm = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5 }));
  lm[FACE_MESH_POINTS.EYE_A] = { x: 0.55, y: 0.4 }; // given right-then-left on purpose
  lm[FACE_MESH_POINTS.EYE_B] = { x: 0.45, y: 0.4 };
  lm[FACE_MESH_POINTS.NOSE_TIP] = { x: 0.5, y: 0.5 };
  lm[FACE_MESH_POINTS.MOUTH_A] = { x: 0.54, y: 0.6 };
  lm[FACE_MESH_POINTS.MOUTH_B] = { x: 0.46, y: 0.6 };
  const pts = fivePoints(lm, 1000, 1000);
  assert.ok(pts[0].x < pts[1].x && pts[3].x < pts[4].x);
  assert.equal(Math.round(eyeDistance(pts)), 100);
  assert.equal(headTurn(pts), 0); // nose exactly between the eyes
  lm[FACE_MESH_POINTS.NOSE_TIP] = { x: 0.53, y: 0.5 };
  assert.ok(Math.abs(headTurn(fivePoints(lm, 1000, 1000)) - 0.3) < 1e-9);
});

// Fake fingerprints: a "person" is a random direction; a little noise = a new view of the same face.
const rng = (seed) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1;
const person = (seed) => { const r = rng(seed * 7919); return normalize(Array.from({ length: 128 }, r)); };
const view = (emb, noise = 0.03, seed = 1) => { const r = rng(seed * 104729 + 17); return normalize(Array.from(emb, (v) => v + noise * r())); };
const reg = () => createFaceRegistry({ matchThreshold: 0.45, margin: 0.08, maxSamples: 5 });

test('fake fingerprints behave like real ones (same person high, others low)', () => {
  assert.ok(cosine(view(person(1)), view(person(1), 0.03, 2)) > 0.8);
  assert.ok(Math.abs(cosine(person(1), person(2))) < 0.3);
});

test('someone who leaves and comes back gets their letter back', () => {
  const r = reg();
  assert.deepEqual(r.identify(view(person(1))), { letter: 'A', returning: false, resumed: false, score: null, runnerUp: null });
  assert.equal(r.identify(view(person(2))).letter, 'B');
  r.left('A');
  const back = r.identify(view(person(1), 0.03, 5));
  assert.equal(back.letter, 'A');
  assert.equal(back.returning, true);
  assert.ok(back.score > 0.8);
});

test('a new face is not matched to someone who left', () => {
  const r = reg();
  r.identify(view(person(1)));
  r.left('A');
  const c = r.identify(view(person(3)));
  assert.equal(c.letter, 'B');
  assert.equal(c.returning, false);
});

test('people still in view are never matched (two people can\'t be the same person)', () => {
  const r = reg();
  r.identify(view(person(1)));
  assert.equal(r.identify(view(person(1), 0.03, 9), { visibleLetters: ['A'] }).letter, 'B'); // A is on screen, so this is someone else
});

test('no guessing when a face is about equally close to two different people who left', () => {
  const r = reg();
  r.identify(view(person(1), 0.01, 1)); // A
  r.identify(view(person(2), 0.01, 2)); // B (a different person: A and B don't match each other)
  r.left('A');
  r.left('B');
  const between = normalize(person(1).map((v, i) => v + person(2)[i])); // looks equally like A and B
  const x = r.identify(between);
  assert.ok(x.score >= 0.45 && x.runnerUp >= 0.45, 'it does match both');
  assert.equal(x.returning, false); // ...but it won't guess which
  assert.equal(x.letter, 'C');
});

test('no good view (no fingerprint) means a new letter; samples are capped', () => {
  const r = reg();
  assert.deepEqual(r.identify(null), { letter: 'A', returning: false, resumed: false, score: null, runnerUp: null });
  for (let i = 0; i < 10; i++) r.addSample('A', view(person(1), 0.03, i));
  assert.equal(r.people[0].samples, 5);
  r.left('A');
  assert.equal(r.identify(view(person(1), 0.03, 42)).letter, 'A'); // fingerprint learned after the fact
});

test('announcer says "Person A is back"', () => {
  const ann = createAnnouncer();
  const t = { id: 1, box: { x: 0.05, y: 0.3, w: 0.15, h: 0.18 }, state: { person: { letter: 'A', returning: true }, emotion: { key: 'happy', phrase: 'happy' }, cues: {} } };
  assert.equal(ann.tick([t], [{ type: 'appeared', track: t }], 0), 'Person A is back, on your left. They look happy.');
});

// --- fast movement (tracker hands the same person to a new track) -------------
test('same person on a new track (old one not gone yet) keeps their letter, silently', () => {
  const r = reg();
  r.identify(view(person(1), 0.03, 1)); // A, still "present" (old track lingering)
  const again = r.identify(view(person(1), 0.03, 2), { visibleLetters: [] }); // A's old track isn't on screen
  assert.equal(again.letter, 'A');
  assert.equal(again.returning, true);
  assert.equal(again.resumed, true);
});

test('someone else on screen is still never matched', () => {
  const r = reg();
  r.identify(view(person(1), 0.03, 1));
  const other = r.identify(view(person(1), 0.03, 2), { visibleLetters: ['A'] }); // A is visibly on screen
  assert.equal(other.letter, 'B');
});

test('a duplicate from an earlier miss is merged instead of creating more letters', () => {
  const r = reg();
  r.identify(view(person(1), 0.01, 1)); // A
  r.identify(view(person(1), 0.01, 2), { visibleLetters: ['A'] }); // B: same face, recorded twice (the old bug)
  r.left('A');
  r.left('B');
  const back = r.identify(view(person(1), 0.01, 3));
  assert.equal(back.returning, true); // not "C"
  assert.ok(['A', 'B'].includes(back.letter));
  assert.equal(r.people.filter((p) => p.retired).length, 1);
  r.left(back.letter);
  assert.equal(r.identify(view(person(1), 0.01, 4)).letter, back.letter); // and it stays fixed afterwards
});

test('announcer: no "has gone" for someone still on screen; resumed tracks stay silent', () => {
  const ann = createAnnouncer();
  const box = (x) => ({ x, y: 0.3, w: 0.15, h: 0.18 });
  const oldT = { id: 1, box: box(0.1), state: { person: { letter: 'A' }, emotion: { key: 'happy', phrase: 'happy' }, cues: {} } };
  ann.tick([oldT], [{ type: 'appeared', track: oldT }], 0);
  const newT = { id: 2, box: box(0.7), state: { person: { letter: 'A', returning: true, resumed: true }, emotion: { key: 'happy', phrase: 'happy' }, cues: {} } };
  assert.equal(ann.tick([newT], [{ type: 'appeared', track: newT }, { type: 'left', track: oldT }], 5000), null);
  assert.equal(ann.tick([newT], [], 9000), null);
});

test('rejoin marks someone recognised by position as present again', async () => {
  const { createFaceRegistry } = await import('../src/core/face-id.js');
  const reg = createFaceRegistry({ matchThreshold: 0.45, margin: 0.08, maxSamples: 5 });
  const a = reg.identify(null);
  reg.left(a.letter);
  assert.equal(reg.people[0].present, false);
  reg.rejoin(a.letter);
  assert.equal(reg.people[0].present, true);
  assert.equal(reg.identify(null).letter, 'B', 'a new person still gets a new letter');
});
