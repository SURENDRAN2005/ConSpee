# ANSIT-Net personalization in ConSpee

## What runs today

The current app keeps the existing browser, WebXR, Node.js and MongoDB stack. PyTorch trains the personalization models offline. JavaScript runs the exported weights locally, including when the user has saved the app for offline use. The proposed React and FastAPI migration is independent of these models.

| Module | Implementation | Evidence and limits |
| --- | --- | --- |
| 1. Speech | Supplied EAF-StutterNet and ReTrace clip classifiers with learned score fusion | Three-second windows. Quiet windows and interjections alone do not count toward the affected share. Clip labels cannot establish event boundaries or transcribe speech. |
| 2. Check-in | Optional self-report, response masks and the existing 64-value encoder | A project questionnaire with deterministic encoder weights. No standardized or licensed questionnaire scores are inferred. |
| 3. Fusion | Separate 256/64/64/64 to 128 projections, a 516 to 32 to 4 gate with masked Softmax, weighted sum and LayerNorm | Speech uses up to eight saved clip summaries. The other inputs cover check-in, role/goal/focus and four recent turns. A missing source contributes exactly zero. An entirely empty profile has a zero vector. |
| 4. Scenarios | 32-value room embedding and 160 to 128 to 64 to 1 ranking MLP | Trained to imitate synthetic preferences for comparison only. The app uses transparent rules for goals, comfort, role and history. Scores are relative suggestions, never probabilities. |
| 5. Conversation | In-domain word and punctuation tokenizer, 256-value embedding, four causal Transformer decoder layers with four heads, cross-attention, feed-forward blocks, residuals and LayerNorm | Cross-attention sees the fused state, room, level, role and a locally matched answer topic. Token choices are constrained to authored, level-specific paths. Once only one path remains, its suffix is determined. Invalid outputs or unavailable weights use the existing practice bank. The bank and templates still need clinician review. |
| 6. Adaptation | 14 evaluation features and 14 presence indicators feed an eight-unit GRU. A 32-unit hidden layer and four Softmax outputs estimate reduce, maintain, increase and pause. | Explicit preferences and comfort rules control progression. The model can hold a suggested increase. It cannot grant one. Each saved summary carries its recurrent state for the next turn. The simulator is illustrative. |
| 7. Progress | Six-turn speech and self-report charts, per-room changes, completion, participation, history, notes and export | Changes compare the first and last available values. Legacy categories never become invented anxiety scores. Each print or CSV export requires consent. Users choose whether to deliver an exported report. |

A lower affected-clip fraction by itself cannot increase difficulty. The speaker must opt in, report comfort and adequate confidence and participation, confirm task completion and no avoidance, and supply a low anxiety rating. A failed recording cannot unlock an increase. Deliberately practising without a mic leaves measurements absent. A request to pause or a very high reported anxiety rating suppresses the next activity.

## Reproduce the prototype

Use the repository root with Node 22 or later and a Python environment containing NumPy and CPU PyTorch. This build used Python 3.12 and PyTorch 2.14. No user data, external language model, downloaded training corpus or server credentials are used.

```sh
npm ci
python build/personalize.py
npm test
npm run cache
npm run test:browser
```

On Windows, use `py` in place of `python` if needed. The generator in `build/samples.mjs` constructs 1,536 synthetic profiles, 2,048 four-turn synthetic sequences and 2,600 combinations of prompt and context, with repeated wording. These are training examples, not participants or independent clinical observations. Seed 173 fixes sampling. Hardware and library versions can affect results.

The joint training loss adds a gate-weight regression term, pairwise logistic ranking loss and cross-entropy for controller actions. The decoder then learns with teacher forcing and token cross-entropy, ignoring padding. The exporter writes `dist/personal.f16`, `dist/questions.f16`, `dist/weights.js` and `tests/personal-reference.json`. The reference checks browser arithmetic against PyTorch. Training loss and passing numerical tests establish no clinical efficacy.

## Data and validation needed for further training

1. **Speech recognition.** Train a custom multi-scale CNN, temporal convolution and bidirectional GRU with a CTC head on authorized transcribed speech such as LibriSpeech or Common Voice. Evaluate on speakers excluded from training.
2. **Stuttering and localization.** Use authorized SEP-28k clip labels with weighted multi-label binary cross-entropy. Train event localization separately with aligned timestamps and frame-level binary cross-entropy. Validate temporal repetition, interruption and duration features against annotations before reporting event times.
3. **Psychological profiling.** Obtain authorized questionnaires and scoring rules. Fit the encoder on consented responses with known labels. Keep skipped answers masked.
4. **Personalization.** Replace synthetic profiles with linked speech, response and outcome records. Train the fusion gate with compatible objectives. Evaluate ranking on held-out clinician-reviewed preferences before considering a switch from rules.
5. **Conversation.** Collect reviewed scenario, role, difficulty, previous-answer and next-question pairs. Review the fallback bank, vocabulary, level boundaries and constrained outputs with clinicians.
6. **Adaptation.** Use reviewed session transitions and explicit willingness labels. Test missing speech, skipped ratings, pauses and disagreements between speech and comfort. Retain the progression safeguards independently of the trained weights.
7. **Integration.** Optimize compatible heads together and compare results with the rules alone. Keep training records separate from application accounts. Consent to export a report grants no training permission.
8. **Validation.** Hold out speakers, scenarios and profiles. Measure error by class, ranking agreement, prompt appropriateness and unsafe escalation frequency. Obtain clinician and user review before making any claims about outcomes.
