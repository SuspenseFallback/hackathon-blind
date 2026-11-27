// Decides WHAT to say and WHEN. Speaks only on meaningful changes:
// someone appears, their expression changes, a new gesture, someone leaves.
// Pure logic: returns text; the caller speaks it.
import { horizontalZone, distanceBand, zonePhrase } from './position.js';
import { pick, numberWord } from './phrasing.js';

const BASE_TRIGGERS = ['waving', 'armsCrossed', 'handOnFace', 'comingCloser'];
// Actionable cues (FEATURES.actionableCues): things the user can respond to.
const ACTIONABLE_TRIGGERS = ['handOut', 'talkingToYou', 'talkingToOther'];
// Urgent cues skip the per-person cooldown.
const URGENT = ['waving', 'handOut', 'talkingToYou'];

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const centerX = (t) => t.box.x + t.box.w / 2;
const ORDINALS = ['first', 'second', 'third', 'fourth'];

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

const wearing = (t) => (t.state.color ? `, wearing ${t.state.color}` : '');

/**
 * Sentence subject. With a letter: "Person A, on your left," ; without: "The person on your left".
 */
function subject(t, all, { withColor = false } = {}) {
  const L = t.state.person?.letter;
  if (!L) return cap(personName(t, all));
  return `Person ${L}, ${positionOf(t, all)}${withColor ? wearing(t) : ''},`;
}

// v(they, singular, plural): "is waving" vs "are waving" depending on the subject.
const v = (they, one, many) => (they ? many : one);

function cueClauses(cues = {}, { includeGaze = false, they = false } = {}) {
  const c = [];
  if (cues.waving) c.push(`${v(they, 'is', 'are')} waving${cues.lookingAtYou ? ' at you' : ''}`);
  else if (cues.handRaised) c.push(`${v(they, 'has', 'have')} a hand raised`);
  if (cues.handOut) c.push(`${v(they, 'is', 'are')} holding out a hand, maybe for a handshake`);
  if (cues.talkingToYou) c.push(`${v(they, 'seems', 'seem')} to be talking to you`);
  else if (cues.talkingToOther) c.push(`${v(they, 'seems', 'seem')} to be talking to someone else`);
  if (cues.armsCrossed) c.push(`${v(they, 'has', 'have')} their arms crossed`);
  if (cues.handOnFace) c.push(`${v(they, 'has', 'have')} a hand on their face`);
  if (cues.comingCloser) c.push(`${v(they, 'is', 'are')} coming closer`);
  if (includeGaze && !cues.waving && !cues.talkingToYou && !cues.talkingToOther) {
    if (cues.lookingAtYou) c.push(`${v(they, 'is', 'are')} looking at you`);
    else if (cues.lookingAway) c.push(`${v(they, 'is', 'are')} looking away`);
  }
  return c;
}

function joinClauses(list) {
  if (list.length <= 1) return list[0] ?? '';
  return `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
}

/**
 * One person's description. they=false: "looks happy and is looking at you"
 * (for "The person on your left ..."); they=true: "look happy and are ..." (for "They ...").
 */
export function describePerson(track, { includeGaze = true, they = false } = {}) {
  const emo = track.state.emotion;
  const clauses = [];
  if (emo) clauses.push(`${v(they, 'looks', 'look')} ${emo.phrase}`);
  clauses.push(...cueClauses(track.state.cues, { includeGaze, they }));
  return joinClauses(clauses) || v(they, 'is there', 'are there');
}

/** On-demand summary of everyone in view (the "tap to describe" action). */
export function summarize(visible, { varied = false } = {}) {
  if (!visible.length) return pick('nobody', ["I don't see anyone right now.", "Nobody's in view right now.", "I can't see anyone at the moment."], varied);
  if (visible.length === 1) {
    const t = visible[0];
    const who = t.state.person?.letter ? `Person ${t.state.person.letter} is` : 'One person';
    return `${who} ${zonePhrase(horizontalZone(t.box))}, ${distanceBand(t.box)}${wearing(t)}. They ${describePerson(t, { they: true })}.`;
  }
  const sorted = [...visible].sort((a, b) => centerX(a) - centerX(b));
  const parts = sorted.map((t) => `${subject(t, visible, { withColor: true })} ${describePerson(t)}.`);
  const n = visible.length;
  const count = pick('count', [`${n} people.`, `I can see ${numberWord(n)} people.`, `There are ${numberWord(n)} people.`], varied);
  return `${count} ${parts.join(' ')}`;
}

export function createAnnouncer({ cooldownMs = 2500, personCooldownMs = 4000, introWaitMs = 1500, actionable = false, varied = false } = {}) {
  const TRIGGER_CUES = actionable ? [...BASE_TRIGGERS, ...ACTIONABLE_TRIGGERS] : BASE_TRIGGERS;
  let lastSpoke = -Infinity;
  let lastKind = null;
  let lastTrack = null;
  let leaves = [];

  /**
   * Call every frame. Returns a sentence to speak, or null.
   * visible: confirmed tracks in view; events: tracker events; speaking: is TTS busy.
   */
  function tick(visible, events, now, { speaking = false } = {}) {
    for (const e of events) {
      if (e.type === 'appeared') e.track.state.ann = { appearedAt: now, introduced: false, cues: new Set() };
      if (e.type === 'left' && e.track.state.ann?.introduced) leaves.push({ zone: horizontalZone(e.track.box), letter: e.track.state.person?.letter, at: now });
    }
    leaves = leaves.filter((l) => now - l.at < 6000); // stale news isn't worth saying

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
        if ((emo && t.state.person) || now - a.appearedAt > introWaitMs) consider(3, () => intro(t, visible));
        continue;
      }

      const newCues = TRIGGER_CUES.filter((c) => cues[c] && !a.cues.has(c));
      const emoChanged = emo && emo.key !== a.emotionKey;
      const recentlyDescribed = now - (a.lastAt ?? -Infinity) < personCooldownMs;

      if (newCues.some((c) => URGENT.includes(c))) consider(2.5, () => update(t, visible, newCues, false));
      else if (recentlyDescribed) continue;
      else if (emoChanged) consider(2, () => update(t, visible, newCues, true));
      else if (newCues.length) consider(1.5, () => update(t, visible, newCues, false));
    }

    if (leaves.length) consider(1, () => {
      const l = leaves.shift();
      if (l.letter) return pick('leave', [`Person ${l.letter} has gone.`, `Person ${l.letter} left.`, `Person ${l.letter} is out of view now.`], varied);
      return l.zone === 'center' ? 'The person in front of you has gone.' : `The person on your ${l.zone} has gone.`;
    });

    if (!best) return null;
    lastSpoke = now;
    lastKind = best.prio === 3 ? 'intro' : best.prio === 1 ? 'leave' : 'update';
    lastTrack = null;
    return best.make();

    function remember(t) {
      lastTrack = t;
      const a = t.state.ann;
      a.introduced = true;
      a.lastAt = now;
      a.emotionKey = t.state.emotion?.key;
      for (const c of TRIGGER_CUES) if (t.state.cues?.[c]) a.cues.add(c);
    }

    function intro(t, all) {
      remember(t);
      const where = zonePhrase(horizontalZone(t.box));
      const desc = `They ${describePerson(t, { they: true })}.`;
      const p = t.state.person;
      if (!p) {
        const who = all.length > 1 ? 'Someone else is' : 'Someone is';
        return `${who} ${where}, ${distanceBand(t.box)}${wearing(t)}. ${desc}`;
      }
      if (p.returning) {
        return pick('back', [
          `Person ${p.letter} is back, ${where}. ${desc}`,
          `Person ${p.letter}'s back, ${where}. ${desc}`,
          `Looks like Person ${p.letter} is back, ${where}. ${desc}`,
        ], varied);
      }
      if (p.ambiguous) return `Someone is ${where}${wearing(t)}. I can't tell who, so I'll call them Person ${p.letter}. ${desc}`;
      return pick('new', [
        `Someone new is ${where}${wearing(t)}. I'll call them Person ${p.letter}. ${desc}`,
        `There's someone new ${where}${wearing(t)}. Let's call them Person ${p.letter}. ${desc}`,
        `New person ${where}${wearing(t)}. That's Person ${p.letter}. ${desc}`,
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
      onlyNew.lookingAtYou = t.state.cues?.lookingAtYou;
      clauses.push(...cueClauses(onlyNew));
      // Urgent things (waving, hand held out, talking to you) sometimes get a "Heads up".
      const urgent = newCues.some((c) => URGENT.includes(c));
      const prefix = urgent ? pick('urgent', ['', 'Heads up, '], varied) : '';
      let who = subject(t, all);
      if (prefix && who.startsWith('The ')) who = 'the' + who.slice(3);
      return `${prefix}${who} ${joinClauses(clauses)}.`;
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
