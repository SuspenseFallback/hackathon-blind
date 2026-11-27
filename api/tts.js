// Vercel serverless function: GET/POST /api/tts
import { createCartesiaHandler } from '../server/cartesia.js';

const cartesia = createCartesiaHandler(() => ({
  apiKey: process.env.CARTESIA_API_KEY,
  voiceId: process.env.CARTESIA_VOICE_ID,
  model: process.env.CARTESIA_MODEL || undefined,
  accessCode: process.env.ACCESS_CODE || undefined,
}));

export default cartesia;
