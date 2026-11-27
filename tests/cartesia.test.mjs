import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCartesiaHandler } from '../server/cartesia.js';

const realFetch = globalThis.fetch;
const request = (method, body) => ({
  method,
  headers: { host: 'localhost', 'x-forwarded-for': '127.0.0.1' },
  ...(body === undefined ? {} : { body }),
});

function responseStub() {
  return {
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    end(body) { this.body = body; },
  };
}

test('Cartesia setup check never exposes credentials', async () => {
  const handler = createCartesiaHandler(() => ({ apiKey: 'secret', voiceId: 'private-voice' }));
  const res = responseStub();
  await handler(request('GET'), res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(JSON.parse(res.body), { available: true });
  assert.doesNotMatch(res.body, /secret|private-voice/);
});

test('Cartesia TTS proxies audio with configured model and voice', async (t) => {
  let sent;
  const bytes = Uint8Array.from([1, 2, 3]);
  globalThis.fetch = async (url, options) => {
    sent = { url, options, body: JSON.parse(options.body) };
    return { ok: true, status: 200, arrayBuffer: async () => bytes.buffer };
  };
  t.after(() => (globalThis.fetch = realFetch));

  const handler = createCartesiaHandler(() => ({
    apiKey: 'server-key',
    voiceId: 'voice-id',
    model: 'sonic-test',
  }));
  const res = responseStub();
  await handler(request('POST', { text: 'Hello there.' }), res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['Content-Type'], 'audio/mpeg');
  assert.deepEqual([...res.body], [...bytes]);
  assert.equal(sent.url, 'https://api.cartesia.ai/tts/bytes');
  assert.equal(sent.options.headers.Authorization, 'Bearer server-key');
  assert.equal(sent.options.headers['Cartesia-Version'], '2026-08-14');
  assert.deepEqual(sent.body, {
    model_id: 'sonic-test',
    transcript: 'Hello there.',
    voice: { id: 'voice-id' },
    output_format: { container: 'mp3', sample_rate: 24000, bit_rate: 64000 },
  });
});

test('Cartesia rejects invalid text and reports provider failures', async (t) => {
  let called = false;
  globalThis.fetch = async () => {
    called = true;
    return { ok: false, status: 401 };
  };
  t.after(() => (globalThis.fetch = realFetch));

  const handler = createCartesiaHandler(() => ({ apiKey: 'key', voiceId: 'voice' }));
  const invalid = responseStub();
  await handler(request('POST', { text: '   ' }), invalid);
  assert.equal(invalid.statusCode, 400);
  assert.equal(called, false);

  const failed = responseStub();
  await handler(request('POST', { text: 'Hello' }), failed);
  assert.equal(failed.statusCode, 502);
  assert.match(failed.body, /HTTP 401/);
});

test('Cartesia reports missing server configuration', async () => {
  const handler = createCartesiaHandler(() => ({}));
  const res = responseStub();
  await handler(request('POST', { text: 'Hello' }), res);
  assert.equal(res.statusCode, 503);
  assert.match(res.body, /not configured/);
});
