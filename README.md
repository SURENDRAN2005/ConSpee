# ConSpee

ConSpee is a speaking practice app for screens and immersive WebXR. The React interface and Three.js panels share navigation, session state, local inference, storage and FastAPI requests. A first visit offers an account or guest practice. The dashboard shows real room coverage and self-reported ratings. Missing measurements display a dash.

## Quick start

Python 3.12 runs the committed production build. Windows users can run `Start_ConSpee.bat`. On other systems use the following commands from the repository root.

```sh
python3.12 -m venv .venv
source .venv/bin/activate
python -m pip install -r backend/requirements.txt
python -m uvicorn backend.main:app --host 127.0.0.1 --port 8181 --no-access-log
```

Open [localhost](http://127.0.0.1:8181). Guest practice works without MongoDB. For accounts copy `.env.example` to the ignored `.env`, set `APP_ENV=development` for plain HTTP on localhost only, and fill in `MONGODB_URI` and a long random `SESSION_SECRET`. Use a separate secret per environment. Generate one locally with `python -c "import secrets; print(secrets.token_urlsafe(48))"`. Never put credentials in the frontend, a URL parameter or version control. Production needs HTTPS.

## Everyday use

1. Choose **Continue as guest**, **Sign in** or **Create account**. Save the private one-use code shown after registration. Forgot password requires that code and rotates it after a reset. There is no email delivery service. Google sign-in on screen is optional and needs the three Google settings and a registered HTTPS callback. Email and password work in both modes.
2. Use **Profile** to choose a communication goal, profession, age group, situation, starting level and speech focus. The check-in saves a local draft. Choose each rating and continue until **Save check-in**. These questions are for reflection.
3. **Speech Assessment** accepts free speech or the passage. Recording requests microphone access and stops at 60 seconds. Replay or discard before saving. Analysis uses 16 kHz mono audio and complete three-second windows. Results show class scores, counts, pause estimates and a rough syllable rate. This is an educational tool. It does not diagnose, estimate clinical severity or transcribe speech.
4. Select a room. Drag or use arrow keys to look around. Home recenters the screen camera. Record, type a reply or practise without recording. Use **Get a hint**, **Pause**, **Difficulty**, **Skip question** or **End practice** at any point. Feedback combines comfort, anxiety, confidence, participation, avoidance, preference, completion and available speech measurements. An increase requires a request for more challenge and readiness. Speech changes alone cannot trigger it.
5. **Progress Report** includes room totals, duration, goals, session details, chart selectors, CSV and a printable review. Printing and exporting use browser or OS interfaces which may appear outside VR. Sharing with a clinician is manual. The app sends no reports to clinicians.
6. **Settings** includes text size, contrast, reduced motion, graphics quality, read-aloud, local AI, offline storage and history controls. For installation use the install prompt, browser menu or Share → Add to Home Screen where supported.

### Headsets

Use a secure origin in a browser supporting immersive VR and WebGL 2. Choose **Enter VR**. Both presentation modes use the same in-memory state, including form values, results and the current turn. Point at panels and select with a trigger. Use **More** and **Previous** for additional choices. Select a field to open the custom keyboard, use Shift or symbols, then Done or Cancel. Use the password visibility control on the form. Grip recenters the panel and seat. Use sticks for movement and right-stick snap turning. Enable reduced motion for discrete position changes. Exit VR returns to the screen. Microphone permission dialogs depend on the headset browser. A browser without immersive support still offers screen navigation and 3D or software rooms.

### Storage and privacy

- Guest history and questionnaire drafts stay in IndexedDB on that browser. Browser site data is accessible to someone with access to the browser profile. Use your own device.
- Accounts use Argon2id, HttpOnly SameSite cookies, 14-day sessions, server-side expiry checks, request-size limits and per-process authentication throttling. Session restoration requires a valid cookie and server access. A page reopened offline starts in guest mode. In a running signed-in page, offline edits queue by account. When online, **Sync now** or reconnect to retry. Distinct event IDs make retries idempotent. Profile changes use the last saved profile.
- Profiles and preferences sync on sign-in. Practice history sync needs explicit consent. Enable it under **Settings** to include local summaries. Turning it off stops future uploads and leaves previously synced data in the account. Recordings are held in memory only. Reviewed prompts can be part of saved practice. AI prompt text is replaced with a label unless conversation retention is enabled.
- Saving typed conversations is opt-in. Saved chat entries expire after 30 days using a database TTL index and a local age filter. Disabling the preference purges chat records on sync. Practice summaries have separate retention until account deletion. Export your data before signing out or deleting. Sign-out clears the account space on this browser, including unsynced edits. Clear browser storage on other devices if needed. Account deletion removes records in the connected service and matching legacy account.
- The service worker caches public resources only. Use **Save rooms & speech offline** while connected before travelling. The shell works after its first install. Speech, scenes and optional models require their own successful downloads. Site storage may be evicted. A waiting update can be applied in Settings. A sleeping service may take time to restore an account. There is no offline server synchronization.

## Models and architecture

- `backend/main.py` and `backend/schemas.py` serve the API, static files and extensionless SPA paths from one origin. Unknown API paths and missing assets return 404. MongoDB stores users, profiles, preferences, sessions, psychological assessments, speech assessments, practice sessions, conversations and computed progress summaries. History uses paginated account-scoped reads.
- `frontend/src/session.js` is the shared action and state layer. `main.jsx` renders the React PWA. `frontend/public/world.js` and `panel.js` render interactive spatial controls and one selected compressed GLB. The listener animation is an approximation driven by playback amplitude or playback state. The room thumbnails are illustrative. See [dashboard art](build/dashboard-art.md) and [room art](build/scenario-art.md).
- The root `dist/` supplies the existing custom model, DSP, questionnaire, room definitions, trained research controller, assets and vendored Three.js. Do not delete this source directory. The build copies `speech.f16`, `speech.json`, `network.js` and `analyse.js` unchanged. Audio processing runs in the browser. The existing model has five outputs for prolongations, blocks, repeated sounds, repeated words and interjections. Percentages show mean model scores across analyzed clips. Multiple labels can overlap. No new training or CTC head was added. See [training notes](TRAINING.md) for model provenance. SEP-28k and FluencyBank are the requested training background. No LibriSpeech data was added.
- Room ranking uses explainable rules, with authored prompts available by default. The research model in `personal.f16` can conservatively hold a proposed increase. Synthetic research training cannot establish clinical benefit. The fusion, ranking and controller reference tests remain under `tests/`.
- **Local AI & voice** loads a dedicated worker on demand. A single [SmolLM2-135M-Instruct Q4 model](https://huggingface.co/onnx-community/SmolLM2-135M-Instruct-ONNX-MHA) handles both questions and answers via Transformers.js. [KittenTTS Nano 0.8 INT8](https://huggingface.co/KittenML/kitten-tts-nano-0.8-int8) uses its original ONNX weights, Bella conditioning and 24 kHz PCM. The npm registry returned 404 for `@kittentts/web`, so the worker implements the [publisher's ONNX input format](https://github.com/KittenML/KittenTTS/blob/main/kittenml/kittentts_legacy/onnx_model.py) with ONNX Runtime Web, phonemizer and fflate. No SDK analytics or inference service is used.
- Pinned public files are fetched from Hugging Face only after opt-in. The host receives ordinary download metadata. The browser keeps the files in Cache Storage. WebGPU is attempted on suitable devices. Low graphics mode selects WASM on the next model load. **Unload AI** terminates the worker. **Remove cached AI files** also removes these downloads. Use typed responses for contextual follow-ups. Small models can be inaccurate or repetitive. Unusable generations fall back to authored questions or guidance. Without AI, read-aloud requires a local English system voice.

## Rebuild and verify

Node 22.12+ is needed only for development. The checked-in release lives in `frontend/dist/`. Vite builds from `frontend/src/`, then `frontend/build.mjs` packages the shared engine and generates the offline asset manifest. Run the FastAPI server to test the complete application after building. The root Node server and root npm scripts are retained for previous deployments and regression checks. They serve the older app.

```sh
cd frontend
npm ci
npm run build
cd ..
python -m pip install -r backend/requirements-dev.txt
python -m pytest backend
npm ci
npm test
npm run test:browser
```

With Chrome installed, start the new FastAPI service locally on port 8191 for `node tests/studio.mjs` and `node tests/local-ai.mjs`. The second test downloads the optional models. Start FastAPI on 8192 with a test database for `node tests/studio-account.mjs`. These scripts also accept a local `BASE` URL. By default pytest uses isolated storage. Set `CONSPEE_TEST_ATLAS=1` only against an authorized database to exercise real MongoDB CRUD. Account tests create disposable test records and remove them. See [verification notes](VERIFICATION.md).

## One free Render deployment

Use the existing **conspee** Web Service and its existing HTTPS hostname. The included `render.yaml` describes one native Python Free web service. A Git push alone does not change a manually configured Node runtime.

1. In [MongoDB Atlas](https://www.mongodb.com/docs/atlas/getting-started/) use a Free cluster, create a database user with read/write access to `conspee_db`, and allow the service's outbound addresses in Network Access. Configure `MONGODB_URI` as a Render secret. Set `MONGODB_DB_NAME=conspee_db`. For an existing installation preserve `MONGODB_DB` as the previous database name and access to it. Existing scrypt credentials are checked on first sign-in and upgraded to Argon2id. Legacy summaries remain available in the profile history. A previous Google-only account requires its OAuth settings.
2. Use the [runtime change procedure](https://render.com/docs/native-runtimes) on that same service. In Settings → Build edit the source, select the same repository and main branch, use Python 3, Free plan and repository root. Set `APP_ENV=production` and a private, stable `SESSION_SECRET`. Use `.python-version` in the repository. Keep optional Google credentials in Render only. No Docker, separate static site, disk or paid worker is needed.
3. Build with `pip install -r backend/requirements.txt`. Start with `uvicorn backend.main:app --host 0.0.0.0 --port $PORT`. Use `/health` as the health check. Deploy the revision that includes the freshly built `frontend/dist/`. Verify the health JSON contains `service=conspee-python` and the expected revision. Check the manifest, account restore, a speech window and a room over HTTPS.
4. Monitor [Render Free limits](https://render.com/docs/free) and [Atlas Free limits](https://www.mongodb.com/docs/atlas/reference/free-shared-limitations/). A free service spins down after 15 idle minutes and the workspace shares 750 free instance hours per month. Build, storage and transfer limits apply. Keep paid upgrades disabled, avoid keep-alive traffic, and plan for cold starts. This design targets ₹0 within those quotas. Neither free availability nor latency is guaranteed.
