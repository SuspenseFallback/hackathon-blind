# inSight

Describes nearby people's facial expressions and clear thumbs-up/down gestures out loud, for blind and low-vision users.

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
2. **MediaPipe Pose Landmarker lite** (~7 fps) finds bodies at a distance; for each body without a face we crop the head and run the face model on the zoomed crop (`detectPeople` in `platform/vision.js`). Pose landmarks also associate hands with people.
3. **MediaPipe Gesture Recognizer** (~7 fps) recognizes thumbs-up/down from visible hands.
4. **HSEmotion `enet_b0_8_best_afew`** (ONNX Runtime Web, ~5 fps per face): 8 emotions
5. `core/emotion-fusion.js` blends classifier + blendshapes and stabilizes expression labels.
6. `core/tracker.js` keeps identities; `core/announcer.js` gathers changes (new people, expressions,
   thumbs gestures, people leaving) and speaks them as one update, at most every 3 seconds
   (`ANNOUNCE_INTERVAL_MS`). Someone who steps out and back in within ~2.4 s isn't mentioned
   (`TRACK_LOST_MS` + `LEAVE_ANNOUNCE_DELAY_MS`)
7. Tap the live screen → spoken summary of everyone in view right away (and the update timer restarts)

## Online mode (Gemini)
1. Get a key at https://aistudio.google.com/apikey
2. `cp .env.example .env` and set `GEMINI_API_KEY=...` (never commit `.env`)
3. Restart `npm run dev`. The status bar shows `ONLINE · gemini-3.5-flash-lite`.

The key stays on the server: the phone calls `/api/describe` (Vite middleware in dev,
`api/describe.js` on Vercel), which calls Gemini. Gemini is used for **a new person** (when they are the only news in an update) and
**tap-to-describe**; it gets the frame with Person A/B boxes drawn on it plus the on-device
sentence as a draft. It is scoped to facial expressions and thumbs-up/down gestures. If it
takes longer than 2.5s (4s for a tap) or fails, the on-device sentence is spoken instead.
Quick changes (expressions and thumbs gestures) are always on-device.
Captions spoken from Gemini show a ☁ Gemini badge (on-device ones show On-device).

## Cartesia text-to-speech (optional)
1. Add `CARTESIA_API_KEY` and `CARTESIA_VOICE_ID` to `.env`. Get an API key from Cartesia and choose a voice in the [Cartesia voice library](https://play.cartesia.ai/voices).
2. Restart `npm run dev`. Every sentence is then spoken with Cartesia. If one sentence can't be fetched
   (no connection, a server error), just that sentence uses the device's voice, so the app never goes silent.
3. On Vercel, add the same settings as environment variables and redeploy.

The key stays on the server; the browser requests generated audio through `/api/tts`.
The switch is off by default and remembers its setting. If synthesis fails, the app
switches back to the device voice. Leave the settings blank to keep using the phone's
built-in voice.

## Feature switches
`src/constants.js` holds every setting (feature switches, timings, limits), each with a short explanation. Feature switches:
- `voiceQuestions`: hold the screen (or press Q) and ask about expressions or thumbs-up/down.
  The camera freezes while listening and stays paused until the answer finishes speaking.
  Gemini answers from the frame; offline, an on-device answer (`core/offline-answer.js`).


## Face recognition (`FEATURES.faceRecognition`)
Recognises someone who leaves and comes back ("Person A is back"). Fully on-device:
MediaPipe's face points line the face up (eyes, nose, mouth), then **SFace** (OpenCV Zoo,
Apache 2.0, int8, ~10MB) turns it into a 128-number fingerprint (`platform/face-id.js`).
Matching (`core/face-id.js`) only compares against people who have left, needs a clear
best match (`FACE_ID_MATCH_THRESHOLD`, `FACE_ID_MARGIN`), and otherwise treats the person
as new. Only good views count (close enough, facing the camera). Fingerprints are kept in
memory only, never sent anywhere, and forgotten when the app closes.
Test page: `/dev/face-id-test.html`.

## Controls
| Gesture | Keyboard | Action |
|---|---|---|
| Tap | Space / Enter | Describe everyone now |
| Hold | Q | Ask a question (voiceQuestions on) |
| Double tap | P | Pause / resume (voiceQuestions on) |
| Hold | P | Pause / resume (voiceQuestions off) |
| Two-finger tap | O | Online / offline mode |
