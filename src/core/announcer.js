// Decides WHAT to say and WHEN. Speaks only on meaningful changes:
// someone appears, their expression changes, a new gesture, someone leaves.
// Pure logic: returns text; the caller speaks it.
import { horizontalZone, distanceBand, zonePhrase } from './position.js';
import { pick, numberWord } from './phrasing.js';
import {
  GESTURE_CUES, ORDINALS,
  ANNOUNCE_COOLDOWN_MS, EMOTION_UPDATE_INTERVAL_MS, LEAVE_MAX_WAIT_MS, INTRO_WAIT_MS,
} from '../constants.js';


const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const centerX = (t) => t.box.x + t.box.w / 2;

/** "on your left", "in the middle", "on your far right", ... relative to everyone in view. */
export function positionOf(track, visible) {
  const sorted = [...visible].sort((a, b) => centerX(a) - centerX(b));
  const n = sorted.length;
  const i = sorted.indexOf(track);
  if (n <= 1 || i < 0) return zonePhrase(horizontalZone(track.box));
  if (n === 2) return i === 0 ? 'on your left' : 'on your right';
  if (i === 0) return 'on your far left';
  if (i === n - 1) return 'on your far right';
  if (n === 3) return 'in the middle';
  return `${ORDINALS[i]} from the left`;
}

/** "the person on your left", "the person in the middle", ... (no letter) */
export function personName(track, visible) {
  const pos = positionOf(track, visible);
  if (pos === 'in front of you' || pos === 'in the middle') return `the person ${pos}`;
  if (pos.endsWith('from the left')) return `the ${pos.replace(' from the left', '')} person from the left`;
  return `the person ${pos}`;
}

/**
 * Sentence subject. With a letter: "Person A, on your left," ; without: "The person on your left".
 */
function subject(t, all) {
  const L = t.state.person?.letter;
  if (!L) return cap(personName(t, all));
  return `Person ${L}, ${positionOf(t, all)},`;
}

// v(they, singular, plural): "is giving" vs "are giving" depending on the subject.
const v = (they, one, many) => (they ? many : one);

function cueClauses(cues = {}, { they = false } = {}) {
  const c = [];
  if (cues.thumbsUp) c.push(`${v(they, 'is', 'are')} giving a thumbs-up`);
  if (cues.thumbsDown) c.push(`${v(they, 'is', 'are')} giving a thumbs-down`);
  return c;
}

function joinClauses(list) {
  if (list.length <= 1) return list[0] ?? '';
  return `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
}

/**
 * One person's description. they=false: "looks happy and is giving a thumbs-up"
 * (for "The person on your left ..."); they=true: "look happy and are ..." (for "They ...").
 */
export function describePerson(track, { they = false } = {}) {
  const emo = track.state.emotion;
  const clauses = [];
  if (emo) clauses.push(`${v(they, 'looks', 'look')} ${emo.phrase}`);
  clauses.push(...cueClauses(track.state.cues, { they }));
  return joinClauses(clauses) || v(they, 'is there', 'are there');
}

/** On-demand summary of everyone in view (the "tap to describe" action). */
export function summarize(visible, { varied = false } = {}) {
  if (!visible.length) return pick('nobody', ["I don't see anyone right now.", "Nobody's in view right now.", "I can't see anyone at the moment."], varied);
  if (visible.length === 1) {
    const t = visible[0];
    const who = t.state.person?.letter ? `Person ${t.state.person.letter} is` : 'One person';
    return `${who} ${zonePhrase(horizontalZone(t.box))}, ${distanceBand(t.box)}. They ${describePerson(t, { they: true })}.`;
  }
  const sorted = [...visible].sort((a, b) => centerX(a) - centerX(b));
  const parts = sorted.map((t) => `${subject(t, visible)} ${describePerson(t)}.`);
  const n = visible.length;
  const count = pick('count', [`${n} people.`, `I can see ${numberWord(n)} people.`, `There are ${numberWord(n)} people.`], varied);
  return `${count} ${parts.join(' ')}`;
}

export function createAnnouncer({ cooldownMs = ANNOUNCE_COOLDOWN_MS, personCooldownMs = EMOTION_UPDATE_INTERVAL_MS, introWaitMs = INTRO_WAIT_MS, varied = false, concise = false } = {}) {
  let lastSpoke = -Infinity;
  let lastKind = null;
  let lastTrack = null;
  let leaves = [];
  // What we've said about each PERSON (by letter), shared by all of their tracks. The
  // tracker often hands the same person to a new track (a blink, a quick turn); without
  // this, every handover would forget their last expression and restart their timer.
  const byLetter = new Map();
  const newAnn = (now) => ({ appearedAt: now, introduced: false, cues: new Set() });

  /**
   * Call every frame. Returns a sentence to speak, or null.
   * visible: confirmed tracks in view; events: tracker events; speaking: is TTS busy.
   */
  function tick(visible, events, now, { speaking = false } = {}) {
    for (const e of events) {
      if (e.type === 'appeared') e.track.state.ann ??= newAnn(now);
      if (e.type === 'left' && e.track.state.ann?.introduced) leaves.push({ zone: horizontalZone(e.track.box), letter: e.track.state.person?.letter, at: now });
    }

    // Link each track to its person's shared memory (done every frame, even while speaking).
    for (const t of visible) {
      const L = t.state.person?.letter;
      if (!L) continue;
      const shared = byLetter.get(L);
      if (shared) t.state.ann = shared;
      else byLetter.set(L, (t.state.ann ??= newAnn(now)));
    }

    // "Has gone" only for people really gone: not someone still on screen under a new
    // track. Once really gone, forget what we said, so a return is announced afresh.
    const onScreen = new Set(visible.map((t) => t.state.person?.letter).filter(Boolean));
    leaves = leaves.filter((l) => now - l.at < LEAVE_MAX_WAIT_MS && !(l.letter && onScreen.has(l.letter)));
    for (const l of leaves) if (l.letter) byLetter.delete(l.letter);

    // Forget cues that ended, so they can be announced again later.
    for (const t of visible) {
      const a = t.state.ann;
      if (!a) continue;
      for (const c of [...a.cues]) if (!t.state.cues?.[c]) a.cues.delete(c);
    }

    if (speaking || now - lastSpoke < cooldownMs) return null;

    let best = null;
    const consider = (prio, make) => { if (!best || prio > best.prio) best = { prio, make }; };

    for (const t of visible) {
      const a = (t.state.ann ??= { appearedAt: now, introduced: false, cues: new Set() });
      const emo = t.state.emotion;
      const cues = t.state.cues || {};

      if (!a.introduced) {
        if (t.state.person?.resumed) {
          // Same person picked up by a new track after a quick move: carry on silently.
          a.introduced = true;
          a.lastAt = now;
          a.emotionKey = emo?.key;
          continue;
        }
        if ((emo && t.state.person) || now - a.appearedAt > introWaitMs) consider(3, () => intro(t, visible));
        continue;
      }

      const newCues = GESTURE_CUES.filter((c) => cues[c] && !a.cues.has(c));
      const emoChanged = emo && emo.key !== a.emotionKey;
      // Each person's expression is checked about every EMOTION_UPDATE_INTERVAL_MS.
      const waited = now - (a.lastAt ?? -Infinity);
      if (waited < personCooldownMs) continue;
      // Among several people with news, the one who has waited longest goes first.
      const fairness = Math.min(waited, 60000) / 1e6;
      if (emoChanged) consider(2 + fairness, () => update(t, visible, newCues, true));
      else if (newCues.length) consider(1.5 + fairness, () => update(t, visible, newCues, false));
    }

    // Someone leaving is always said (it waits for a gap in speech), before expression updates.
    if (leaves.length) consider(2.5, () => sayLeaves());

    if (!best) return null;
    lastSpoke = now;
    lastKind = best.prio === 3 ? 'intro' : best.prio === 2.5 ? 'leave' : 'update';
    lastTrack = null;
    return best.make();

    function sayLeaves() {
      const all = leaves.splice(0);
      const named = all.filter((l) => l.letter).map((l) => `Person ${l.letter}`);
      const unnamed = all.filter((l) => !l.letter);
      const parts = [];
      if (named.length === 1) {
        parts.push(concise ? `${named[0]} left.` : pick('leave', [`${named[0]} has gone.`, `${named[0]} left.`, `${named[0]} is out of view now.`], varied));
      }
      else if (named.length > 1) parts.push(`${named.slice(0, -1).join(', ')} and ${named[named.length - 1]} have gone.`);
      for (const l of unnamed) parts.push(l.zone === 'center' ? 'The person in front of you has gone.' : `The person on your ${l.zone} has gone.`);
      return parts.join(' ');
    }

    function remember(t) {
      lastTrack = t;
      const a = t.state.ann;
      a.introduced = true;
      a.lastAt = now;
      a.emotionKey = t.state.emotion?.key;
      for (const c of GESTURE_CUES) if (t.state.cues?.[c]) a.cues.add(c);
    }

    function intro(t, all) {
      remember(t);
      const where = zonePhrase(horizontalZone(t.box));
      const desc = `They ${describePerson(t, { they: true })}.`;
      const p = t.state.person;
      if (!p) {
        const who = all.length > 1 ? 'Someone else is' : 'Someone is';
        return `${who} ${where}, ${distanceBand(t.box)}. ${desc}`;
      }
      if (p.returning) {
        return pick('back', [
          `Person ${p.letter} is back, ${where}. ${desc}`,
          `Person ${p.letter}'s back, ${where}. ${desc}`,
          `Looks like Person ${p.letter} is back, ${where}. ${desc}`,
        ], varied);
      }
      if (concise) return `New person ${where}: Person ${p.letter}. ${desc}`;
      return pick('new', [
        `Someone new is ${where}. I'll call them Person ${p.letter}. ${desc}`,
        `There's someone new ${where}. Let's call them Person ${p.letter}. ${desc}`,
        `New person ${where}. That's Person ${p.letter}. ${desc}`,
      ], varied);
    }

    function update(t, all, newCues, withEmotion) {
      remember(t);
      const clauses = [];
      const emo = t.state.emotion;
      if (withEmotion && emo) {
        const options = [`now looks ${emo.phrase}`, `looks ${emo.phrase} now`, `seems ${emo.phrase} now`];
        if (emo.key === 'happy') options.push('is smiling now');
        if (emo.key === 'excited') options.push('is beaming now');
        clauses.push(pick('emotion', options, varied));
      }
      const onlyNew = Object.fromEntries(newCues.map((c) => [c, true]));
      clauses.push(...cueClauses(onlyNew));
      // Concise: just the name (where they are was said when they appeared).
      const who = concise && t.state.person?.letter ? `Person ${t.state.person.letter}` : subject(t, all);
      return `${who} ${joinClauses(clauses)}.`;
    }
  }

  return {
    tick,
    markSpoken: (now) => (lastSpoke = now),
    /** 'intro' | 'update' | 'leave': kind of the sentence tick() last returned. */
    get lastKind() { return lastKind; },
    /** The person the last sentence was about (null for "has gone"). */
    get lastTrack() { return lastTrack; },
  };
}
