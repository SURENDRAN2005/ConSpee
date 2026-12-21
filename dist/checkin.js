// Shares the offline M2 questionnaire and numerical baseline. See psychology/core.py.
const S = ['One-to-one', 'Classroom', 'Interview', 'Public', 'Workplace', 'Online']
const names = ['One-to-one', 'Classroom', 'Job interview', 'Public speaking', 'Workplace', 'Online call']
const label = (key) => names[S.indexOf(key)]
const domains = {
  affective: [
    ['tense', 'I felt tense before I spoke.'],
    ['uneasy', 'I felt uneasy while people listened.'],
    ['frustrated', 'I felt frustrated about speaking.'],
  ],
  behavioral: [
    ['held_back', 'I held back a comment I wanted to make.'],
    ['switched_words', 'I changed a word because I expected to stutter.'],
    ['left_early', 'I ended a conversation earlier than I wanted.'],
  ],
  cognitive: [
    ['judged', 'I thought listeners would judge how I spoke.'],
    ['doubted', 'I doubted I could get my point across.'],
    ['perfect', 'I thought I had to speak without any pauses.'],
  ],
}
const D = Object.keys(domains),
  keys = Object.values(domains)
    .flat()
    .map((x) => x[0])
const domainTitles = ['Feelings', 'Actions', 'Thoughts'],
  domainLabels = ['Affective', 'Behavioral', 'Cognitive']
const B = ['SSC-ER', 'SSC-SD', 'BCL', 'BigCAT']
const R = ['comfort', 'confidence', 'participation', 'impact', 'disruption']
const Q = {
  anxiety: 'How anxious do you feel about speaking?',
  comfort: 'How comfortable do you feel speaking?',
  confidence: 'How confident are you that you can share your point?',
  participation: 'How willing are you to take part?',
  impact: 'How much has this affected your daily communication?',
  disruption: 'How much has your speech felt interrupted?',
}
const follow = ['anxiety', 'confidence', 'comfort', 'participation']
const ends = {
  anxiety: 'Very anxious',
  comfort: 'Very comfortable',
  confidence: 'Very confident',
  participation: 'Very willing',
  impact: 'A great deal',
  disruption: 'A great deal',
}
const present = (x) => x !== undefined && x !== null
function compute(d) {
  const ds = {}
  for (const key of D) {
    const nums = domains[key].map(([k]) => d.items[k]).filter(present)
    ds[key] = {
      answered: nums.length,
      of: 3,
      mean:
        nums.length >= 2
          ? Math.round((nums.reduce((a, b) => a + b, 0) * 100) / nums.length) / 100
          : null,
    }
  }
  const reasons = []
  if (d.stress) reasons.push('You marked this situation as stressful.')
  if (d.avoidance) reasons.push('You said you sometimes avoid it.')
  if (d.anxiety[d.scenario] >= 7) reasons.push('You rated anxiety at 7 or above.')
  for (const k of ['comfort', 'confidence'])
    if (present(d[k]) && d[k] <= 3) reasons.push('You rated ' + k + ' at 3 or below.')
  const values = [
    d.stress,
    d.avoidance,
    ...keys.map((k) => d.items[k]),
    ...S.map((k) => d.anxiety[k]),
    ...R.map((k) => d[k]),
    ...B.map((k) => {
      const b = d.bab?.scores[k]
      return b ? (b.total - b.minimum) / (b.maximum - b.minimum) : null
    }),
  ]
  const available = values.some(present)
  values.push(...S.map((k) => (available ? Number(k === d.scenario) : null)))
  const observed = values.map((x) => Number(present(x)))
  const feature_order = [
    'stress',
    'avoidance',
    ...keys,
    ...S.map((k) => 'anxiety.' + k),
    ...R,
    ...B.map((k) => 'bab.' + k),
    ...S.map((k) => 'focus.' + k),
  ]
  const vector = values
    .map((x, i) => Number(x ?? 0) / (i < 2 ? 1 : i < 11 ? 4 : i < 22 ? 10 : 1))
    .concat(observed)
  const profile64 = encodeProfile64(vector)
  return {
    schema: 'ansit.m2.v1',
    scenario: d.scenario,
    domains: ds,
    stress: d.stress,
    avoidance: d.avoidance,
    scenario_anxiety: Object.fromEntries(S.map((k) => [k, d.anxiety[k] ?? null])),
    ratings: Object.fromEntries(R.map((k) => [k, d[k]])),
    bab: d.bab,
    suggestion: { level: reasons.length ? 'Gentle' : null, reasons },
    fusion: { available, encoder: 'mlp-52-128-64-gelu', feature_order, observed, vector, profile64 },
  }
}

function gelu(x) {
  return 0.5 * x * (1 + Math.tanh(Math.sqrt(2 / Math.PI) * (x + 0.044715 * x * x * x)))
}

/**
 * M2 Psychological Profile MLP Encoder: Input(52) -> Dense(128) -> GELU -> Dense(64).
 * Uses deterministic seeded weights for fast, reproducible personalization embeddings.
 */
function encodeProfile64(input) {
  const inDim = input.length
  const h = new Float32Array(128)
  for (let j = 0; j < 128; j++) {
    let sum = 0
    for (let i = 0; i < inDim; i++) {
      const w = Math.sin((i + 1) * 12.9898 + (j + 1) * 78.233) * 0.25
      sum += input[i] * w
    }
    h[j] = gelu(sum / Math.sqrt(inDim))
  }
  const out = new Array(64)
  for (let k = 0; k < 64; k++) {
    let sum = 0
    for (let j = 0; j < 128; j++) {
      const w = Math.cos((j + 1) * 41.1357 + (k + 1) * 19.713) * 0.2
      sum += h[j] * w
    }
    out[k] = Math.round((sum / Math.sqrt(128)) * 10000) / 10000
  }
  return out
}

export { S, B, D, domains, label, compute, R, Q, present, encodeProfile64 }
