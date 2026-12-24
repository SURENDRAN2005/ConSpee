import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  ENGINE_VERSION,
  SPEECH_MODEL_VERSION,
  generateRecommendation,
  mapSpeechObservations,
  recommendationReportHtml,
  recommendationXrText,
} from '../dist/recommendations.js'

const esc = (s) => String(s ?? '').replace(/[<>&"]/g, '')

// 1. Sound repetition produces targeted recommendation
const repRec = generateRecommendation({
  entry: {
    client_id: 'turn-rep',
    at: 1700000000000,
    room: 0,
    level: 0,
    prompt: 'Introduce yourself.',
    completed: true,
    anxiety: 3,
    confidence10: 6,
    stats: { seconds: 12, windows: 4, flagged: 2, counts: [0, 0, 2, 0, 0], quiet: 1.2, gaps: 1 },
  },
  profile: { role: 0, goal: 0, focus: 2 },
  history: [],
  rankedRooms: [{ i: 0, pct: 90 }],
  adaptResult: { next: 0, paused: false, reason: 'Keep this comfortable pace.' },
  previewQuestion: { text: 'What is your favorite hobby?' },
})
assert.equal(repRec.engine_version, ENGINE_VERSION)
assert.equal(repRec.speech_model_version, SPEECH_MODEL_VERSION)
assert.equal(repRec.analysis_status, 'completed')
assert.equal(repRec.improvement_areas[0].category, 'sound_repetition')
assert.equal(repRec.improvement_areas[0].evidence_source, 'speech_model')
assert.ok(repRec.speech_summary.includes('Sound repetitions'))
assert.ok(repRec.progress_comparison.message.includes('Complete more practice sessions'))

// 2. Block event includes cautious non-clinical uncertainty language
const blockRec = generateRecommendation({
  entry: {
    client_id: 'turn-block',
    at: 1700000001000,
    room: 2,
    level: 0,
    prompt: 'Tell me about yourself.',
    completed: true,
    stats: { seconds: 9, windows: 3, flagged: 1, counts: [0, 1, 0, 0, 0], quiet: 2.0, gaps: 2 },
  },
  profile: { role: 1, goal: 2 },
  history: [],
})
assert.equal(blockRec.improvement_areas[0].category, 'block')
assert.ok(blockRec.improvement_areas[0].uncertainty.toLowerCase().includes('not a clinical diagnosis'))
assert.ok(blockRec.improvement_areas[0].recommendation.includes('speech-language professional'))

// 3. Clean recording with calm ratings does not fabricate problems
const cleanRec = generateRecommendation({
  entry: {
    client_id: 'turn-clean',
    at: 1700000002000,
    room: 0,
    level: 1,
    prompt: 'Describe your morning.',
    completed: true,
    anxiety: 2,
    confidence10: 8,
    stats: { seconds: 12, windows: 4, flagged: 0, counts: [0, 0, 0, 0, 0], quiet: 0.4, gaps: 0 },
  },
  profile: { role: 4, goal: 0 },
  history: [],
})
assert.equal(cleanRec.improvement_areas.length, 0)
assert.ok(cleanRec.strengths.some((s) => s.includes('No stuttering-event patterns')))

// 4. Insufficient audio triggers retry guidance, not event labels
const shortObs = mapSpeechObservations({ seconds: 1.5, windows: 0, failed: true, counts: [0, 0, 0, 0, 0] })
assert.equal(shortObs.status, 'insufficient_audio')
assert.equal(shortObs.has_usable_audio, false)
const shortRec = generateRecommendation({
  entry: { client_id: 'turn-short', at: 1700000003000, stats: { seconds: 1.5, windows: 0, failed: true } },
  profile: {},
  history: [],
})
assert.equal(shortRec.improvement_areas[0].category, 'insufficient_audio')

// 5. Self-report only (no recording) adapts to anxiety & job-seeker context
const anxRec = generateRecommendation({
  entry: {
    client_id: 'turn-anx',
    at: 1700000004000,
    room: 1,
    level: 0,
    anxiety: 8,
    confidence10: 3,
    stats: null,
  },
  profile: { role: 0, goal: 1 },
  history: [],
})
assert.equal(anxRec.analysis_status, 'self_report_only')
assert.ok(anxRec.improvement_areas.some((a) => a.category === 'speaking_anxiety'))
assert.ok(anxRec.improvement_areas.some((a) => a.category === 'low_confidence'))
assert.ok(anxRec.improvement_areas.some((a) => a.category === 'public_speaking'))

// 6. Progress comparison uses real prior history
const histRec = generateRecommendation({
  entry: {
    client_id: 'turn-2',
    at: 1700000009000,
    room: 2,
    level: 1,
    anxiety: 4,
    confidence10: 7,
    stats: { seconds: 12, windows: 4, flagged: 1, counts: [0, 0, 1, 0, 0], quiet: 0.8, gaps: 1 },
  },
  profile: { role: 1, goal: 2 },
  history: [
    {
      client_id: 'turn-1',
      at: 1700000005000,
      anxiety: 6,
      confidence10: 5,
      stats: { seconds: 12, windows: 4, flagged: 2, counts: [0, 0, 2, 0, 0] },
    },
  ],
})
assert.equal(histRec.progress_comparison.comparable, true)
assert.ok(histRec.progress_comparison.message.includes('50% → 25%'))
assert.ok(histRec.progress_comparison.message.includes('5/10 → 7/10'))
assert.ok(histRec.progress_comparison.message.includes('6/10 → 4/10'))

// 7. HTML & XR text rendering work without leaking debug UI
const html = recommendationReportHtml(repRec, esc)
assert.ok(html.includes('Your strengths'))
assert.ok(html.includes('Areas to practise'))
assert.ok(html.includes('Recommended next scenario'))
assert.ok(recommendationXrText(repRec).includes('Focus: Sound repetitions'))

// 8. Production UI contains no visible Debug button or Play Test Tone
const panelSrc = readFileSync('dist/panel.js', 'utf8')
const appSrc = readFileSync('dist/app.js', 'utf8')
assert.equal(panelSrc.includes("'Debug'"), false)
assert.equal(appSrc.includes('Play Test Tone'), false)
assert.equal(appSrc.includes('xrDebugScreen'), false)

console.log('Personalized speech improvement recommendations and debug removal OK')
