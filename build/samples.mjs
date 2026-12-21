// Construct training examples entirely from the app's authored material and synthetic inputs.
import { compute, S } from '../dist/checkin.js'
import { sources, ruleScores, evaluation, policy } from '../dist/features.js'
import { candidates, tokens, topicCount } from '../dist/questions.js'

let seed = 173
function draw(n) {
  seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
  return Math.floor((seed / 2 ** 32) * n)
}
const maybe = n => draw(4) ? draw(n) : null
const flag = () => !!draw(2)
const questions = []
for (let room = 0; room < 6; room++)
  for (let level = 0; level < 3; level++)
    for (let role = 0; role < 6; role++)
      for (let topic = 0; topic < topicCount; topic++) {
        const options = candidates(room, level, role, topic)
        for (const q of options) questions.push([[room, level, role, topic], tokens(q)])
      }
function profile() {
  const goal = maybe(6), role = maybe(5), focus = maybe(6)
  const c = { stress: flag(), avoid: flag(), confidence: draw(3) }
  const scenario = S[goal ?? 0]
  const m = compute({ stress: c.stress, avoidance: c.avoid, confidence: c.confidence * 5,
    scenario, anxiety: { [scenario]: draw(11) }, items: {}, participation: draw(11) })
  const check = flag() ? { ...c, scenario_anxiety: m.scenario_anxiety, profile64: m.fusion.profile64 } : null
  const log = Array.from({ length: draw(6) }, () => ({
    room: draw(6), level: draw(3), completed: flag(), comfort: draw(3), confidence: draw(3),
    anxiety: maybe(11), participation: maybe(11), avoidance: flag(),
    stats: flag() ? { windows: 10, flagged: draw(11), rate: draw(280), seconds: 30,
      quiet: draw(10), eventSeconds: draw(15), counts: Array.from({ length: 5 }, () => draw(6)) } : null,
  }))
  const d = { goal, role, focus, log, check }
  const s = sources(d)
  return [s.inputs.flat(), s.mask, s.weights, ruleScores(d, s).map(x => x.score)]
}
function transition() {
  const x = { level: draw(3), speechPerf: maybe(11), duration: draw(10) / 10, rate: draw(10) / 10,
    completed: flag(), anxiety: maybe(11), confidence: draw(11), participation: maybe(11),
    avoidance: flag(), caution: !draw(5), comfort: draw(3),
    preference: ['more', 'same', 'easier', 'pause'][draw(4)] }
  if (x.speechPerf != null) x.speechPerf /= 10
  if (flag()) Object.assign(x, { completed: true, comfort: 2, preference: 'more', anxiety: draw(6),
    confidence: 7 + draw(4), participation: 5 + draw(6), speechPerf: 0.7 + draw(4) / 10,
    avoidance: false, caution: false, level: draw(2) })
  if (!draw(3)) {
    x.speechPerf = x.rate = x.duration = null
    x.caution = false
  } else if (flag()) x.duration = null
  return [evaluation(x), policy(x)]
}
console.log(JSON.stringify({ questions, profiles: Array.from({ length: 1536 }, profile),
  sequences: Array.from({ length: 2048 }, () => Array.from({ length: 4 }, transition)) }))
