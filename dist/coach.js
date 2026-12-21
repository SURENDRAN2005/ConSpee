import { rooms } from './rooms.js'
import { candidates, validQuestion } from './questions.js'
import { evaluation, policy, sources, ruleScores } from './features.js'
import { personalModel, questionModel, softmax } from './inference.js'
export { rooms, roles, levels, types } from './rooms.js'

let personal, decoder, loading, loadingQuestions
async function asset(name) {
  const response = await fetch(new URL(name + '.f16', import.meta.url))
  if (!response.ok) throw Error('Model unavailable')
  return response.arrayBuffer()
}
export function loadPersonal(read = asset) {
  return loading ??= read('personal').then(data => personal = personalModel(data))
    .catch(() => { loading = null })
}
export function loadQuestions(read = asset) {
  return loadingQuestions ??= read('questions').then(data => decoder = questionModel(data))
    .catch(() => { loadingQuestions = null })
}

export function fuseUserState(d = {}) {
  const s = sources(d)
  const { Z, alpha } = personal?.fuse(s.inputs, s.mask) ?? {
    Z: Array(128).fill(0), alpha: softmax(s.weights, s.mask),
  }
  return {
    Z,
    dims: { S: 256, P: 64, U: 64, H: 64, Z: 128 },
    alpha: { S: alpha[0], P: alpha[1], U: alpha[2], H: alpha[3] },
    ease: s.ease, strain: s.strain, trained: !!personal,
  }
}

// Research outputs are available for comparison. The actual ordering uses rules
// until we have reviewed preference labels for training and evaluation.
export const scenarioEmbedding32 = i => personal?.embedding(i)
export const scoreScenarioMLP = (z, i) => personal?.score(z, i)
export function rankRooms(d = {}) {
  return ruleScores(d, sources(d)).sort((a, b) => b.score - a.score)
}
export const recommend = d => rankRooms(d)[0].i
export function initial(d, i) {
  const last = d.log?.find(s => s.room === i)
  return sources(d).ease ? 0 : last?.next ?? 0
}

export function question(d, room, level, turn = 0, avoid = '') {
  const last = d.log?.find(s => s.room === room)
  const role = d.role ?? 5
  const topic = last?.topic ?? 0
  const allowed = candidates(room, level, role, topic)
  const history = Array.isArray(avoid) ? avoid : [avoid]
  const unseen = choices => {
    const unique = choices.filter(q => q !== last?.prompt && q !== history.at(-1))
    const fresh = unique.filter(q => !history.includes(q))
    return fresh.length ? fresh : unique
  }
  const options = unseen(allowed.filter(q => validQuestion(q, allowed, level)))
  if (decoder && personal && options.length) {
    try {
      const text = decoder.generate(fuseUserState(d).Z, [room, level, role, topic], options)
      if (validQuestion(text, options, level)) return { text, source: 'Guided question' }
    } catch {
      // A stale model or unknown token must never interrupt practice.
    }
  }
  const bank = unseen(rooms[room].prompts[level])
  return { text: bank[(turn + (d.role ?? 0)) % bank.length], source: 'Practice bank' }
}
export const selectPrompt = (...args) => question(...args).text

const actions = ['Reduce difficulty', 'Maintain difficulty', 'Increase difficulty', 'Pause activity']
const reasons = [
  'Try a shorter question with fewer listeners. You can change the level at any time.',
  'Stay at this pace for another turn. You can choose a different level whenever you like.',
  'You asked for a challenge and reported feeling comfortable and ready to take part.',
  'Take a break. You can come back and choose your pace whenever you feel ready.',
]
export function dualLoopDecide(input = {}) {
  const x = { level: 0, caution: false, ...input }
  const output = personal?.update(evaluation(x), x.prevState)
  const probs = output ? softmax(output.logits) : null
  const rule = policy(x)
  // The neural controller may hold a proposed increase. It can never promote a
  // hold, reduction or pause into an increase, even with a very low clip share.
  const hold = rule === 2 && probs && probs[0] + probs[3] > 0.5
  const id = hold ? 1 : rule
  const next = Math.max(0, Math.min(2, x.level + [-1, 0, 1, 0][id]))
  return { next, action: actions[id], reason: reasons[id], paused: id === 3,
    probs: probs && Object.fromEntries(['reduce', 'maintain', 'increase', 'pause']
      .map((key, i) => [key, Math.round(probs[i] * 100)])),
    userState: output?.userState ?? null }
}
export function decideAdaptation(level, comfort, confidence, result, prior, opts = {}) {
  const valid = result?.windows > 0 && !result.failed
  const share = valid ? result.flagged / result.windows : null
  const caution = confidence === 0 || !!result && (!valid ||
    (prior?.windows > 0 && !prior.failed && share > prior.flagged / prior.windows + 0.25))
  return dualLoopDecide({ ...opts, level, comfort, caution,
    speechPerf: valid ? 1 - share : null,
    duration: valid && result.seconds && result.eventSeconds != null
      ? Math.min(1, result.eventSeconds / result.seconds) : null,
    rate: result?.rate ? Math.min(1, result.rate / 300) : null,
    confidence: opts.confidence10 ?? (confidence == null ? null : confidence * 5),
  })
}
export const adapt = (...args) => decideAdaptation(...args).next

export function guidance(result, focus) {
  const counts = result?.counts
  const i = counts?.slice(0, 4).some(Boolean) ? counts.indexOf(Math.max(...counts.slice(0, 4))) : focus
  return (
    [
      'Choose one word you want to say. Take your time, then finish your thought.',
      'You can pause and start again whenever you want. Your listener can wait.',
      'Try one short idea first. Add a detail when you feel ready.',
      'Keep your focus on the idea you want to share. You can repeat a word if you need to.',
      'Give yourself a moment to plan what you want to say.',
    ][i] || 'Say one short sentence. Pause if you want to, then add another idea.'
  )
}
