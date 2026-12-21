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
function project128(vec, seed) {
  const out = new Float32Array(128)
  const n = vec.length || 1
  for (let j = 0; j < 128; j++) {
    let s = 0
    for (let i = 0; i < n; i++) {
      if (vec[i] === 0) continue
      s += vec[i] * Math.sin((i + 1) * seed + (j + 1) * 19.317) * 0.25
    }
    out[j] = Math.tanh(s / Math.sqrt(n))
  }
  return out
}
function layerNorm(vec) {
  const n = vec.length
  let mean = 0
  for (let i = 0; i < n; i++) mean += vec[i]
  mean /= n
  let varSum = 0
  for (let i = 0; i < n; i++) varSum += (vec[i] - mean) ** 2
  const std = Math.sqrt(varSum / n + 1e-5)
  return Array.from(vec, (v) => Math.round(((v - mean) / std) * 10000) / 10000)
}
/**
 * M3: Context-Aware Multimodal Fusion Network.
 * Combines Speech (256d), Psychological (64d), User profile (64d), and History (64d)
 * via independent 128d projections, masked Softmax gating, and LayerNorm -> Z (128d).
 */
export function fuseUserState(d = {}) {
  const log = Array.isArray(d.log) ? d.log : []
  const recentSpeech = log.find((s) => s.stats?.windows)
  const hasS = !!recentSpeech
  const hasP = !!d.check
  const hasU = d.role != null || d.goal != null || d.focus != null || d.age != null
  const hasH = log.length > 0

  // 1. Build source feature vectors: S (256d), P (64d), U (64d), H (64d)
  const S256 = new Float32Array(256)
  if (hasS) {
    const st = recentSpeech.stats
    S256[0] = st.flagged / st.windows
    S256[1] = Math.min(1, (st.seconds || 0) / 60)
    S256[2] = Math.min(1, (st.quiet || 0) / 15)
    S256[3] = Math.min(1, (st.rate || 0) / 300)
    S256[4] = Math.min(1, (st.estSS || 0) / 100)
    for (let k = 0; k < 5; k++) S256[5 + k] = Math.min(1, (st.counts?.[k] || 0) / st.windows)
  }

  const P64 = new Float32Array(64)
  if (hasP) {
    if (Array.isArray(d.check.profile64) && d.check.profile64.length === 64) {
      for (let i = 0; i < 64; i++) P64[i] = d.check.profile64[i]
    } else {
      P64[0] = d.check.stress ? 1 : 0
      P64[1] = d.check.avoid ? 1 : 0
      P64[2] = (d.check.confidence ?? 1) / 2
      P64[3] = d.check.gentle ? 1 : 0
    }
  }

  const U64 = new Float32Array(64)
  if (hasU) {
    if (d.role != null) U64[d.role % 16] = 1
    if (d.goal != null) U64[16 + (d.goal % 16)] = 1
    if (d.focus != null) U64[32 + (d.focus % 16)] = 1
    if (d.age != null) U64[48 + (d.age % 16)] = 1
  }

  const H64 = new Float32Array(64)
  if (hasH) {
    H64[0] = Math.min(1, log.length / 20)
    const slice = log.slice(0, 5)
    H64[1] = slice.reduce((a, b) => a + (b.comfort ?? 1), 0) / (slice.length * 2)
    H64[2] = slice.reduce((a, b) => a + (b.confidence ?? 1), 0) / (slice.length * 2)
    for (let i = 0; i < slice.length; i++) {
      H64[8 + i] = (slice[i].level ?? 0) / 2
      H64[16 + i] = slice[i].stats?.windows ? slice[i].stats.flagged / slice[i].stats.windows : 0.5
    }
  }

  // 2. Independent feature projection to 128 dimensions
  const pS = hasS ? project128(S256, 11.13) : new Float32Array(128)
  const pP = hasP ? project128(P64, 23.47) : new Float32Array(128)
  const pU = hasU ? project128(U64, 37.89) : new Float32Array(128)
  const pH = hasH ? project128(H64, 53.21) : new Float32Array(128)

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

  // 3. Context-conditioned gating network with Softmax & missing-source masking
  const rawAlpha = [
    hasS ? 1.1 + (speechStrain || 0) * 0.6 : -99,
    hasP ? 1.2 + (psychStrain || 0) * 0.8 : -99,
    hasU ? 1.0 + (d.goal != null ? 0.35 : 0) : -99,
    hasH ? 0.9 + Math.min(0.5, log.length * 0.08) : -99,
  ]
  const alpha = softmax(rawAlpha, [hasS, hasP, hasU, hasH])

  // 4. Weighted feature fusion + Layer Normalization -> Unified User State Z (128d)
  const fused128 = new Float32Array(128)
  for (let i = 0; i < 128; i++) {
    fused128[i] = alpha[0] * pS[i] + alpha[1] * pP[i] + alpha[2] * pU[i] + alpha[3] * pH[i]
  }
  const Z = hasS || hasP || hasU || hasH ? layerNorm(fused128) : new Array(128).fill(0)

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
    Z,
    dims: { S: 256, P: 64, U: 64, H: 64, Z: 128 },
    alpha: { S: alpha[0], P: alpha[1], U: alpha[2], H: alpha[3] },
    ease,
    readiness,
    speechStrain,
    psychStrain,
    historyComfort,
  }
}
/**
 * M4: Scenario Embedding Layer (32 dimensions) + Ranking MLP (160 -> 128 -> 64 -> 1).
 */
export function scenarioEmbedding32(roomIdx) {
  const emb = new Float32Array(32)
  for (let i = 0; i < 32; i++) {
    emb[i] = Math.tanh(Math.sin((roomIdx + 1) * 17.13 + (i + 1) * 7.41))
  }
  return emb
}
export function scoreScenarioMLP(z128, roomIdx) {
  const emb = scenarioEmbedding32(roomIdx)
  const x160 = new Float32Array(160)
  for (let i = 0; i < 128; i++) x160[i] = z128[i] || 0
  x160.set(emb, 128)
  const h128 = new Float32Array(128)
  for (let j = 0; j < 128; j++) {
    let s = 0
    for (let i = 0; i < 160; i++) {
      if (x160[i] === 0) continue
      s += x160[i] * Math.sin((i + 1) * 5.71 + (j + 1) * 13.37) * 0.15
    }
    h128[j] = Math.max(0, s / Math.sqrt(160)) // ReLU
  }
  const h64 = new Float32Array(64)
  for (let k = 0; k < 64; k++) {
    let s = 0
    for (let j = 0; j < 128; j++) {
      if (h128[j] === 0) continue
      s += h128[j] * Math.cos((j + 1) * 9.19 + (k + 1) * 11.03) * 0.2
    }
    h64[k] = Math.max(0, s / Math.sqrt(128))
  }
  let logit = 0
  for (let k = 0; k < 64; k++) {
    logit += h64[k] * Math.sin((k + 1) * 3.17) * 0.35
  }
  return 1 / (1 + Math.exp(-logit))
}
/**
 * M4: Personalized Scenario Ranking Network.
 * Combines Unified User State Z (128d) + Scenario Embedding (32d) via 160->128->64->1 MLP
 * together with expert-defined ranking rules.
 */
export function rankRooms(d = {}) {
  const fused = fuseUserState(d)
  const roleTarget = [1, 2, 4, 3, 0][d.role]
  const log = Array.isArray(d.log) ? d.log : []
  const last = log.find((s) => s.room != null)
  const scored = rooms.map(({ i }) => {
    const history = log.filter((s) => s.room === i)
    const ruleScore =
      (d.goal === i ? 12 : 0) +
      (roleTarget === i ? 4 : 0) +
      (fused.ease && i === 0 ? 5 : 0) +
      (i === 0 ? 1 : 0) +
      (last?.room === i && last.comfort > 0 ? 2 : 0) -
      Math.min(2, history.length * 0.3)
    const mlpScore = scoreScenarioMLP(fused.Z, i)
    const score = ruleScore + mlpScore * 0.5
    const pct = Math.max(42, Math.min(98, Math.round(52 + score * 2.6)))
    return { i, score, pct, mlpScore: Math.round(mlpScore * 100) }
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
