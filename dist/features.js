import { S } from './checkin.js'

const limit = (n) => Math.min(1, Math.max(0, n))
const scaled = (n, max) => Number.isFinite(n) ? limit(n / max) : null
// Each group has a parallel presence mask. Zero is a valid response.
function pack(out, offset, values) {
  values.forEach((v, i) => {
    if (v == null || !Number.isFinite(Number(v))) return
    out[offset + i] = Number(v)
    out[offset + values.length + i] = 1
  })
}

export function sources(d = {}) {
  const log = d.log || []
  const clips = log.filter(x => x.stats?.windows > 0 && !x.stats.failed)
  const speech = Array(256).fill(0)
  clips.slice(0, 8).forEach(({ stats: s }, i) => {
    pack(speech, i * 32, [
      scaled(s.flagged, s.windows), scaled(s.seconds, 60), scaled(s.quiet, 60),
      scaled(s.rate, 300), scaled(s.eventSeconds, s.seconds), scaled(s.gaps, 30),
      scaled(s.active, 60), scaled(s.windows, 20), scaled(s.syllables, 300),
      ...Array.from({ length: 5 }, (_, k) => scaled(s.counts?.[k], s.windows)),
      scaled(s.tail, 3), scaled(s.total, 20),
    ])
  })
  const c = d.check || {}
  const anxiety = c.scenario_anxiety?.[S[d.goal ?? 0]]
  const answers = [c.stress, c.avoid, scaled(c.confidence, 2), scaled(anxiety, 10),
    scaled(c.ratings?.participation, 10), scaled(c.ratings?.impact, 10),
    ...Object.values(c.domains || {}).map(x => scaled(x.mean, 4))]
  const hasCheck = c.available ?? (answers.some(x => x != null) || !!c.gentle)
  const psych = Array(64).fill(0)
  if (hasCheck) {
    if (c.profile64?.length === 64) psych.splice(0, 64, ...c.profile64)
    else pack(psych, 0, answers)
  }
  const profile = Array(64).fill(0)
  for (const [i, v] of [d.role, d.goal, d.focus].entries()) {
    if (Number.isInteger(v) && v >= 0 && v < 6) profile[i * 16 + v] = 1
  }
  const history = Array(64).fill(0)
  log.slice(0, 4).forEach((r, i) => {
    pack(history, i * 16, [scaled(r.comfort, 2), scaled(r.confidence, 2),
      scaled(r.level, 2), scaled(r.anxiety, 10), scaled(r.participation, 10),
      r.completed, r.avoidance, scaled(r.room, 5)])
  })
  const mask = [clips.length > 0, hasCheck, profile.includes(1), history.some(Boolean)]
  const ease = !!(c.stress || c.avoid || c.confidence === 0 || c.gentle || anxiety >= 7 ||
    log[0]?.anxiety >= 7 || log[0]?.comfort === 0 || log[0]?.preference === 'easier')
  const strain = clips.length ? speech[0] : null
  const weights = [1 + (strain ?? 0) * 0.6, 1.2 + (ease ? 0.8 : 0),
    1 + (d.goal != null ? 0.5 : 0), 0.9 + Math.min(0.6, log.length * 0.1)]
  return { inputs: [speech, psych, profile, history], mask, ease, strain, weights }
}

export function ruleScores(d, state) {
  const roleTarget = [1, 2, 4, 3][d.role]
  const log = d.log || []
  return S.map((key, i) => {
    const past = log.filter(r => r.room === i)
    const first = past[0]
    const reasons = []
    let score = 50
    function add(n, why) {
      score += n
      if (why) reasons.push(why)
    }
    if (d.goal === i) add(32, 'Your practice goal')
    if (roleTarget === i) add(12, 'Fits your role')
    if (i === 0) add(state.ease ? 18 : 4, state.ease ? 'One listener' : '')
    if (d.check?.scenario_anxiety?.[key] >= 7) add(-8, 'Start gently')
    if (first?.comfort === 2 && first.completed !== false) add(6, 'Felt comfortable')
    if (first?.avoidance || first?.comfort === 0 || first?.anxiety >= 7) add(-6, 'Try a lighter pace')
    if (d.focus < 4 && d.focus != null && state.strain > 0.4 && i === 0)
      add(5, 'Space to practise one idea')
    if (first?.completed === false && first.comfort > 0) add(3, 'Pick up where you left off')
    return { i, score, pct: Math.min(98, score), reason: reasons[0] || 'Explore this setting' }
  })
}

export function evaluation(x) {
  const row = Array(28).fill(0)
  pack(row, 0, [x.speechPerf, x.duration, x.rate, x.completed, scaled(x.anxiety, 10),
    scaled(x.confidence, 10), scaled(x.participation, 10), x.avoidance, x.caution,
    scaled(x.level, 2), x.preference === 'more', x.preference === 'pause',
    x.preference === 'easier', scaled(x.comfort, 2)])
  return row
}

// Order matches the controller head. Explicit preferences and comfort take priority.
export function policy(x) {
  if (x.preference === 'pause' || x.anxiety >= 9 ||
      (x.confidence != null && x.confidence <= 1 && x.anxiety >= 7)) return 3
  if (x.preference === 'easier' || x.comfort === 0 || x.anxiety >= 7 ||
      (x.confidence != null && x.confidence <= 3) || x.avoidance) return x.level ? 0 : 1
  const ready = x.preference === 'more' && x.completed === true && x.comfort === 2 &&
    x.anxiety != null && x.anxiety <= 4 && x.confidence >= 8 && x.participation >= 6 &&
    x.avoidance === false && !x.caution && x.level < 2
  return ready && (x.speechPerf == null || x.speechPerf >= 0.75) ? 2 : 1
}
