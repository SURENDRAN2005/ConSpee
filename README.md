# ConSpee

[ConSpee](https://conspee.onrender.com/) is an installable speech practice app. The speech and personalization models run on the device. A Node.js server provides optional account and progress sync with MongoDB. Visitors can practise without signing in.

## Objectives

1. **01** — To develop a custom deep learning model for stuttering detection, event classification and speech fluency assessment.
2. **02** — To integrate speech patterns, psychological profiles and individual goals for personalized speaking scenario selection.
3. **03** — To provide adaptive conversation training with personalized feedback and continuous progress evaluation.

## System architecture

```mermaid
flowchart LR
  IN["Multimodal Input\nSpeech · Questionnaire · Age · Profession · Goals · History"]
  SI["Speech Intelligence\nVAD · Multi-scale CNN · TCN + BiGRU · Evidence Fusion"]
  PI["Psychological Intelligence\nBAB Scoring · Affective · Behavioral · Cognitive · Anxiety · Confidence"]
  PE["Context-Aware Personalization Engine\nMultimodal Adaptive Fusion · Context-Conditioned Gating · Dynamic User State"]
  SS["Personalized Scenario Selection\nClassroom · Interview · Public Speaking · One-to-one · Workplace · Online"]
  AC["Adaptive Conversation Training\nContext Encoding · Question Generation · Voice Response · Feedback"]
  DL["Dual-Loop Evaluation\nSpeech Evaluation + Psychological Evaluation"]
  DC["Adaptive Difficulty Controller\nIncrease · Maintain · Reduce · Pause · Update User State"]
  PR["Progress Report & Clinician Review\nSpeech & Scenario Results · Psychological Progress · Recommendations · Clinician Feedback"]

  IN --> SI --> PE
  IN --> PI --> PE
  PE --> SS --> AC --> DL --> DC --> PR
  DC -. "Adaptive feedback loop" .-> PE
```

## Run locally

1. Install Node.js 22 or later. From this directory run `npm ci` and `npm start`. The default local address is `http://127.0.0.1:8181/`.
2. To enable accounts, set `MONGODB_URI` and optionally `MONGODB_DB` in the server environment or a local `.env`. Never put these values in `dist` or commit them.
3. For guest practice only, serve `dist` from any HTTPS origin or run `py -m http.server 8181 --bind 127.0.0.1 --directory dist` on Windows.

The browser downloads JavaScript, WebAssembly, compressed 3D rooms and model weights. No external text generation service, GPU server or runtime Python process is required.

## Render

The existing ConSpee service serves `dist` and `/api` together. For a new Node web service use `npm ci --omit=dev` and `npm start`. Set `NODE_ENV=production` and configure MongoDB through Render environment variables. Leave `PORT` to Render and bind to `0.0.0.0` on the host. `/api/health` reports the revision and database availability without credentials.

After changing `dist`, run `npm run cache`, commit the regenerated `dist/sw.js` with the assets and push to the linked branch. Compare the live health revision and service worker cache key to the release. Close old app tabs and reopen to activate an updated offline version.

## Use ConSpee

- **Listen** reads the screen using browser speech synthesis. The speaker on each home card reads that card. In Settings turn on Voice guide to read each new step. English speech support depends on installed voices. Enable Larger text if needed.
- **Check in** asks four short questions. You can skip them. Reflect on this week adds nine optional questions about feelings, actions and thoughts. These prompts come from the project's check-in module. They are not a standardized test. Preferences include the practice goal, role, speech concern and optional age group. Age does not alter model results.
- **Speech check** uses the microphone for 3 to 60 seconds. Review clips, listen again, try a different question or discard. Choose comfort and confidence, then add any optional ratings and select what you want to do next. Use Finish without saving to leave.
- **Practice rooms** opens a conversation, classroom, interview, speech, meeting or simulated video call. Choose the level, then adjust the listener count down to zero to rehearse alone. Drag to look around. On the canvas, use the arrow keys to turn and Home to reset. Practise without mic works even when microphone access is denied.
- **Progress** keeps the latest 200 saved summaries. Open **Progress report & clinician review** to see changes over six turns, browse all saved sessions, record feedback or export. Print includes saved notes. CSV includes session details. Each export requires a fresh consent check. There is no automatic clinician access.
- **Install app** gives browser-specific installation guidance. Use Save for offline use while connected to save all six rooms and the model. Wait for the success message. A browser can evict cached files, and a new release may require saving the offline files again.
- **Enter VR** needs an immersive WebXR browser and WebGL 2. Use the headset browser to open the published address. Enable microphone access first if desired. Point with a controller, select with the trigger, use the grip to recenter the floating panel, and use Exit VR to return. The same actions and progress are available inside the session. Browser permission prompts, app installation and download handling depend on the headset OS. Stay in a comfortable stationary position. You can stop at any time.

## Data and model limits

Guest preferences, notes, check-ins and progress use browser storage. Signing in can merge guest data into the selected account. Signed-in summaries, including selected prompts, optional topic codes and ratings, sync to MongoDB. Recordings and typed answer hints are excluded. The app recognizes a limited set of topics locally. Sign out on shared devices. Clear my data also clears the signed-in account's progress. Clearing data cannot recall downloaded reports.

The original checkpoint contains the EAF-StutterNet and ReTrace clip classifiers and learned score fusion. It has no transcription decoder or aligned syllable labels. ConSpee evaluates complete 3-second windows of mono audio at 16 kHz, skips very quiet windows and reports unused trailing time. Four core labels count toward the flagged clip share. Multiple labels in a clip count once. Interjections appear separately. Quiet gaps come from signal energy. These estimates cannot establish a diagnosis, clinical severity or the percentage of syllables stuttered.

The accompanying original model report gives 47.68% macro F1, 51.33% exact match and 86.96% label accuracy on 4,635 held-out clips. The browser version stores inference weights at half precision. This build has not been clinically validated or re-evaluated on the full test set. A public browser app necessarily makes its converted weights and assets downloadable. The original training files, raw checkpoint and private notes are excluded.

Rooms are ordered by explicit rules. Match scores express relative suitability. The fusion, ranking, question and controller models are research prototypes trained locally with simulated profiles, rules and authored practice prompts. No clinician review or clinical validation is claimed. See [Personalization and training](TRAINING.md) for the architecture, reproduction steps, data requirements and limits.

## Maintain and verify

Run `npm test` for the room, speech, account, personalization and reporting checks. Run `npm run test:browser` with Chrome installed to exercise mobile and desktop practice in a clean browser. Set `CHROME_CHANNEL=msedge` to use Edge.

- Run `node tests/smoke.mjs` for asset decoding, checks on the 49 available listener positions, rules, audio summaries, icon dimensions and spatial panel selection.
- After editing dist, run `node build/cache.mjs` to regenerate the service worker asset list and release key. Publish all of dist together.
- To recreate the converted weights, use Python with NumPy and run `python build/convert.py path/to/ANSIT_Speech.pt` with the original project checkpoint. The deployment files already include the converted weights. Only convert a trusted copy. The WAT source builds with WABT via `wat2wasm build/linear.wat -o dist/kernel.wasm`.
- To repeat the model comparison, use the original speech module and its Python dependencies. Add the extracted ANSIT_Speech_Intelligence folder to PYTHONPATH. Run `python tests/reference.py path/to/ANSIT_Speech.pt` and then `node tests/compare.mjs fixtures.bin reference.json`. The four deterministic synthetic inputs test numerical conversion only. The largest observed score difference was 0.000094 or less, and all 20 label decisions matched.
- The desktop preview ran the fallback renderer. Physical headset, real microphone, native installation and long offline sessions require device testing. Check these before a live demonstration.
- Third-party notices for Three.js, Lucide and Plus Jakarta Sans are included in dist/vendor. The six project rooms use the original project geometry. Artwork was generated for ConSpee.
