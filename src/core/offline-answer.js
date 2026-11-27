// Answers spoken questions on-device, from what the local models know.
// Used offline, and as the draft/fallback when Gemini is slow. Pure logic.
import { positionOf, describePerson, summarize } from './announcer.js';

/** Which people the question is about. */
export function findTargets(question, visible) {
  const q = question.toLowerCase();
  const letter = q.match(/\bperson ([a-z])\b/)?.[1]?.toUpperCase();
  if (letter) return visible.filter((t) => t.state.person?.letter === letter);
  const pos = (re) => visible.filter((t) => re.test(positionOf(t, visible)));
  if (/\bleft\b/.test(q)) return pos(/left/);
  if (/\bright\b/.test(q)) return pos(/right/);
  if (/\b(middle|front|center|centre|ahead)\b/.test(q)) return pos(/middle|front/);
  return visible; // "is anyone...", "they", or no target: everyone
}

function name(t, visible) {
  const L = t.state.person?.letter;
  return L ? `Person ${L}, ${positionOf(t, visible)},` : `The person ${positionOf(t, visible)}`;
}

export function answerOffline(question, visible) {
  if (!visible.length) return "I don't see anyone right now.";
  const q = question.toLowerCase();
  const targets = findTargets(question, visible);
  if (!targets.length) return "I can't see anyone there right now.";

  const about = (fn) => targets.map((t) => `${name(t, visible)} ${fn(t)}.`).join(' ');
  const c = (t) => t.state.cues || {};

  if (/\b(look|looking|eye contact|watching|staring)\b/.test(q)) {
    return about((t) => (c(t).lookingAtYou ? 'seems to be looking at you' : c(t).lookingAway ? 'is looking away' : "isn't looking straight at you"));
  }
  if (/\b(talk|talking|speak|speaking|saying)\b/.test(q)) {
    return about((t) => (c(t).talkingToYou ? 'seems to be talking to you' : c(t).talkingToOther ? 'seems to be talking to someone else' : "doesn't seem to be talking"));
  }
  if (/\bthumbs?\b/.test(q)) {
    return about((t) => (c(t).thumbsUp ? 'is giving a thumbs-up' : c(t).thumbsDown ? 'is giving a thumbs-down' : "isn't showing a clear thumbs-up or thumbs-down"));
  }
  if (/\b(sit|sitting|stand|standing)\b/.test(q)) {
    return about((t) => (c(t).sittingDown ? 'is sitting down' : c(t).standingUp ? 'is standing up' : "hasn't just changed between sitting and standing"));
  }
  if (/\b(wave|waving|hand|handshake|shake)\b/.test(q)) {
    return about((t) => (c(t).handOut ? 'is holding out a hand' : c(t).waving ? 'is waving' : c(t).handRaised ? 'has a hand raised' : "isn't waving or holding out a hand"));
  }
  if (/\b(how many|who('s| is)|anyone|anybody|people)\b/.test(q) && targets === visible) {
    return summarize(visible);
  }
  if (/\b(feel|feeling|mood|happy|sad|angry|upset|annoyed|bored|ok|okay|emotion|seem|interested)\b/.test(q)) {
    return about((t) => (t.state.emotion ? `looks ${t.state.emotion.phrase}` : "I can't read their expression yet"));
  }
  return targets.length === visible.length ? summarize(visible) : about((t) => describePerson(t));
}

