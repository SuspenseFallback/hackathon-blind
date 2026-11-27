import { defineConfig, loadEnv } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';
import { fileURLToPath } from 'node:url';
import { createHandlers } from './server/gemini.js';
import { createCartesiaHandler } from './server/cartesia.js';

// `npm run dev`       -> http://localhost:5173  (laptop; camera allowed on localhost)
// `npm run dev:phone` -> https://<laptop-ip>:5443 (self-signed cert, so a phone on
//                        the same Wi-Fi is allowed to use the camera)
// Different ports, so both can run at the same time.

// Cross-origin isolation lets ONNX Runtime use multiple threads (faster emotion model).
const headers = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

// Serves the Gemini and Cartesia APIs during development (same handlers as Vercel).
function apiRoutes(env) {
  const { describe, health } = createHandlers(() => ({ apiKey: env.GEMINI_API_KEY, model: env.GEMINI_MODEL || undefined, accessCode: env.ACCESS_CODE || undefined }));
  const cartesia = createCartesiaHandler(() => ({
    apiKey: env.CARTESIA_API_KEY,
    voiceId: env.CARTESIA_VOICE_ID,
    model: env.CARTESIA_MODEL || undefined,
    accessCode: env.ACCESS_CODE || undefined,
  }));
  const mount = (server) => {
    server.middlewares.use('/api/describe', describe);
    server.middlewares.use('/api/health', health);
    server.middlewares.use('/api/tts', cartesia);
  };
  return { name: 'app-api-routes', configureServer: mount, configurePreviewServer: mount };
}

export default defineConfig(({ mode, command }) => {
  const env = loadEnv(mode, process.cwd(), ''); // reads .env (GEMINI_API_KEY stays server-side)
  const phone = mode === 'phone';
  return {
    plugins: [apiRoutes(env), ...(phone ? [basicSsl()] : [])],
    // allowedHosts: lets a Cloudflare quick tunnel (real HTTPS URL) reach the dev server.
    server: { host: true, port: phone ? 5443 : 5173, strictPort: true, allowedHosts: ['.trycloudflare.com'], headers },
    preview: { host: true, port: 4173, headers },
    optimizeDeps: { exclude: ['onnxruntime-web'] },
    resolve: {
      // ONNX Runtime for the emotion model (see platform/emotion.js):
      //  - build: loads its loader (.mjs) from /ort/, which its helper threads need.
      //  - dev server: the bundled variant (Vite's dev server won't serve the loader as a module).
      alias: {
        'ort-wasm-extern': fileURLToPath(
          new URL(`./node_modules/onnxruntime-web/dist/${command === 'build' ? 'ort.wasm.min.mjs' : 'ort.wasm.bundle.min.mjs'}`, import.meta.url)
        ),
      },
    },
  };
});
