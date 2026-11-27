// Remembers people seen this session (in memory only, nothing is stored) so
// someone who leaves and comes back is recognized: "Person A is back".
// Identity is only claimed when the match is clear: two people in similar
// clothes are treated as unknown rather than guessed.
import { similarity } from './appearance.js';

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

export function createPeopleRegistry({
  matchMin = 0.72, // signatures must be at least this alike
  clearMargin = 0.12, // ...and clearly better than the next candidate
  recentMs = 30000, // left recently + same side = small bonus
} = {}) {
  const people = [];
  let nextLetter = 0;

  /**
   * Decide who a newly appeared person is.
   * sig: clothing signature (may be null if the torso isn't visible).
   * Returns { letter, returning: bool, ambiguous: bool }.
   */
  function identify(sig, zone, now) {
    if (sig) {
      const scored = people
        .filter((p) => !p.present && p.sig)
        .map((p) => {
          let score = similarity(sig, p.sig);
          if (p.lastZone === zone && now - p.leftAt < recentMs) score += 0.05;
          return { p, score };
        })
        .sort((a, b) => b.score - a.score);
      const [best, second] = scored;
      if (best && best.score >= matchMin) {
        if (!second || best.score - second.score >= clearMargin) {
          best.p.present = true;
          best.p.sig = sig;
          return { letter: best.p.letter, returning: true, ambiguous: false };
        }
        return { ...add(sig), ambiguous: true }; // looks like more than one past person
      }
    }
    return { ...add(sig), ambiguous: false };
  }

  function add(sig) {
    const letter = LETTERS[nextLetter++ % LETTERS.length];
    people.push({ letter, sig, present: true, lastZone: null, leftAt: 0 });
    return { letter, returning: false };
  }

  function update(letter, sig) {
    const p = people.find((x) => x.letter === letter && x.present);
    if (p && sig) p.sig = sig;
  }

  function left(letter, zone, now) {
    const p = people.find((x) => x.letter === letter && x.present);
    if (p) Object.assign(p, { present: false, lastZone: zone, leftAt: now });
  }

  return { identify, update, left, get all() { return people; } };
}
