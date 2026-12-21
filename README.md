# ConSpee

ConSpee is a static, installable speech practice app. It runs the two networks from the supplied ANSIT M1 checkpoint in a background worker. Visitors can start without an account. No microphone opens before the user asks for it.

## Run on Windows

1. Extract the project. With Python 3 installed, double-click Start_ConSpee.bat. Alternatively, open a terminal in the project folder and follow steps 2 and 3.
2. Run `py -m http.server 8181 --bind 127.0.0.1 --directory dist` with Python 3 installed.
3. Open [ConSpee on this computer](http://127.0.0.1:8181/). Use HTTPS for a phone or headset. Opening index.html as a local file cannot start the service worker.

Use the published link directly for everyday use. No Python, paid service, API key, database or GPU server is needed on the host. The distribution includes its JavaScript, fonts, icons, compressed 3D rooms, model weights and WebAssembly kernel.

## Publish a copy

Serve the **contents of dist** at the root of any HTTPS static host. To deploy to Cloudflare Pages Free, use [Direct Upload](https://developers.cloudflare.com/pages/get-started/direct-upload/) and drop the dist directory into the upload area. No build or Functions are needed. Keep the relative names intact. Verify that the host serves JavaScript modules as JavaScript, allows a root service worker, and grants the top-level page permission to request microphone and XR access. Open in a browser tab, outside any embedded preview.

Cloudflare describes static asset requests in its [pricing guide](https://developers.cloudflare.com/pages/functions/pricing/). Check the host's current terms and limits. The app makes no calls to paid services. Data charges and hosting plan changes are outside the app.

## Use ConSpee

- **Listen** reads the screen using browser speech synthesis. The speaker on each home card reads that card. In Settings turn on Voice guide to read each new step. English speech support depends on installed voices. Enable Larger text if needed.
- **Check in** asks four short questions. You can skip them. Reflect on this week adds nine optional questions about feelings, actions and thoughts. These prompts come from the project's check-in module. They are not a standardized test. Preferences include the practice goal, role, speech concern and optional age group. Age does not alter model results.
- **Speech check** uses the microphone for 3 to 60 seconds. Review clips, listen again, try a different question or discard. Finish the two feedback questions to save a summary. Use Finish without saving to leave.
- **Practice rooms** opens a conversation, classroom, interview, speech, meeting or simulated video call. Choose the level, then adjust the listener count down to zero to rehearse alone. Drag to look around. On the canvas, use the arrow keys to turn and Home to reset. Practise without mic works even when microphone access is denied.
- **Progress** lets you revisit or delete a summary and export a CSV. It keeps the most recent 200 saved sessions in this browser profile. Exported reports contain your personal answers. Only share a report if you want someone to see it.
- **Install app** gives browser-specific installation guidance. Use Save for offline use while connected to save all six rooms and the model. Wait for the success message. A browser can evict cached files, and a new release may require saving the offline files again.
- **Enter VR** needs an immersive WebXR browser and WebGL 2. Use the headset browser to open the published address. Enable microphone access first if desired. Point with a controller, select with the trigger, use the grip to recenter the floating panel, and use Exit VR to return. The same actions and progress are available inside the session. Browser permission prompts, app installation and download handling depend on the headset OS. Stay in a comfortable stationary position. You can stop at any time.

## Data and model limits

ConSpee does not send recordings to a server. Recording buffers are held in memory for review, then released. Preferences, the latest check-in and saved summaries use local browser storage. People sharing that browser profile can see them. Select Settings → Clear my data on a shared device. This does not erase reports already downloaded. The hostname and device determine the storage scope. There is no cloud account, clinician portal or MongoDB Atlas sync. Never put database credentials into static application files.

The original checkpoint contains the EAF-StutterNet and ReTrace clip classifiers and learned score fusion. It has no transcription decoder or aligned syllable labels. ConSpee evaluates complete 3-second windows of mono audio at 16 kHz, skips very quiet windows and reports unused trailing time. Four core labels count toward the flagged clip share. Multiple labels in a clip count once. Interjections appear separately. Quiet gaps come from signal energy. These estimates cannot establish a diagnosis, clinical severity or the percentage of syllables stuttered.

The accompanying original model report gives 47.68% macro F1, 51.33% exact match and 86.96% label accuracy on 4,635 held-out clips. The browser version stores inference weights at half precision. This build has not been clinically validated or re-evaluated on the full test set. A public browser app necessarily makes its converted weights and assets downloadable. The original training files, raw checkpoint and private notes are excluded.

Room ranking and suggested levels use transparent rules. The 54 prompts form a fixed question bank. Comfort and confidence guide difficulty changes. More flagged clips can hold the current difficulty when confidence is high. The user always has a choice. The app does not infer anxiety from a voice, generate new questions with a language model, or prescribe treatment.

## Maintain and verify

Use Node 22 or later. No npm runtime installation is needed.

- Run `node tests/smoke.mjs` for asset decoding, checks on the 49 available listener positions, rules, audio summaries, icon dimensions and spatial panel selection.
- After editing dist, run `node build/cache.mjs` to regenerate the service worker asset list and release key. Publish all of dist together.
- To recreate the converted weights, use Python with NumPy and run `python build/convert.py path/to/ANSIT_Speech.pt` with the original project checkpoint. The deployment files already include the converted weights. Only convert a trusted copy. The WAT source builds with WABT via `wat2wasm build/linear.wat -o dist/kernel.wasm`.
- To repeat the model comparison, use the original speech module and its Python dependencies. Add the extracted ANSIT_Speech_Intelligence folder to PYTHONPATH. Run `python tests/reference.py path/to/ANSIT_Speech.pt` and then `node tests/compare.mjs fixtures.bin reference.json`. The four deterministic synthetic inputs test numerical conversion only. The largest observed score difference was 0.000094 or less, and all 20 label decisions matched.
- The desktop preview ran the fallback renderer. Physical headset, real microphone, native installation and long offline sessions require device testing. Check these before a live demonstration.
- Third-party notices for Three.js, Lucide and Plus Jakarta Sans are included in dist/vendor. The six project rooms use the original project geometry. Artwork was generated for ConSpee.
