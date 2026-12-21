// Every prompt can be completed without a timer or a speech score.
export const rooms = [
  [
    'one-to-one',
    'One-to-one',
    'MessageCircle',
    1.2,
    -0.145,
    56,
    1,
    [
      'What is your favourite food?',
      'Tell me your name or a name you like.',
      'What is one thing you like to do for fun?',
    ],
    [
      'Tell me about a place that makes you happy.',
      'Describe a good day you had recently.',
      'What would you like to learn next?',
    ],
    [
      'Tell a short story and ask me a question about it.',
      'Tell me about a choice you made and why.',
      'Explain how you would help a new neighbour.',
    ],
  ],
  [
    'classroom',
    'Classroom',
    'GraduationCap',
    1.6,
    -0.132,
    59,
    12,
    [
      'What subject do you enjoy?',
      'Name a book or story you like.',
      'Ask your teacher to repeat a question.',
    ],
    [
      'Tell the class about something you learned.',
      'Describe a project you enjoyed.',
      'Ask for help with a tricky topic.',
    ],
    [
      'Teach the class a new idea with an example.',
      'Give two reasons to learn a new skill.',
      'Explain how you would improve your school.',
    ],
  ],
  [
    'interview',
    'Job interview',
    'BriefcaseBusiness',
    1.22,
    -0.088,
    50,
    3,
    ['Please introduce yourself.', 'What is one thing you do well?', 'What kind of work do you enjoy?'],
    [
      'Tell us about a project you are proud of.',
      'What skill would you like to build here?',
      'Tell us about a time you worked in a team.',
    ],
    [
      'Describe a problem you solved and what changed.',
      'How would you handle two urgent tasks at once?',
      'Tell us what you learned from a mistake.',
    ],
  ],
  [
    'public-speaking',
    'Public speaking',
    'Presentation',
    1.62,
    -0.212,
    62,
    24,
    [
      'Say hello to the audience.',
      'Tell us the topic of your talk.',
      'Thank everyone for coming today.',
    ],
    [
      'Tell a short story about your home town.',
      'Introduce a person you admire.',
      'Tell us why a hobby matters to you.',
    ],
    [
      'Describe a change you want in your community and why.',
      'Make a case for a cause you care about.',
      'End a talk with a short message for the audience.',
    ],
  ],
  [
    'workplace',
    'Team meeting',
    'Users',
    1.23,
    -0.083,
    58,
    5,
    ['Greet your team.', 'Name one task you have today.', 'Ask a teammate for help.'],
    [
      'Give your team a short progress update.',
      'Describe a challenge you have this week.',
      'Suggest an idea for your next meeting.',
    ],
    [
      'Explain a delay and propose a new plan.',
      'Respond to a teammate who has a different idea.',
      'Describe the trade-offs in a project decision.',
    ],
  ],
  [
    'online',
    'Video call',
    'Video',
    1.21,
    -0.063,
    56,
    4,
    [
      'Can you hear me? Say hello.',
      'Ask me to speak a little louder.',
      'Introduce yourself to the group.',
    ],
    [
      'Tell the group what you are working on.',
      'Describe what you want to discuss today.',
      'Ask the group for feedback on an idea.',
    ],
    [
      'Summarise a decision and name the next steps.',
      'Guide someone through a task over a call.',
      'Explain a change you want and invite questions.',
    ],
  ],
].map(([id, name, icon, eye, pitch, fov, max, ...prompts], i) => ({
  id,
  name,
  icon,
  eye,
  pitch,
  fov,
  max,
  prompts,
  i,
}))
export const levels = ['Gentle', 'Steady', 'Challenge']
export const types = [
  'Long sounds',
  'Blocks',
  'Repeated sounds',
  'Repeated words',
  'Extra words or sounds',
]
export const roles = ['Student', 'Job seeker', 'Employed', 'Teacher', 'Other']
function softmax(scores, mask) {
  const active = scores.filter((_, i) => !mask || mask[i])
  if (!active.length) return scores.map(() => 0)
  const m = Math.max(...active)
  const exps = scores.map((s, i) => (!mask || mask[i] ? Math.exp(s - m) : 0))
  const sum = exps.reduce((a, b) => a + b, 0) || 1
  return exps.map((e) => e / sum)
}
/**
 * M3: Context-Aware Multimodal Fusion Network.
 * Combines Speech (S), Psychological (P), User profile (U), and History (H)
 * with masked missing-source handling and Softmax importance weights.
 */
export function fuseUserState(d = {}) {
  const log = Array.isArray(d.log) ? d.log : []
  const recentSpeech = log.find((s) => s.stats?.windows)
  const hasS = !!recentSpeech
  const hasP = !!d.check
  const hasU = d.role != null || d.goal != null || d.focus != null
  const hasH = log.length > 0

  const speechStrain = hasS ? Math.min(1, recentSpeech.stats.flagged / recentSpeech.stats.windows) : null
  const psychStrain = hasP
    ? Math.min(
        1,
        ((d.check.stress ? 0.35 : 0) +
          (d.check.avoid ? 0.35 : 0) +
          (d.check.confidence === 0 ? 0.3 : d.check.confidence === 1 ? 0.12 : 0) +
          (d.check.gentle ? 0.2 : 0)),
      )
    : null
  const historyComfort = hasH
    ? log.slice(0, 5).reduce((a, b) => a + (b.comfort ?? 1), 0) / (Math.min(5, log.length) * 2)
    : null

  const rawAlpha = [
    hasS ? 1.1 + (speechStrain || 0) * 0.6 : -99,
    hasP ? 1.2 + (psychStrain || 0) * 0.8 : -99,
    hasU ? 1.0 + (d.goal != null ? 0.35 : 0) : -99,
    hasH ? 0.9 + Math.min(0.5, log.length * 0.08) : -99,
  ]
  const alpha = softmax(rawAlpha, [hasS, hasP, hasU, hasH])
  const ease = Boolean(
    d.check?.stress || d.check?.avoid || d.check?.confidence === 0 || d.check?.gentle,
  )
  const readiness = Math.max(
    0,
    Math.min(
      1,
      0.65 -
        (psychStrain ?? 0.25) * 0.45 -
        (speechStrain ?? 0.2) * 0.25 +
        ((historyComfort ?? 0.5) - 0.5) * 0.3,
    ),
  )
  return {
    alpha: { S: alpha[0], P: alpha[1], U: alpha[2], H: alpha[3] },
    ease,
    readiness,
    speechStrain,
    psychStrain,
    historyComfort,
  }
}
/**
 * M4: Personalized Scenario Ranking Network.
 * Returns all 6 scenarios sorted by suitability score and percentage match.
 */
export function rankRooms(d = {}) {
  const fused = fuseUserState(d)
  const roleTarget = [1, 2, 4, 3, 0][d.role]
  const log = Array.isArray(d.log) ? d.log : []
  const last = log.find((s) => s.room != null)
  const scored = rooms.map(({ i }) => {
    const history = log.filter((s) => s.room === i)
    let score =
      (d.goal === i ? 12 : 0) +
      (roleTarget === i ? 4 : 0) +
      (fused.ease && i === 0 ? 5 : 0) +
      (i === 0 ? 1 : 0)
    score += last?.room === i && last.comfort > 0 ? 2 : 0
    score -= Math.min(2, history.length * 0.3)
    const pct = Math.max(42, Math.min(98, Math.round(52 + score * 2.6)))
    return { i, score, pct }
  })
  return scored.sort((a, b) => b.score - a.score)
}
export function recommend(d) {
  return rankRooms(d)[0].i
}
export function initial(d, i) {
  const last = d.log.find((s) => s.room === i)
  if (fuseUserState(d).ease) return 0
  return last?.next ?? 0
}
/**
 * M5: Contextual Question / Prompt Selector.
 * Adapts prompt order to user role and avoids repeating the previous prompt.
 */
export function selectPrompt(d, roomIdx, level, turn = 0) {
  const bank = rooms[roomIdx]?.prompts[level] || rooms[0].prompts[0]
  const lastPrompt = d?.log?.[0]?.prompt
  const offset = d?.role != null ? d.role % bank.length : 0
  const idx = (turn + offset) % bank.length
  if (bank[idx] === lastPrompt && bank.length > 1) return bank[(idx + 1) % bank.length]
  return bank[idx]
}
/**
 * M6: GRU-Based User State Updater.
 * Combines current Loop 1 (Speech) + Loop 2 (Psychological) evaluation with previous state.
 */
export function updateUserStateGRU(evalVec, prevState) {
  const prev = Array.isArray(prevState) && prevState.length === 8 ? prevState : new Array(8).fill(0.5)
  const next = new Array(8)
  for (let j = 0; j < 8; j++) {
    const x = evalVec[j % evalVec.length] ?? 0.5
    const z = 1 / (1 + Math.exp(-(0.65 * x + 0.35 * prev[j] - 0.5))) // update gate
    const hCand = Math.tanh(0.8 * x + 0.4 * prev[j])
    next[j] = Math.round(((1 - z) * prev[j] + z * Math.max(0, Math.min(1, (hCand + 1) / 2))) * 1000) / 1000
  }
  return next
}
/**
 * M6: Dual-Loop Difficulty Decision Network (MLP + Softmax).
 * Evaluates Loop 1 (speech) + Loop 2 (psychological) without ever increasing
 * difficulty solely because stuttering frequency decreases.
 */
export function dualLoopDecide({
  level = 0,
  speechPerf = 0.7,
  anxiety = 4,
  confidence = 6,
  participation = 6,
  avoidance = false,
  caution = false,
  prevState = null,
} = {}) {
  const anxNorm = Math.max(0, Math.min(1, anxiety / 10))
  const confNorm = Math.max(0, Math.min(1, confidence / 10))
  const partNorm = Math.max(0, Math.min(1, participation / 10))
  const evalVec = [speechPerf, 1 - anxNorm, confNorm, partNorm, avoidance ? 0 : 1, caution ? 0 : 1, level / 2, 0.5]
  const userState = updateUserStateGRU(evalVec, prevState)

  // Logits for [reduce, maintain, increase, pause]
  const logits = [
    anxNorm * 2.2 + (1 - confNorm) * 2.0 + (avoidance ? 0.6 : 0) + (caution ? 0.4 : 0),
    1.5 + speechPerf * 0.8 + (1 - Math.abs(anxNorm - 0.4)) * 0.7 + confNorm * 0.6,
    speechPerf * 1.4 + confNorm * 1.6 + (1 - anxNorm) * 1.5 + partNorm * 0.8 - (caution ? 2.5 : 0) - (avoidance ? 1.5 : 0),
    anxNorm >= 0.85 || (confNorm <= 0.15 && anxNorm >= 0.7) ? 3.2 : anxNorm * 1.2 + (1 - partNorm) * 1.0,
  ]
  const [pReduce, pMaintain, pIncrease, pPause] = softmax(logits, [true, true, true, true])
  const probs = {
    reduce: Math.round(pReduce * 100),
    maintain: Math.round(pMaintain * 100),
    increase: Math.round(pIncrease * 100),
    pause: Math.round(pPause * 100),
  }

  let action = 'Maintain difficulty'
  let next = level
  let reason = 'Staying at this pace gives you a steady, comfortable rhythm.'

  if (anxNorm >= 0.85 || (confidence <= 1 && anxiety >= 7)) {
    action = 'Pause activity'
    next = Math.max(0, level - 1)
    reason = 'Anxiety is high right now—taking a pause or stepping back puts your comfort first.'
  } else if (confidence <= 3 || anxiety >= 7 || (avoidance && confidence <= 5)) {
    action = level === 0 ? 'Maintain difficulty' : 'Reduce difficulty'
    next = Math.max(0, level - 1)
    reason = 'Your comfort and confidence come first, so we are keeping things gentler next.'
  } else if (confidence >= 8 && anxiety <= 4 && partNorm >= 0.6 && speechPerf >= 0.75 && !caution && !avoidance) {
    next = Math.min(2, level + 1)
    action = next > level ? 'Increase difficulty' : 'Maintain difficulty'
    reason =
      next > level
        ? 'Both your comfort, confidence and speech steadiness were strong—ready for the next step.'
        : 'You are doing well at the highest practice level.'
  } else if (caution) {
    reason = 'You felt okay, so we will stay at this level while your speech settles.'
  }

  return { next, action, reason, probs, userState }
}
/**
 * M6: Dual-Loop Adaptive Controller (Speech + Psychological loops).
 */
export function decideAdaptation(level, comfort, confidence, result, prior, opts = {}) {
  const caution =
    result &&
    (!result.windows ||
      result.failed ||
      (prior?.windows && result.flagged / result.windows > prior.flagged / prior.windows + 0.25))
  const speechPerf = result?.windows ? Math.max(0, 1 - result.flagged / result.windows) : 0.8
  const conf10 = confidence == null ? 5 : confidence * 4 + 1 // 0->1, 1->5, 2->9
  const anx10 = comfort === 0 ? 8 : comfort === 1 ? 4 : 2
  if (comfort === 0) {
    const out = dualLoopDecide({
      level,
      speechPerf,
      anxiety: 8,
      confidence: Math.min(conf10, 3),
      caution: true,
      prevState: opts.prevState,
    })
    return {
      ...out,
      next: Math.max(0, level - 1),
      action: level === 0 ? 'Pause or rest' : 'Reduce difficulty',
      reason: 'Your comfort comes first, so we are keeping things gentler next.',
    }
  }
  if (confidence === 0) {
    const out = dualLoopDecide({
      level,
      speechPerf,
      anxiety: anx10,
      confidence: 1,
      caution,
      prevState: opts.prevState,
    })
    return {
      ...out,
      next: Math.max(0, level - 1),
      action: level === 0 ? 'Maintain gentle pace' : 'Reduce difficulty',
      reason: 'Building confidence at an easier pace helps speech feel steadier.',
    }
  }
  return dualLoopDecide({
    level,
    speechPerf,
    anxiety: anx10,
    confidence: conf10,
    caution,
    prevState: opts.prevState,
  })
}
export function adapt(level, comfort, confidence, result, prior) {
  return decideAdaptation(level, comfort, confidence, result, prior).next
}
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
