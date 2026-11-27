import { MAX_REQUEST_BYTES } from '../src/constants.js';
import { createGuard } from './gemini.js';

const CARTESIA_URL = 'https://api.cartesia.ai/tts/bytes';
const CARTESIA_VERSION = '2026-08-14';
const DEFAULT_MODEL = 'sonic-3.6';
const MAX_TRANSCRIPT_LENGTH = 1000;

export function createCartesiaHandler(getConfig) {
  const guard = createGuard();

  return async function cartesia(req, res) {
    if (req.method !== 'GET' && req.method !== 'POST') return sendJson(res, 405, { error: 'GET or POST only' });

    const config = getConfig();
    const blocked = guard(req, config.accessCode);
    if (blocked) return sendJson(res, blocked.status, { error: blocked.error });

    if (req.method === 'GET') {
      return sendJson(res, 200, { available: Boolean(config.apiKey && config.voiceId) });
    }

    if (!config.apiKey || !config.voiceId) {
      return sendJson(res, 503, { error: 'Cartesia is not configured on the server' });
    }

    let body;
    try {
      body = await readJson(req);
    } catch (error) {
      return sendJson(res, error.status || 400, { error: error.message });
    }

    const transcript = typeof body?.text === 'string' ? body.text.trim() : '';
    if (!transcript || transcript.length > MAX_TRANSCRIPT_LENGTH) {
      return sendJson(res, 400, { error: `text must be between 1 and ${MAX_TRANSCRIPT_LENGTH} characters` });
    }

    let response;
    try {
      response = await fetch(CARTESIA_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
          'Cartesia-Version': CARTESIA_VERSION,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model_id: config.model || DEFAULT_MODEL,
          transcript,
          voice: { id: config.voiceId },
          output_format: { container: 'mp3', sample_rate: 24000, bit_rate: 64000 },
        }),
        signal: AbortSignal.timeout(12000),
      });
    } catch {
      return sendJson(res, 502, { error: 'Could not reach Cartesia TTS' });
    }

    if (!response.ok) return sendJson(res, 502, { error: `Cartesia TTS returned HTTP ${response.status}` });

    let audio;
    try {
      audio = Buffer.from(await response.arrayBuffer());
    } catch {
      return sendJson(res, 502, { error: 'Could not read Cartesia audio' });
    }
    if (!audio.length) return sendJson(res, 502, { error: 'Cartesia returned empty audio' });

    res.statusCode = 200;
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Cache-Control', 'no-store');
    res.end(audio);
  };
}

async function readJson(req) {
  if (req.body !== undefined) {
    if (typeof req.body === 'string') {
      try {
        return JSON.parse(req.body);
      } catch {
        throw Object.assign(new Error('Invalid JSON body'), { status: 400 });
      }
    }
    return req.body;
  }

  const chunks = [];
  let size = 0;
  try {
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_REQUEST_BYTES) throw Object.assign(new Error('Body too large'), { status: 413 });
      chunks.push(chunk);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch (error) {
    if (error.status) throw error;
    throw Object.assign(new Error('Invalid JSON body'), { status: 400 });
  }
}

function sendJson(res, status, value) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(value));
}
