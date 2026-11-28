// Speech-to-text for voice questions (Web Speech API).
// Chrome on Android sends audio to Google for recognition, so this needs internet there.
import { LISTEN_MAX_MS } from '../constants.js';

const SR = window.SpeechRecognition || window.webkitSpeechRecognition;

export const canListen = Boolean(SR);

/** All recognised words so far, in order (final and interim). */
export function transcriptOf(results) {
  return Array.from(results ?? []).map((r) => r[0]?.transcript ?? '').join(' ').replace(/\s+/g, ' ').trim();
}

let active = null;

/**
 * Listens for one spoken question. Stops by itself when the user stops talking.
 * Always settles (never hangs): resolves to { text, error }.
 *   text: the transcript or null. error: e.g. 'not-allowed', 'network', or null.
 * Android's recognizer doesn't always fire its "end" event, so we don't wait for
 * it: we finish on the first result, and a hard time limit finishes it otherwise.
 */
export function listenOnce({ lang = navigator.language || 'en-US', maxMs = LISTEN_MAX_MS } = {}) {
  // A previous recognizer that never finished would block the microphone.
  if (active) {
    try { active.abort(); } catch {}
    active = null;
  }
  return new Promise((resolve) => {
    if (!SR) return resolve({ text: null, error: 'unsupported' });
    const rec = new SR();
    active = rec;
    rec.lang = lang;
    // Interim results too: if the recognizer stops before it finalises (common on
    // Android, or at the time limit), the words it already heard are still used.
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.continuous = false;

    let done = false;
    let heard = ''; // everything recognised so far, final or not
    const finish = (text, error = null) => {
      if (done) return;
      done = true;
      clearTimeout(hardStop);
      if (active === rec) active = null;
      try { rec.abort(); } catch {}
      resolve({ text: text || null, error });
    };
    const hardStop = setTimeout(() => finish(heard), maxMs);

    rec.onresult = (e) => {
      heard = transcriptOf(e.results);
      if (Array.from(e.results).some((r) => r.isFinal)) finish(heard);
    };
    // Even after an error or an early end, use what was heard (if anything).
    rec.onerror = (e) => finish(heard, heard || e.error === 'no-speech' || e.error === 'aborted' ? null : e.error);
    rec.onend = () => finish(heard);
    try {
      rec.start();
    } catch (e) {
      finish(null, e.message || 'start-failed');
    }
  });
}
