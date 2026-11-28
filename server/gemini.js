// Server-side only: calls Gemini so the API key never reaches the phone.
// Used by the Vite dev server (vite.config.js) and by Vercel (api/describe.js).

import {
  GEMINI_DEFAULT_MODEL, GEMINI_TIMEOUT_MS, GEMINI_TEMPERATURE, GEMINI_MAX_TOKENS,
  GEMINI_MAX_TOKENS_AUDIO, RATE_LIMIT_PER_MINUTE, RATE_LIMIT_PER_DAY, MAX_REQUEST_BYTES,
} from '../src/constants.js';


const SYSTEM = `You are a visual scene assistant for a blind person, speaking into their earpiece.
The photo is your primary evidence. On-device readings and the draft are fallible hints: verify them against the photo and correct or ignore them when they conflict. The photo may have person boxes and labels; use a label only when it clearly points to that person, and don't assume the tracker found everyone.
For questions and scene summaries, consider the following framework, using only what is visible and relevant:
- People: who is visible, where they are, their expressions, visible actions, and how they appear to interact.
- Important objects: salient items and their visible relationship to people or the scene; skip all background details, Only mention objects people are interacting with.
- Overall atmosphere: cautiously describe the apparent mood of the scene, based on observable cues rather than claiming anyone's private feelings.
Answer the user's question first, then add a useful observation when it helps. Distinguish what you see from what you infer; if evidence is unclear, say so rather than guessing.
Use plain spoken English in 1 to 3 short sentences, at most 55 words, with no lists or markdown. Refer to people by a visible box label (Person A, Person B, ...) when clear, and by their position from the user's point of view (on your left / in front of you / on your right).
Do not guess identity, age, ethnicity, gender, relationships, intentions, or health conditions. Never state emotions as facts.
For automatic introductions, preserve the draft's new-or-returning context and person label when supported by the photo. Treat draft emotion and gesture labels as suggestions, not facts.`;

export function buildPrompt({ kind, draft, people = [], focus, question, audio }) {
  const lines = people.map(
    (p) => `- Person ${p.label}: ${p.position}; on-device reading: ${p.emotion || 'unknown'}${p.cues?.length ? `; ${p.cues.join(', ')}` : ''}`
  );
  const readings = `Fallible on-device hints (verify against the photo; this list may be incomplete):\n${lines.join('\n') || '- no people were labeled; inspect the photo independently'}`;

  let task;
  if (kind === 'question' && audio) {
    // Spoken question sent as audio (the browser's speech recognition wasn't available).
    task = `The user asked a question out loud; it is in the attached audio clip.
Reply in exactly this format, two lines:
Q: <the question you heard, word for word>
A: <your answer from the image, 1 to 3 short sentences, at most 55 words>
If the audio has no clear question, reply exactly:
Q: (unclear)
A: Sorry, I didn't catch that.`;
    return `${task}\n${readings}`;
  }
  if (kind === 'question') {
    task = `The user asked out loud: "${String(question).slice(0, 300)}"
Answer that question directly from the image in 1 to 3 short sentences (at most 55 words). Use relevant people, objects, visible interactions, or overall atmosphere to add insight. If you can't tell from the image, say so briefly.`;
  } else if (kind === 'summary') {
    task = 'The user tapped for a scene summary. In 2 or 3 short sentences, describe the visible people and their arrangement, any important objects or clear interactions, and the apparent overall atmosphere. Include only details that are useful and supported by the photo.';
  } else {
    task = focus
      ? `Person ${focus} just appeared. Describe ONLY Person ${focus}, in one or two sentences, keeping the draft's wording about whether they are new or back.`
      : 'Someone just appeared. Describe only the person the draft is about, in one or two sentences.';
  }
  return `${task}\n${readings}\nDraft: "${draft}"`;
}

export function systemFor() { return SYSTEM; }

/**
 * request: { kind: 'summary' | 'intro', draft, people, image (base64 JPEG) }
 * returns { text, model, ms }
 */
export async function describeWithGemini(request, { apiKey, model = GEMINI_DEFAULT_MODEL, timeoutMs = GEMINI_TIMEOUT_MS } = {}) {
  if (!apiKey) throw Object.assign(new Error('GEMINI_API_KEY is not set'), { status: 503 });
  if (request?.kind === 'warmup') return warmup(apiKey, model, t0());
  if (!request?.image || !request?.draft) throw Object.assign(new Error('image and draft are required'), { status: 400 });

  const start = Date.now();
  const body = (withThinking) => ({
    systemInstruction: { parts: [{ text: systemFor() }] },
    contents: [
      {
        role: 'user',
        parts: [
          { text: buildPrompt(request) },
          { inlineData: { mimeType: 'image/jpeg', data: request.image } },
          ...(request.audio ? [{ inlineData: { mimeType: 'audio/wav', data: request.audio } }] : []),
        ],
      },
    ],
    generationConfig: {
      temperature: GEMINI_TEMPERATURE,
      maxOutputTokens: request.audio ? GEMINI_MAX_TOKENS_AUDIO : GEMINI_MAX_TOKENS,
      ...(withThinking ? { thinkingConfig: { thinkingLevel: 'minimal' } } : {}),
    },
  });

  const call = (withThinking) =>
    fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify(body(withThinking)),
      signal: AbortSignal.timeout(timeoutMs),
    });

  let res = await call(true);
  // Some models don't accept "minimal" thinking; retry with the model's default.
  if (res.status === 400) {
    const err = await res.text();
    if (/thinking/i.test(err)) res = await call(false);
    else throw Object.assign(new Error(`Gemini 400: ${err.slice(0, 300)}`), { status: 502 });
  }
  if (!res.ok) throw Object.assign(new Error(`Gemini ${res.status}: ${(await res.text()).slice(0, 300)}`), { status: 502 });

  const data = await res.json();
  const text = (data.candidates?.[0]?.content?.parts ?? [])
    .filter((p) => p.text && !p.thought)
    .map((p) => p.text)
    .join(' ')
    .replace(/[*_#`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) throw Object.assign(new Error('Gemini returned no text'), { status: 502 });
  if (request.audio) {
    // "Q: ... A: ..." -> heard question (for the caption) + the answer to speak.
    const m = text.match(/Q:\s*(.*?)\s*A:\s*(.*)$/is);
    if (m) return { text: m[2].trim(), heard: m[1].trim(), model, ms: Date.now() - start };
  }
  return { text, model, ms: Date.now() - start };
}

const t0 = () => Date.now();

// Tiny text-only request when the app starts: opens the connection to Google so
// the first real description isn't slow (the first call took ~6s in testing).
async function warmup(apiKey, model, start) {
  await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'Reply with OK.' }] }], generationConfig: { maxOutputTokens: 4 } }),
    signal: AbortSignal.timeout(10000),
  }).catch(() => {});
  return { text: '', model, ms: Date.now() - start };
}

// ---------------------------------------------------------------------------
// Protection for the public deployment, so strangers can't use up the Gemini key:
//  1. Access code: if ACCESS_CODE is set, requests must send it (x-access-code
//     header; the app reads it once from the link, e.g. ...vercel.app/?code=abc).
//  2. Same-site: browser requests must come from this site (Origin == Host).
//  3. Rate limits per IP and per day (in memory, per server instance).
// Locally (no ACCESS_CODE in .env) only 2 and 3 apply.
// ---------------------------------------------------------------------------
export function createGuard({ perMinute = RATE_LIMIT_PER_MINUTE, perDay = RATE_LIMIT_PER_DAY } = {}) {
  const byIp = new Map(); // ip -> timestamps (last minute)
  let day = '', dayCount = 0;

  return function check(req, accessCode) {
    if (accessCode && header(req, 'x-access-code') !== accessCode) return { status: 401, error: 'Access code required' };

    const origin = header(req, 'origin');
    const host = header(req, 'x-forwarded-host') || header(req, 'host');
    if (origin && host && new URL(origin).host !== host) return { status: 403, error: 'Cross-site requests are not allowed' };

    const today = new Date().toISOString().slice(0, 10);
    if (today !== day) { day = today; dayCount = 0; }
    if (++dayCount > perDay) return { status: 429, error: 'Daily limit reached' };

    const ip = (header(req, 'x-forwarded-for') || req.socket?.remoteAddress || '?').split(',')[0].trim();
    const now = Date.now();
    const recent = (byIp.get(ip) || []).filter((t) => now - t < 60000);
    recent.push(now);
    byIp.set(ip, recent);
    if (byIp.size > 5000) byIp.clear(); // keep memory bounded
    if (recent.length > perMinute) return { status: 429, error: 'Too many requests, slow down' };
    return null;
  };
}

const header = (req, name) => {
  const v = req.headers?.[name];
  return Array.isArray(v) ? v[0] : v;
};

/** Minimal Node (req, res) handlers shared by Vite dev middleware and Vercel. */
export function createHandlers(getConfig) {
  const guard = createGuard();

  async function describe(req, res) {
    if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
    const config = getConfig();
    const blocked = guard(req, config.accessCode);
    if (blocked) return send(res, blocked.status, { error: blocked.error });
    try {
      const request = req.body ?? JSON.parse(await readBody(req));
      const out = await describeWithGemini(request, config);
      send(res, 200, out);
    } catch (e) {
      send(res, e.status || 500, { error: e.message });
    }
  }

  function health(req, res) {
    const { apiKey, model = GEMINI_DEFAULT_MODEL, accessCode } = getConfig();
    const codeOk = !accessCode || header(req, 'x-access-code') === accessCode;
    send(res, 200, { online: Boolean(apiKey) && codeOk, model, ...(codeOk ? {} : { reason: 'access code required' }) });
  }
  return { describe, health };
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => {
      data += c;
      if (data.length > MAX_REQUEST_BYTES) reject(Object.assign(new Error('Body too large'), { status: 413 }));
    });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

function send(res, status, obj) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(obj));
}
