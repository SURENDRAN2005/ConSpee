# Verification notes

Checked locally on Windows with Python 3.12, Node 24 and isolated headless Chrome. These are individual observations. Device performance, browser memory, model answers and connection speeds vary.

## Functional checks

| Path | Checked |
| --- | --- |
| Python API | FastAPI startup, health, SPA refresh, WASM MIME type, missing asset and unknown API 404, origin checks, schema validation, Argon2id, HttpOnly cookie, duplicate registration, bad login, session recovery, consent, idempotency, account mismatch, reset, session revocation, deletion |
| Atlas | Connected to the configured cluster and created, queried and removed disposable test records. No paid resource provisioned. The cluster plan was not verified. |
| Two browser contexts | Registration, profile, sync opt-in, offline practice, queued upload, second sign-in, history, reload, logout and guest isolation |
| Browser practice | Widths 320, 390, 768, 1024, 1280 and 1440 px. Draft resume, questionnaire, synthetic microphone, playback, all five model outputs, report, all six room loads, pause, typed response, adaptive feedback, session saving and offline reload |
| Spatial controls | Raycasting against the actual Three.js panel and selecting keyboard keys for an email, shift, punctuation, delete, cancel and submit. The scene test used a screen browser. |
| Local AI | First load from pinned model revisions, voice synthesis, QA and QG. Offline repeat with CPU, navigation through AI Buddy, audio playback and typed questions. Both generation and reviewed fallback branches exist. |
| Legacy regression | Root npm tests for the speech engine, original backend, fusion/controller references, prompt safety, exports, original simulator and prior browser flows |

[Desktop screenshot](build/dashboard-desktop.png) · [Mobile screenshot](build/dashboard-mobile.png)

## Size and latency

The production shell cache was 1.10 MB uncompressed including images, icons, font, controller and JS. Main JS was about 90 kB gzipped. Speech and room resources added 7.51 MB to the offline pack. A localhost navigation load event was measured at 136 ms. It excludes service worker installation, downloading AI, rendering the first room and waking a hosted server.

One optional AI run measured **212,107,753 bytes of model files plus 24,344,831 bytes of runtime cache**. This is 236.45 MB decimal for the combined package. It measures the stored payload, excluding network overhead and browser storage metadata. No optional model weights ship in the app bundle.

| Worker test | First online load with WebGPU | Cached offline load with WASM |
| --- | ---: | ---: |
| Additional model download | 212.11 MB | 0 bytes |
| Initialization | 20.63 s | 5.25 s |
| KittenTTS for one short prompt | 3.90 s | 5.43 s |
| Answer | 2.47 s | 7.41 s |
| Question | 1.61 s | 4.10 s |
| Browser working set after generation | 3.04 GB | 2.64 GB |

The test summed Windows working sets for the isolated Chrome process tree, including browser, GPU process, shared pages and other overhead. Before first initialization that sum was 560 MB. This is neither a peak memory measurement nor a standalone model RAM figure. The second run reused the browser with a new worker. The voice test produced 93,400 finite PCM samples at 24 kHz. There was no audio quality panel or model accuracy evaluation. On low-memory hardware keep AI off and use reviewed prompts. The model may generate generic text even when given a previous response.

## Device and deployment checklist

- A physical headset is required to validate actual immersive entry and re-entry, field of view, controller reach, microphone permission, keyboard form submission in a session, recentering, avatar timing, comfort and frame rate. These were not certified in a headset. The custom keyboard works through the panel. Native headset keyboard integration is not implemented.
- Test the OS install experience, background storage eviction, real microphone acoustics, audio output and screen readers on target mobile/headset browsers. The automated browser used synthetic input. It did not test Apple distribution or a device store.
- Verify the production health response identifies the Python service before using new accounts. A revision alone is insufficient because the previous Node deployment can fetch the same Git commit. Verify environment variables, Google sign-in if configured, migration of existing accounts, free plan eligibility, Atlas network permissions, first deploy and cold-start time in the actual hosting workspace.
