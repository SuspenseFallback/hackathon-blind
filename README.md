# Vibe Check

Describes the emotions and body language of nearby people out loud, for blind and low-vision users.

## Setup
```
npm install        # also copies MediaPipe wasm + downloads models into public/
```

## Run on the laptop
```
npm run dev
```
Open **http://localhost:5173** in Chrome (camera works on localhost without HTTPS).

## Run on a phone (same Wi-Fi as the laptop)
```
npm run dev:phone
```
Both servers can run at the same time (5173 for laptop, 5443 for phone).
Open **https://<laptop-ip>:5443** on the phone (Vite prints the Network URL). Must be `https://`.
Chrome will warn about the certificate: tap **Advanced → Proceed**. That's expected (self-signed dev cert).

## Structure
- `src/core/` – pure logic (no browser APIs), portable to React Native
- `src/platform/` – camera, MediaPipe, speech adapters
- `src/ui/` – overlay drawing

## Testing without a camera
- `npm test` – core logic (tracking, emotion fusion, announcements)
- http://localhost:5173/dev/model-test.html – runs the real models on two sample photos
- http://localhost:5173/dev/multi-test.html – two people side by side at shrinking sizes (multi-person + distance)

## Pipeline (offline, all on-device)
1. **MediaPipe Face Landmarker** (15 fps): up to 4 faces, 478 landmarks + 52 blendshapes. Its detector is short-range, so:
2. **MediaPipe Pose Landmarker lite** (~7 fps) finds bodies at a distance; for each body without a face we crop the head and run the face model on the zoomed crop (`detectPeople` in `platform/vision.js`). Pose also gives body cues – waving, hand raised, arms crossed, hand on face
3. **HSEmotion `enet_b0_8_best_afew`** (ONNX Runtime Web, ~5 fps per face): 8 emotions
4. `core/emotion-fusion.js` blends classifier + blendshapes, smooths, holds 0.6s before switching
5. `core/tracker.js` keeps identities; `core/announcer.js` speaks only on changes (2.5s cooldown)
6. Tap the live screen → spoken summary of everyone in view

## Online mode (Gemini)
1. Get a key at https://aistudio.google.com/apikey
2. `cp .env.example .env` and set `GEMINI_API_KEY=...` (never commit `.env`)
3. Restart `npm run dev`. The status bar shows `ONLINE · gemini-3.5-flash-lite`.

The key stays on the server: the phone calls `/api/describe` (Vite middleware in dev,
`api/describe.js` on Vercel), which calls Gemini. Gemini is used for **new people** and
**tap-to-describe**; it gets the frame with Person A/B boxes drawn on it plus the on-device
sentence as a draft. If it takes longer than 2.5s (4s for a tap) or fails, the on-device
sentence is spoken instead. Quick changes (expressions, gestures) are always on-device.
Captions spoken from Gemini show a ☁ badge.

## Feature switches
`src/config.js` turns features on/off:
- `voiceQuestions`: hold the screen (or press Q) and ask out loud ("Is she looking at me?").
  Gemini answers from the frame; offline, an on-device answer (`core/offline-answer.js`).
- `actionableCues`: things the user can respond to. On-device: talking to you / to someone else,
  hand held out. Gemini prompt leads with actions. Online scan every `ACTIONABLE_SCAN_MS`
  (Gemini replies NONE when there's nothing; ~1 call per scan while people are in view).

- `kokoroVoice`: natural neural voice (Kokoro-82M) generated on the phone's GPU via WebGPU
  in a Web Worker (`platform/kokoro*.js`). ~326MB download on first launch, then cached.
  Falls back to the built-in voice while loading, without WebGPU (CPU is too slow),
  or when a sentence takes longer than `KOKORO.maxWaitMs`. Test: `/dev/voice-test.html`.

## Controls
| Gesture | Keyboard | Action |
|---|---|---|
| Tap | Space / Enter | Describe everyone now |
| Hold | Q | Ask a question (voiceQuestions on) |
| Double tap | P | Pause / resume (voiceQuestions on) |
| Hold | P | Pause / resume (voiceQuestions off) |
| Two-finger tap | O | Online / offline mode |
