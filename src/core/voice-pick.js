// Chooses the most natural-sounding built-in voice. Pure logic.
// Voices are { name, lang, localService } (SpeechSynthesisVoice shape).

// Words that usually mark the better-quality voices on Android, iOS, macOS and Windows.
const QUALITY = [/natural/i, /neural/i, /enhanced/i, /premium/i, /wavenet/i, /online/i];
const KNOWN_GOOD = [/google us english/i, /google uk english female/i, /samantha/i, /ava/i, /allison/i, /serena/i, /aria/i, /jenny/i];
const ROBOTIC = [/compact/i, /espeak/i, /novelty/i, /whisper/i, /zarvox/i, /bad news/i, /bells/i, /trinoids/i];

export function scoreVoice(v, userLang = 'en-US') {
  const lang = (v.lang || '').replace('_', '-').toLowerCase();
  const want = userLang.toLowerCase();
  if (!lang.startsWith(want.slice(0, 2))) return -Infinity; // wrong language
  let s = 0;
  if (lang === want) s += 3;
  else if (lang === 'en-us' || lang === 'en-gb') s += 1;
  if (QUALITY.some((r) => r.test(v.name))) s += 5;
  if (KNOWN_GOOD.some((r) => r.test(v.name))) s += 4;
  if (/google/i.test(v.name)) s += 2;
  if (ROBOTIC.some((r) => r.test(v.name))) s -= 10;
  // Android: "...-network" voices are the higher-quality cloud variants (need internet);
  // "...-local" work offline. Prefer local slightly so it never goes silent offline.
  if (/-local$/i.test(v.name)) s += 1;
  return s;
}

/** preferredName (from config) wins if it exists on this phone. */
export function pickVoice(voices, { userLang = 'en-US', preferredName = null } = {}) {
  if (preferredName) {
    const exact = voices.find((v) => v.name.toLowerCase().includes(preferredName.toLowerCase()));
    if (exact) return exact;
  }
  let best = null, bestScore = -Infinity;
  for (const v of voices) {
    const s = scoreVoice(v, userLang);
    if (s > bestScore) { best = v; bestScore = s; }
  }
  return best;
}
