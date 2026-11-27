// Vercel serverless function: POST /api/describe
import { createHandlers } from '../server/gemini.js';

const { describe } = createHandlers(() => ({ apiKey: process.env.GEMINI_API_KEY, model: process.env.GEMINI_MODEL || undefined, accessCode: process.env.ACCESS_CODE || undefined }));
export default describe;
