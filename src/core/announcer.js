// Decides WHAT to say and WHEN. Changes (someone appears, an expression changes,
// a thumbs gesture, someone leaves) are collected and spoken together as one
// update every ANNOUNCE_INTERVAL_MS (3 s), so the voice never chatters. Only the
// very first introduction is spoken right away, so the user isn't left in silence.
// Someone who steps out and back in quickly (within LEAVE_ANNOUNCE_DELAY_MS) is not
// mentioned at all.
// Pure logic: returns text; the caller speaks it.
import { horizontalZone, distanceBand, zonePhrase } from './position.js';
import { pick, numberWord } from './phrasing.js';
import {
  GESTURE_CUES, ORDINALS,
  ANNOUNCE_INTERVAL_MS, INTRO_WAIT_MS, LEAVE_ANNOUNCE_DELAY_MS,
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

// Someone found from their body because their face can't be read (see core/body-head.js).
const VIEW_PHRASES = {
  side: ['is turned to the side', 'are turned to the side'],
  away: ['is facing away', 'are facing away'],
  unclear: ["is too far away to read their expression", "are too far away to read their expression"],
};
/** "is turned to the side" / "are turned to the side", or null if their face is visible. */
export function viewPhrase(track, { they = false } = {}) {
  const p = VIEW_PHRASES[track.state.view];
  return p ? p[they ? 1 : 0] : null;
}

/**
 * One person's description. they=false: "looks happy and is giving a thumbs-up"
 * (for "The person on your left ..."); they=true: "look happy and are ..." (for "They ...").
 * Someone whose face can't be seen: "is turned to the side" (no guessed expression).
 */
export function describePerson(track, { they = false } = {}) {
  const view = viewPhrase(track, { they });
  const emo = view ? null : track.state.emotion;
  const clauses = [];
  if (view) clauses.push(view);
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

const newAnn = (now) => ({ appearedAt: now, introduced: false, cues: new Set(), seen: new Set() });

/** "Person A", or "the person on your left" for someone without a letter. */
const leaverName = (l) => (l.letter ? `Person ${l.letter}` : l.zone === 'center' ? 'the person in front of you' : `the person on your ${l.zone}`);

/**
 * concise: shorter automatic sentences ("Person A left.", "Person A now looks happy.").
 * Tap summaries are never shortened.
 */
export function createAnnouncer({ intervalMs = ANNOUNCE_INTERVAL_MS, introWaitMs = INTRO_WAIT_MS, leaveDelayMs = LEAVE_ANNOUNCE_DELAY_MS, varied = false, concise = false } = {}) {
  let nextAt = -Infinity; // time of the next update
  let started = false; // has anything been said yet?
  let lastKind = null;
  let lastTrack = null;
  let leaves = [];
  // What we've said about each PERSON (by letter), shared by all of their tracks. The
  // tracker often hands the same person to a new track (a blink, a quick turn); without
  // this, every handover would forget their last expression and gestures.
  const byLetter = new Map();

  /** Marks a person as fully described as they are right now. */
  function remember(t, now) {
    const a = (t.state.ann ??= newAnn(now));
    a.introduced = true;
    a.emotionKey = t.state.emotion?.key;
    a.cues = new Set(GESTURE_CUES.filter((c) => t.state.cues?.[c]));
    a.seen.clear();
  }

  /** Links each track to its person's shared memory (every frame, even while speaking). */
  function linkPeople(visible, now) {
    for (const t of visible) {
      const L = t.state.person?.letter;
      if (!L) continue;
      const shared = byLetter.get(L);
      if (shared) t.state.ann = shared;
      else byLetter.set(L, (t.state.ann ??= newAnn(now)));
    }
  }

  /**
   * Call every frame. Returns one sentence (or a few) to speak, or null.
   * visible: confirmed tracks in view; events: tracker events; speaking: is TTS busy.
   */
  function tick(visible, events, now, { speaking = false } = {}) {
    for (const e of events) {
      if (e.type === 'appeared') e.track.state.ann ??= newAnn(now);
      // Only people we told the user about are worth a "has gone".
      if (e.type === 'left' && e.track.state.ann?.introduced) leaves.push({ zone: horizontalZone(e.track.box), letter: e.track.state.person?.letter, at: now });
    }
    linkPeople(visible, now);

    // "Has gone" only for people really gone: not someone still on screen under a new
    // track, and not someone back within LEAVE_ANNOUNCE_DELAY_MS. Their memory is kept
    // until "left" is actually said, so a quick return is silent (not "is back").
    const onScreen = new Set(visible.map((t) => t.state.person?.letter).filter(Boolean));
    leaves = leaves.filter((l) => !(l.letter && onScreen.has(l.letter)));
    const goneLongEnough = leaves.filter((l) => now - l.at >= leaveDelayMs);
    // When the next not-yet-certain leave becomes certain (so it isn't held a whole interval longer).
    const nextLeaveDue = Math.min(...leaves.filter((l) => !goneLongEnough.includes(l)).map((l) => l.at + leaveDelayMs));

    for (const t of visible) {
      const a = (t.state.ann ??= newAnn(now));
      // Same person picked up by a new track after a quick move: carry on silently.
      if (!a.introduced && t.state.person?.resumed) remember(t, now);
      // Note thumbs gestures as they happen, so even a short one makes the next update.
      for (const c of GESTURE_CUES) {
        if (!t.state.cues?.[c]) a.cues.delete(c); // ended: may be announced again next time
        else if (!a.cues.has(c)) a.seen.add(c);
      }
    }

    if (speaking || now < nextAt) return null;

    const intros = visible.filter((t) => !t.state.ann.introduced);
    // A brand-new face: wait a moment until we know who they are and how they look
    // (someone turned away has no expression to wait for).
    const ready = (t) => t.state.person && (t.state.emotion || t.state.view);
    if (intros.some((t) => !ready(t) && now - t.state.ann.appearedAt <= introWaitMs)) return null;
    const updates = visible.filter((t) => {
      const a = t.state.ann;
      return a.introduced && ((t.state.emotion && t.state.emotion.key !== a.emotionKey) || a.seen.size);
    });
    if (!intros.length && !updates.length && !goneLongEnough.length) {
      if (started) nextAt = Math.min(now + intervalMs, nextLeaveDue); // nothing new: look again in 3 s
      return null;
    }

    const sorted = (list) => [...list].sort((a, b) => centerX(a) - centerX(b));
    const parts = [];
    if (goneLongEnough.length) parts.push(gone(goneLongEnough));
    if (intros.length === 1) parts.push(intro(intros[0], visible));
    else if (intros.length) {
      const allNew = intros.every((t) => !t.state.person?.returning);
      parts.push(allNew ? `${cap(numberWord(intros.length))} new people.` : `${cap(numberWord(intros.length))} people came into view.`);
      for (const t of sorted(intros)) {
        const L = t.state.person?.letter;
        if (t.state.person?.returning) parts.push(`Person ${L} is back, ${positionOf(t, visible)}. They ${describePerson(t, { they: true })}.`);
        else parts.push(`${subject(t, visible)} ${describePerson(t)}.`);
      }
    }
    for (const t of sorted(updates)) parts.push(update(t, visible));

    lastKind = parts.length === 1 && intros.length === 1 ? 'intro' : !intros.length && !updates.length ? 'leave' : 'update';
    lastTrack = lastKind === 'intro' ? intros[0] : null;
    for (const t of [...intros, ...updates]) remember(t, now);
    // "Left" has now been said: forget them, so a later return is announced ("is back").
    for (const l of goneLongEnough) if (l.letter) byLetter.delete(l.letter);
    leaves = leaves.filter((l) => !goneLongEnough.includes(l));
    started = true;
    nextAt = Math.min(now + intervalMs, nextLeaveDue);
    return parts.join(' ');
  }

  function gone(list) {
    const names = list.map(leaverName);
    if (names.length === 1 && list[0].letter) {
      if (concise) return `${names[0]} left.`;
      return pick('leave', [`${names[0]} has gone.`, `${names[0]} left.`, `${names[0]} is out of view now.`], varied);
    }
    return `${cap(joinClauses(names))} ${names.length > 1 ? 'have' : 'has'} gone.`;
  }

  function intro(t, all) {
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

  function update(t, all) {
    const a = t.state.ann;
    const clauses = [];
    const emo = t.state.emotion;
    if (emo && emo.key !== a.emotionKey) {
      const options = [`now looks ${emo.phrase}`, `looks ${emo.phrase} now`, `seems ${emo.phrase} now`];
      if (emo.key === 'happy') options.push('is smiling now');
      if (emo.key === 'excited') options.push('is beaming now');
      clauses.push(pick('emotion', options, varied));
    }
    const cues = t.state.cues || {};
    const label = { thumbsUp: 'a thumbs-up', thumbsDown: 'a thumbs-down' };
    for (const c of GESTURE_CUES) {
      if (!a.seen.has(c)) continue;
      clauses.push(`${cues[c] ? 'is giving' : 'gave'} ${label[c]}`); // still doing it, or did it since the last update
    }
    // Concise: just the name (where they are was said when they appeared).
    const who = concise && t.state.person?.letter ? `Person ${t.state.person.letter}` : subject(t, all);
    return `${who} ${joinClauses(clauses)}.`;
  }

  return {
    tick,
    /**
     * The user just heard a full description (they tapped): everyone in view counts as
     * described, older news is dropped, and the next automatic update is a full interval away.
     */
    markDescribed(visible, now) {
      linkPeople(visible, now);
      for (const t of visible) remember(t, now);
      for (const l of leaves) if (l.letter) byLetter.delete(l.letter);
      leaves = [];
      started = true;
      nextAt = now + intervalMs;
    },
    /** 'intro' (one new person, nothing else) | 'update' | 'leave': kind of the text tick() last returned. */
    get lastKind() { return lastKind; },
    /** The new person, when lastKind is 'intro'. */
    get lastTrack() { return lastTrack; },
  };
}
