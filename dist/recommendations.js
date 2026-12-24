export const ENGINE_VERSION = 'conspee.rec.v1'
export const SPEECH_MODEL_VERSION = 'ansit.m1.f16'

const ROLE_NAMES = ['Student', 'Job seeker', 'Employed', 'Teacher', 'Other']
const DIFFICULTIES = ['Beginner', 'Intermediate', 'Advanced']
const SCENARIO_KEYS = [
  'one_to_one',
  'classroom',
  'interview',
  'public_speaking',
  'workplace',
  'online_communication',
]
const SCENARIO_LABELS = [
  'One-to-One',
  'Classroom',
  'Interview',
  'Public Speaking',
  'Workplace',
  'Online Communication',
]
const EVENT_META = [
  { idx: 0, key: 'prolongation', label: 'Prolonged sounds' },
  { idx: 1, key: 'block', label: 'Possible blocks' },
  { idx: 2, key: 'sound_repetition', label: 'Sound repetitions' },
  { idx: 3, key: 'word_repetition', label: 'Word repetitions' },
  { idx: 4, key: 'interjection', label: 'Interjections' },
]

const EXERCISE_LIBRARY = {
  sound_repetition: {
    area: 'Sound repetitions',
    recommendation: 'Practise short, familiar sentences at a pace that feels comfortable.',
    exercise_steps: [
      'Choose a familiar topic such as a hobby or daily routine.',
      'Start each sentence gently without rushing the first sound.',
      'Pause briefly between short phrases and repeat once if you wish.',
    ],
    suggested_duration_minutes: 3,
    practice_again: 'Try one short turn in your next practice session.',
    preferred_room: 0,
  },
  word_repetition: {
    area: 'Word repetitions',
    recommendation: 'Practise short conversational answers using one clear idea per sentence.',
    exercise_steps: [
      'Answer with one or two simple sentences first.',
      'Take a calm breath before starting your next thought.',
      'Repeat the same answer once more at a steady pace.',
    ],
    suggested_duration_minutes: 3,
    practice_again: 'Revisit a familiar topic tomorrow or when ready.',
    preferred_room: 0,
  },
  prolongation: {
    area: 'Prolonged sounds',
    recommendation: 'Practise unhurried phrasing with comfortable stops between ideas.',
    exercise_steps: [
      'Read or say a short answer split into 4–6 word phrases.',
      'Let each word transition smoothly without pushing or tensing.',
      'Stop and take a relaxed breath after each sentence.',
    ],
    suggested_duration_minutes: 4,
    practice_again: 'Use this warm-up before a longer practice room.',
    preferred_room: 0,
  },
  block: {
    area: 'Possible speech blocks',
    recommendation:
      'Practise in a comfortable setting without rushing. You can pause or restart whenever you wish. If this is a recurring concern, a speech-language professional can help you explore suitable strategies.',
    exercise_steps: [
      'Pause gently whenever a word feels stuck instead of forcing it out.',
      'Drop your shoulders, breathe naturally, and restart the phrase smoothly.',
      'Keep answers brief and self-paced in a low-pressure room.',
    ],
    suggested_duration_minutes: 3,
    practice_again: 'Repeat gently only when you feel comfortable doing so.',
    preferred_room: 0,
  },
  interjection: {
    area: 'Frequent interjections',
    recommendation: 'Organize your main point before speaking and allow short silent pauses.',
    exercise_steps: [
      'Think of two key points before starting your answer.',
      'Use a brief silent pause instead of filler sounds while thinking.',
      'Practise answering a familiar question in three concise sentences.',
    ],
    suggested_duration_minutes: 3,
    practice_again: 'Try this before your next interview or workplace turn.',
    preferred_room: 2,
  },
  speaking_anxiety: {
    area: 'Speaking anxiety',
    recommendation:
      'Start with a short, comfortable turn and gradually adjust listener count only when you feel ready.',
    exercise_steps: [
      'Begin with a simple introduction lasting 15–20 seconds.',
      'Take one slow exhale before answering each question.',
      'Keep the room at a comfortable difficulty before stepping up.',
    ],
    suggested_duration_minutes: 3,
    practice_again: 'Practise briefly in a calm setting before bigger rooms.',
    preferred_room: 0,
  },
  low_confidence: {
    area: 'Building confidence',
    recommendation: 'Focus on short, achievable speaking turns to build steady confidence.',
    exercise_steps: [
      'Pick a familiar question you already feel ready to answer.',
      'Finish one short response and note one thing that felt okay.',
      'Add one extra sentence only when it feels comfortable.',
    ],
    suggested_duration_minutes: 2,
    practice_again: 'Check in again after one short win today or tomorrow.',
    preferred_room: 0,
  },
  interview_readiness: {
    area: 'Interview communication',
    recommendation:
      'Practise short answers to familiar interview questions first using a simple structure: background, skills, and one example.',
    exercise_steps: [
      'Outline your introduction in three short points.',
      'Describe one project or experience in two to three sentences.',
      'Repeat once out loud at a calm, comfortable speed.',
    ],
    suggested_duration_minutes: 5,
    practice_again: 'Practise one interview prompt before adding follow-up questions.',
    preferred_room: 2,
  },
  public_speaking: {
    area: 'Public & classroom speaking',
    recommendation:
      'Start with a brief talk in front of fewer virtual listeners and increase only when you choose to.',
    exercise_steps: [
      'Pick a topic you enjoy and know well.',
      'Open with one clear sentence and pause briefly.',
      'Finish with a simple takeaway line.',
    ],
    suggested_duration_minutes: 4,
    practice_again: 'Repeat the same topic with a comfortable audience size.',
    preferred_room: 1,
  },
  insufficient_audio: {
    area: 'Recording clarity',
    recommendation:
      'Your recording was too brief or quiet for reliable clip scoring. You can try again in a quieter space or continue with self-paced practice.',
    exercise_steps: [
      'Move closer to the microphone in a quiet room.',
      'Speak comfortably for at least 6–10 seconds.',
      'Check the recording meter before finishing.',
    ],
    suggested_duration_minutes: 2,
    practice_again: 'Try another short speech check whenever ready.',
    preferred_room: 0,
  },
}

/**
 * Extract only metrics actually produced by ConSpee's speech model and VAD.
 * Never invents WPM, %SS, word-level timestamps, or clinical severity.
 */
export function mapSpeechObservations(stats) {
  if (!stats || typeof stats !== 'object') {
    return {
      status: 'self_report_only',
      has_usable_audio: false,
      duration_seconds: null,
      clips_scored: 0,
      flagged_clips: null,
      internal_pause_seconds: null,
      pause_count: null,
      events: [],
      uncertainty: 'No audio recording was scored for this session. Recommendations use self-reported context only.',
    }
  }
  const seconds = typeof stats.seconds === 'number' ? +stats.seconds.toFixed(1) : null
  const windows = typeof stats.windows === 'number' ? stats.windows : 0
  if (stats.failed || windows < 1 || (seconds != null && seconds < 3)) {
    return {
      status: 'insufficient_audio',
      has_usable_audio: false,
      duration_seconds: seconds,
      clips_scored: windows,
      flagged_clips: null,
      internal_pause_seconds: typeof stats.quiet === 'number' ? +stats.quiet.toFixed(1) : null,
      pause_count: typeof stats.gaps === 'number' ? stats.gaps : null,
      events: [],
      uncertainty: 'Recording did not contain enough clear 3-second clips for reliable model analysis.',
    }
  }
  const counts = Array.isArray(stats.counts) ? stats.counts : [0, 0, 0, 0, 0]
  const events = EVENT_META.map((m) => ({
    category: m.key,
    label: m.label,
    clips: Math.max(0, Number(counts[m.idx]) || 0),
    model_version: SPEECH_MODEL_VERSION,
  })).filter((e) => e.clips > 0)

  return {
    status: 'completed',
    has_usable_audio: true,
    duration_seconds: seconds,
    clips_scored: windows,
    flagged_clips: typeof stats.flagged === 'number' ? stats.flagged : null,
    internal_pause_seconds: typeof stats.quiet === 'number' ? +stats.quiet.toFixed(1) : null,
    pause_count: typeof stats.gaps === 'number' ? stats.gaps : null,
    events,
    uncertainty:
      'Clip-level model predictions (3-second windows). Internal pauses are preserved and are not automatically classified as blocks. Not a clinical diagnosis.',
  }
}

export function buildStrengths({ entry, obs, profile }) {
  const strengths = []
  if (entry?.completed !== false) {
    strengths.push('Completed the practice session.')
  }
  if (entry?.prompt) {
    strengths.push('Answered the selected speaking prompt.')
  }
  if (obs?.has_usable_audio && obs.events.length === 0) {
    strengths.push('No stuttering-event patterns were flagged across the scored clips.')
  } else if (entry?.anxiety != null && entry.anxiety >= 6) {
    strengths.push('Continued practising even while feeling noticeable speaking anxiety.')
  } else if (entry?.confidence10 != null && entry.confidence10 >= 6) {
    strengths.push(`Reported steady speaking confidence (${entry.confidence10}/10).`)
  } else if (profile?.check && entry?.participate === 'yes') {
    strengths.push('Met your participation goal for this turn.')
  } else if (obs?.duration_seconds != null && obs.duration_seconds >= 6) {
    strengths.push(`Recorded ${obs.duration_seconds} seconds of speaking practice.`)
  }
  return strengths.slice(0, 3)
}

export function prioritizeImprovementAreas({ obs, entry, profile, history }) {
  const candidates = []
  const anxiety = entry?.anxiety ?? profile?.check?.scenario_anxiety?.[SCENARIO_LABELS[entry?.room ?? 0]] ?? null
  const conf10 = entry?.confidence10 ?? (entry?.confidence != null ? Math.round(entry.confidence * 2.5 + 2.5) : null)
  const roleIdx = profile?.role ?? null
  const goalIdx = profile?.goal ?? null

  if (obs.status === 'insufficient_audio') {
    const lib = EXERCISE_LIBRARY.insufficient_audio
    candidates.push({
      priority: 100,
      category: 'insufficient_audio',
      area: lib.area,
      evidence_source: 'recording_quality',
      observation: obs.uncertainty,
      why_selected: 'Too few clear 3-second clips were available to evaluate speech events.',
      uncertainty: 'No model event labels were assigned.',
      recommendation: lib.recommendation,
      exercise_steps: lib.exercise_steps,
      suggested_duration_minutes: lib.suggested_duration_minutes,
      practice_again: lib.practice_again,
      preferred_room: lib.preferred_room,
    })
  }

  for (const ev of obs.events) {
    const lib = EXERCISE_LIBRARY[ev.category]
    if (!lib) continue
    const ratio = obs.clips_scored > 0 ? ev.clips / obs.clips_scored : 0
    const uncertainty =
      ev.category === 'block'
        ? 'Possible block flagged from acoustic context. Internal silence alone is not treated as a block. Not a clinical diagnosis.'
        : ev.clips <= 1 && obs.clips_scored >= 2
          ? 'Single clip prediction — may be a natural disfluency or model uncertainty. Not a clinical diagnosis.'
          : 'Model prediction across 3-second clips; not a clinical diagnosis.'
    candidates.push({
      priority: (ev.category === 'block' ? 92 : ev.category === 'interjection' ? 68 : 85) + Math.round(ratio * 20),
      category: ev.category,
      area: lib.area,
      evidence_source: 'speech_model',
      observation: `Detected ${ev.clips} ${ev.clips === 1 ? 'clip' : 'clips'} with ${ev.label.toLowerCase()} (of ${obs.clips_scored} scored).`,
      why_selected: `Flagged by the ${SPEECH_MODEL_VERSION} speech model in this session.`,
      uncertainty,
      recommendation: lib.recommendation,
      exercise_steps: lib.exercise_steps,
      suggested_duration_minutes: lib.suggested_duration_minutes,
      practice_again: lib.practice_again,
      preferred_room: lib.preferred_room,
    })
  }

  if (anxiety != null && anxiety >= 6) {
    const lib = EXERCISE_LIBRARY.speaking_anxiety
    candidates.push({
      priority: 82 + Math.min(10, anxiety),
      category: 'speaking_anxiety',
      area: lib.area,
      evidence_source: 'self_report',
      observation: `You reported elevated speaking anxiety (${anxiety}/10).`,
      why_selected: 'Self-reported comfort helps guide a gentle, supportive pace.',
      uncertainty: 'Based on your self-rating, not a psychological diagnosis.',
      recommendation: lib.recommendation,
      exercise_steps: lib.exercise_steps,
      suggested_duration_minutes: lib.suggested_duration_minutes,
      practice_again: lib.practice_again,
      preferred_room: entry?.room != null ? entry.room : lib.preferred_room,
    })
  }

  if (conf10 != null && conf10 <= 4) {
    const lib = EXERCISE_LIBRARY.low_confidence
    candidates.push({
      priority: 76,
      category: 'low_confidence',
      area: lib.area,
      evidence_source: 'self_report',
      observation: `You reported lower speaking confidence (${conf10}/10).`,
      why_selected: 'Building confidence with short, familiar prompts supports steady progress.',
      uncertainty: 'Based on your self-rating.',
      recommendation: lib.recommendation,
      exercise_steps: lib.exercise_steps,
      suggested_duration_minutes: lib.suggested_duration_minutes,
      practice_again: lib.practice_again,
      preferred_room: 0,
    })
  }

  if ((roleIdx === 1 || goalIdx === 2 || entry?.room === 2) && (candidates.length < 3)) {
    const lib = EXERCISE_LIBRARY.interview_readiness
    candidates.push({
      priority: roleIdx === 1 || goalIdx === 2 ? 70 : 52,
      category: 'interview_readiness',
      area: lib.area,
      evidence_source: 'user_context',
      observation:
        roleIdx === 1
          ? 'Your profile indicates job-interview communication is a current focus.'
          : 'You are practising interview-style responses.',
      why_selected: 'Tailored to your profession, goals, and selected scenario.',
      uncertainty: 'Context-based practice suggestion.',
      recommendation: lib.recommendation,
      exercise_steps: lib.exercise_steps,
      suggested_duration_minutes: lib.suggested_duration_minutes,
      practice_again: lib.practice_again,
      preferred_room: 2,
    })
  }

  if ((roleIdx === 0 || goalIdx === 1 || goalIdx === 3 || entry?.room === 1 || entry?.room === 3) && (candidates.length < 3)) {
    const lib = EXERCISE_LIBRARY.public_speaking
    candidates.push({
      priority: goalIdx === 1 || goalIdx === 3 ? 69 : 50,
      category: 'public_speaking',
      area: lib.area,
      evidence_source: 'user_context',
      observation:
        roleIdx === 0
          ? 'Your profile includes classroom or group speaking practice.'
          : 'Gradual group practice fits your selected speaking goals.',
      why_selected: 'Tailored to your stated goal and scenario.',
      uncertainty: 'Context-based practice suggestion.',
      recommendation: lib.recommendation,
      exercise_steps: lib.exercise_steps,
      suggested_duration_minutes: lib.suggested_duration_minutes,
      practice_again: lib.practice_again,
      preferred_room: entry?.room === 3 ? 3 : 1,
    })
  }

  // Deduplicate by category and sort highest priority first
  const seen = new Set()
  const chosen = []
  for (const c of candidates.sort((a, b) => b.priority - a.priority)) {
    if (seen.has(c.category)) continue
    seen.add(c.category)
    const { priority, preferred_room, ...clean } = c
    chosen.push({ ...clean, _preferred_room: preferred_room })
    if (chosen.length >= 3) break
  }

  // If the recording was clean with no anxiety/low-confidence flags, avoid inventing problems
  if (!chosen.length && Array.isArray(history) && history.length === 0) {
    return []
  }
  return chosen
}

export function selectNextScenario({ entry, improvementAreas, rankedRooms, adaptResult, previewQuestion }) {
  const paused = Boolean(adaptResult?.paused)
  const diffIdx = Math.max(0, Math.min(2, Number(adaptResult?.next ?? entry?.next ?? entry?.level ?? 0)))
  const currentRoomIdx = entry?.room ?? null
  const primaryArea = improvementAreas[0]

  let roomIdx = currentRoomIdx ?? rankedRooms?.[0]?.i ?? 0
  let reason = adaptResult?.reason || 'Matched to your current comfort and goals.'

  if (paused) {
    reason = 'You chose to pause or take a gentler break. Come back whenever you feel ready.'
  } else if (currentRoomIdx == null) {
    if (primaryArea && typeof primaryArea._preferred_room === 'number') {
      roomIdx = primaryArea._preferred_room
      reason = `Recommended to practise ${primaryArea.area.toLowerCase()} in a comfortable setting.`
    } else if (rankedRooms?.[0]) {
      roomIdx = rankedRooms[0].i
      reason = `Highest match (${rankedRooms[0].pct}%) for your profile and goals.`
    }
  } else if (primaryArea?.category === 'speaking_anxiety' || primaryArea?.category === 'block') {
    if (diffIdx === 0) {
      roomIdx = 0
      reason = 'Starting in a calm one-to-one setting keeps pressure low while you practise.'
    }
  }

  return {
    index: roomIdx,
    name: SCENARIO_KEYS[roomIdx] || 'one_to_one',
    label: SCENARIO_LABELS[roomIdx] || 'One-to-One',
    difficulty: (DIFFICULTIES[diffIdx] || 'Beginner').toLowerCase(),
    difficulty_index: diffIdx,
    difficulty_label: DIFFICULTIES[diffIdx] || 'Beginner',
    paused,
    reason,
    question: previewQuestion?.text || null,
  }
}

export function compareProgress({ entry, history }) {
  const prior = (Array.isArray(history) ? history : []).filter((s) => s !== entry && s.at !== entry?.at)
  const priorWithAudio = prior.filter((s) => s.stats?.windows && !s.stats.failed)
  const currentHasAudio = Boolean(entry?.stats?.windows && !entry.stats.failed)

  if (prior.length < 1) {
    return {
      comparable: false,
      prior_sessions: 0,
      message: 'Complete more practice sessions to see how your speaking experience changes over time.',
    }
  }

  const prev = prior[0]
  const curFlagPct = currentHasAudio ? Math.round((100 * entry.stats.flagged) / entry.stats.windows) : null
  const prevFlagPct =
    priorWithAudio.length > 0
      ? Math.round((100 * priorWithAudio[0].stats.flagged) / priorWithAudio[0].stats.windows)
      : null

  const curConf = entry?.confidence10 ?? null
  const prevConf = prev?.confidence10 ?? null
  const curAnx = entry?.anxiety ?? null
  const prevAnx = prev?.anxiety ?? null

  const parts = []
  if (curFlagPct != null && prevFlagPct != null) {
    const delta = curFlagPct - prevFlagPct
    parts.push(`Flagged clips: ${prevFlagPct}% → ${curFlagPct}% (${delta > 0 ? '+' : ''}${delta} pp).`)
  }
  if (curConf != null && prevConf != null) {
    const delta = curConf - prevConf
    parts.push(`Confidence: ${prevConf}/10 → ${curConf}/10 (${delta > 0 ? '+' : ''}${delta}).`)
  }
  if (curAnx != null && prevAnx != null) {
    const delta = curAnx - prevAnx
    parts.push(`Anxiety: ${prevAnx}/10 → ${curAnx}/10 (${delta > 0 ? '+' : ''}${delta}).`)
  }

  return {
    comparable: true,
    prior_sessions: prior.length,
    current_flagged_pct: curFlagPct,
    previous_flagged_pct: prevFlagPct,
    current_confidence: curConf,
    previous_confidence: prevConf,
    current_anxiety: curAnx,
    previous_anxiety: prevAnx,
    message:
      parts.length > 0
        ? parts.join(' ')
        : `You have ${prior.length + 1} recorded sessions. Keep logging comfort and speech checks to compare trends.`,
  }
}

export function validateRecommendation(rec) {
  if (!rec || typeof rec !== 'object') throw new Error('Recommendation must be an object.')
  if (!rec.session_id || !rec.engine_version) throw new Error('Missing recommendation metadata.')
  if (!['completed', 'self_report_only', 'insufficient_audio'].includes(rec.analysis_status)) {
    throw new Error('Invalid analysis_status.')
  }
  if (!Array.isArray(rec.strengths) || !Array.isArray(rec.improvement_areas)) {
    throw new Error('Strengths and improvement_areas must be arrays.')
  }
  if (!rec.next_scenario || typeof rec.next_scenario.name !== 'string') {
    throw new Error('Missing next_scenario.')
  }
  return rec
}

export function generateRecommendation({
  entry,
  profile,
  history = [],
  rankedRooms = [],
  adaptResult = null,
  previewQuestion = null,
}) {
  const obs = mapSpeechObservations(entry?.stats)
  const strengths = buildStrengths({ entry, obs, profile })
  const rawAreas = prioritizeImprovementAreas({ obs, entry, profile, history })
  const next_scenario = selectNextScenario({
    entry,
    improvementAreas: rawAreas,
    rankedRooms,
    adaptResult,
    previewQuestion,
  })
  const improvement_areas = rawAreas.map(({ _preferred_room, ...rest }) => rest)
  const progress_comparison = compareProgress({ entry, history })

  const sessionId = entry?.client_id || `turn-${entry?.at || Date.now()}`
  const rec = {
    recommendation_id: `rec-${sessionId}`,
    session_id: sessionId,
    engine_version: ENGINE_VERSION,
    speech_model_version: SPEECH_MODEL_VERSION,
    analysis_status: obs.status,
    speech_observations: obs.events,
    session_summary: {
      scenario: entry?.room != null ? SCENARIO_LABELS[entry.room] : 'Speech check',
      difficulty: DIFFICULTIES[entry?.level ?? 0] || 'Beginner',
      duration_seconds: obs.duration_seconds,
      clips_scored: obs.clips_scored,
      internal_pause_seconds: obs.internal_pause_seconds,
      question: entry?.prompt || null,
      date: entry?.at || Date.now(),
    },
    strengths,
    improvement_areas,
    next_scenario,
    progress_comparison,
    user_feedback: {
      anxiety_rating: entry?.anxiety ?? null,
      confidence_rating: entry?.confidence10 ?? null,
      comfort_rating: entry?.comfort ?? null,
    },
    user_context: {
      profession: profile?.role != null ? ROLE_NAMES[profile.role] || null : null,
      goal: profile?.goal != null ? SCENARIO_LABELS[profile.goal] || null : null,
    },
    created_at: new Date().toISOString(),
  }

  rec.speech_summary = buildSpeechSummary(rec)
  return validateRecommendation(rec)
}

function buildSpeechSummary(rec) {
  const parts = []
  if (rec.strengths.length) {
    parts.push('What went well: ' + rec.strengths.join(' '))
  }
  if (rec.improvement_areas.length) {
    const first = rec.improvement_areas[0]
    parts.push(`Area to practise: ${first.area}. ${first.recommendation}`)
  } else if (rec.analysis_status === 'completed') {
    parts.push('No specific speech-event issues were flagged in this recording. Keep practising at your own pace.')
  }
  if (!rec.next_scenario.paused) {
    parts.push(
      `Recommended next practice: ${rec.next_scenario.label} at ${rec.next_scenario.difficulty_label} difficulty.` +
        (rec.next_scenario.question ? ` Next question: ${rec.next_scenario.question}` : ''),
    )
  }
  return parts.join(' ')
}

export function recommendationXrText(rec) {
  const lines = []
  if (rec.strengths.length) {
    lines.push('Strengths: ' + rec.strengths.slice(0, 2).join(' · '))
  }
  if (rec.improvement_areas.length) {
    const top = rec.improvement_areas[0]
    lines.push(`Focus: ${top.area} — ${top.recommendation}`)
  } else if (rec.analysis_status === 'completed') {
    lines.push('Clean clip score — keep practising at your comfortable pace.')
  }
  lines.push(`Next: ${rec.next_scenario.label} (${rec.next_scenario.difficulty_label}). ${rec.progress_comparison.message}`)
  return lines.join(' ')
}

export function recommendationReportHtml(rec, esc) {
  const s = rec.session_summary
  const obsLine =
    rec.analysis_status === 'completed'
      ? `${s.clips_scored} clips scored · ${s.duration_seconds ?? 0}s${s.internal_pause_seconds != null ? ` · ${s.internal_pause_seconds}s internal pauses` : ''}`
      : rec.analysis_status === 'insufficient_audio'
        ? 'Insufficient audio for reliable clip scoring'
        : 'Self-reported session (no audio scored)'

  const strengthsHtml = rec.strengths.length
    ? `<ul>${rec.strengths.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>`
    : '<p>Session logged.</p>'

  const areasHtml = rec.improvement_areas.length
    ? rec.improvement_areas
        .map(
          (a) => `<article class="recCard">
            <div class="recBadge">${esc(a.evidence_source.replace('_', ' '))}</div>
            <h4>${esc(a.area)}</h4>
            <p><strong>Why suggested:</strong> ${esc(a.observation)}</p>
            <p><strong>How to improve:</strong> ${esc(a.recommendation)}</p>
            <ol>${a.exercise_steps.map((st) => `<li>${esc(st)}</li>`).join('')}</ol>
            <small>${esc(a.suggested_duration_minutes)} min · ${esc(a.practice_again)} · ${esc(a.uncertainty)}</small>
          </article>`,
        )
        .join('')
    : '<p class="tip">No specific speech-event issues were flagged in this recording. You can continue practising any scenario at your own pace.</p>'

  return `<div class="recReport">
    <section class="recSection recSummary">
      <h3>Session summary</h3>
      <p>${esc(s.scenario)} · ${esc(s.difficulty)} · ${esc(obsLine)}</p>
    </section>
    <section class="recSection recStrengths">
      <h3>Your strengths</h3>
      ${strengthsHtml}
    </section>
    <section class="recSection">
      <h3>Areas to practise</h3>
      <div class="recGrid">${areasHtml}</div>
    </section>
    <section class="recSection recNext">
      <h3>Recommended next scenario</h3>
      <p><strong>${esc(rec.next_scenario.label)}</strong> · ${esc(rec.next_scenario.difficulty_label)}</p>
      <p>${esc(rec.next_scenario.reason)}</p>
      ${rec.next_scenario.question ? `<div class="followup"><small>Next question · ${esc(rec.next_scenario.difficulty_label)}</small><strong>${esc(rec.next_scenario.question)}</strong></div>` : ''}
    </section>
    <section class="recSection recProgress">
      <h3>Your progress</h3>
      <p>${esc(rec.progress_comparison.message)}</p>
    </section>
  </div>`
}
