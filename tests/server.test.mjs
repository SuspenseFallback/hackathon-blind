// Gemini proxy tests with a fake fetch (no API key or network needed).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeWithGemini } from '../server/gemini.js';

const realFetch = globalThis.fetch;
const reply = (status, body) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
const req = { kind: 'intro', draft: "Someone new is on your left. I'll call them Person A. They look happy.", image: 'BASE64', people: [{ label: 'A', position: 'on your left', emotion: 'happy', cues: [] }] };

test('sends image + prompt, parses text, strips markdown', async (t) => {
  let sent;
  globalThis.fetch = async (url, opts) => { sent = { url, opts, body: JSON.parse(opts.body) }; return reply(200, { candidates: [{ content: { parts: [{ text: '**Person A**, on your left,\n looks happy and is giving a thumbs-up.' }] } }] }); };
  t.after(() => (globalThis.fetch = realFetch));
  const out = await describeWithGemini(req, { apiKey: 'k' });
  assert.equal(out.text, 'Person A, on your left, looks happy and is giving a thumbs-up.');
  assert.match(sent.url, /models\/gemini-3\.5-flash-lite:generateContent$/);
  assert.equal(sent.opts.headers['x-goog-api-key'], 'k');
  const parts = sent.body.contents[0].parts;
  assert.match(parts[0].text, /Person A: on your left; on-device reading: happy/);
  assert.deepEqual(parts[1], { inlineData: { mimeType: 'image/jpeg', data: 'BASE64' } });
  assert.equal(sent.body.generationConfig.thinkingConfig.thinkingLevel, 'minimal');
});

test('retries without thinkingConfig if the model rejects it', async (t) => {
  const bodies = [];
  globalThis.fetch = async (_u, opts) => {
    const b = JSON.parse(opts.body);
    bodies.push(b);
    return b.generationConfig.thinkingConfig ? reply(400, { error: { message: 'thinking_level minimal is not supported' } }) : reply(200, { candidates: [{ content: { parts: [{ text: 'ok' }] } }] });
  };
  t.after(() => (globalThis.fetch = realFetch));
  assert.equal((await describeWithGemini(req, { apiKey: 'k' })).text, 'ok');
  assert.equal(bodies.length, 2);
});

test('ignores thought parts; errors are clear', async (t) => {
  globalThis.fetch = async () => reply(200, { candidates: [{ content: { parts: [{ text: 'thinking...', thought: true }, { text: 'Answer.' }] } }] });
  t.after(() => (globalThis.fetch = realFetch));
  assert.equal((await describeWithGemini(req, { apiKey: 'k' })).text, 'Answer.');
  await assert.rejects(describeWithGemini(req, {}), /GEMINI_API_KEY is not set/);
  globalThis.fetch = async () => reply(429, { error: 'quota' });
  await assert.rejects(describeWithGemini(req, { apiKey: 'k' }), /Gemini 429/);
});

import { buildPrompt, systemFor } from '../server/gemini.js';

test('questions and summaries use a photo-grounded scene framework', async (t) => {
  assert.match(buildPrompt({ kind: 'question', question: 'Is she smiling?', draft: 'd', people: [] }), /The user asked out loud: "Is she smiling\?"/);
  assert.match(buildPrompt({ kind: 'summary', draft: 'd', people: [] }), /important objects or clear interactions, and the apparent overall atmosphere/);
  assert.match(systemFor(), /The photo is your primary evidence/);
  assert.match(systemFor(), /Important objects/);
  assert.match(systemFor(), /Overall atmosphere/);
  assert.match(systemFor(), /relationships, intentions, or health conditions/);
  assert.match(buildPrompt({ kind: 'question', question: 'What is happening?', draft: 'd', people: [] }), /Fallible on-device hints \(verify against the photo; this list may be incomplete\)/);
  let sent;
  globalThis.fetch = async (_u, opts) => { sent = JSON.parse(opts.body); return reply(200, { candidates: [{ content: { parts: [{ text: 'Person A looks happy.' }] } }] }); };
  t.after(() => (globalThis.fetch = realFetch));
  assert.equal((await describeWithGemini({ kind: 'summary', image: 'B', draft: 'd', people: [] }, { apiKey: 'k' })).text, 'Person A looks happy.');
  assert.match(sent.systemInstruction.parts[0].text, /The photo is your primary evidence/);
});

test('spoken (audio) questions: audio attached, reply split into heard + answer', async (t) => {
  let sent;
  globalThis.fetch = async (_u, opts) => {
    sent = JSON.parse(opts.body);
    return reply(200, { candidates: [{ content: { parts: [{ text: 'Q: Is she smiling?\nA: Person A, on your left, is smiling at you.' }] } }] });
  };
  t.after(() => (globalThis.fetch = realFetch));
  const out = await describeWithGemini({ kind: 'question', audio: 'WAVDATA', image: 'IMG', draft: 'd', people: [] }, { apiKey: 'k' });
  assert.equal(out.heard, 'Is she smiling?');
  assert.equal(out.text, 'Person A, on your left, is smiling at you.');
  const parts = sent.contents[0].parts;
  assert.deepEqual(parts[2], { inlineData: { mimeType: 'audio/wav', data: 'WAVDATA' } });
  assert.match(parts[0].text, /Q: <the question you heard/);
});

import { createGuard } from '../server/gemini.js';

test('API guard: access code, same-site, rate limits', () => {
  const req = (headers = {}, ip = '1.1.1.1') => ({ headers: { host: 'app.vercel.app', 'x-forwarded-for': ip, ...headers } });
  const g = createGuard({ perMinute: 2, perDay: 4 }); // rejected requests (401/403) don't count
  assert.equal(g(req(), 'secret')?.status, 401, 'missing code');
  assert.equal(g(req({ 'x-access-code': 'nope' }), 'secret')?.status, 401, 'wrong code');
  assert.equal(g(req({ 'x-access-code': 'secret' }), 'secret'), null, 'right code');
  assert.equal(g(req({ origin: 'https://evil.example' }), undefined)?.status, 403, 'other site');
  assert.equal(g(req({ origin: 'https://app.vercel.app' }), undefined), null, 'same site');
  assert.equal(g(req({}, '2.2.2.2')), null);
  assert.equal(g(req({}, '1.1.1.1'))?.status, 429, 'per-minute limit for 1.1.1.1');
  assert.equal(g(req({}, '3.3.3.3'))?.status, 429, 'daily limit across everyone');
});
