// Vercel serverless function: GET /api/health
import { createHandlers } from '../server/gemini.js';

const { health } = createHandlers(() => ({ apiKey: process.env.GEMINI_API_KEY, model: process.env.GEMINI_MODEL || undefined, accessCode: process.env.ACCESS_CODE || undefined }));
export default health;
