import { COLLECTIONS } from './db.mjs'
import { freshUserData, sanitizeUserData } from './security.mjs'

export const SCENARIOS = [
  'One-to-One',
  'Classroom',
  'Interview',
  'Public Speaking',
  'Workplace',
  'Online Communication',
]

const ROLES = ['Student', 'Job seeker', 'Employed', 'Teacher', 'Other']
const AGE_GROUPS = ['Under 18', '18–29', '30–49', '50 or older']
const DIFFICULTIES = ['Beginner', 'Intermediate', 'Advanced']
const EVENT_NAMES = ['Prolongation', 'Block', 'Sound repetition', 'Word repetition', 'Interjection']
const QUERY_OPTS = { maxTimeMS: 5000 }

function computeProgressDoc(userId, log, now) {
  const recent = log.slice(0, 6).reverse()
  const scenarioStats = {}
  for (const s of log) {
    const sc = s.room != null ? SCENARIOS[s.room] || 'One-to-One' : 'Speech check'
    if (!scenarioStats[sc]) scenarioStats[sc] = { total: 0, completed: 0, duration: 0 }
    scenarioStats[sc].total++
    if (s.completed) scenarioStats[sc].completed++
    scenarioStats[sc].duration += Math.round(s.stats?.seconds || 0)
  }
  return {
    user_id: userId,
    total_sessions: log.length,
    completed_sessions: log.filter((r) => r.completed === true).length,
    total_practice_duration: Math.round(log.reduce((a, b) => a + (b.stats?.seconds || 0), 0)),
    scenario_statistics: scenarioStats,
    speech_trends: recent.map((r) =>
      r.stats?.windows && !r.stats.failed ? Math.round((100 * r.stats.flagged) / r.stats.windows) : null,
    ),
    anxiety_trends: recent.map((r) => r.anxiety ?? null),
    confidence_trends: recent.map((r) => r.confidence10 ?? null),
    updated_at: now,
  }
}

/**
 * Persist user data across all 8 MongoDB Atlas collections idempotently,
 * keeping existing backward-compatible user.data snapshot in sync.
 */
export async function syncUserCollections(db, userId, rawData, opts = {}) {
  const clean = sanitizeUserData(rawData)
  const now = new Date()
  const clientUpdatedAt = new Date(clean.updatedAt || Date.now())

  // Conflict check: never silently overwrite newer profile/preferences unless forced (e.g., clear)
  if (!opts.force) {
    const existingPref = await db
      .collection('user_preferences')
      .findOne({ user_id: userId }, { projection: { updated_at: 1 }, ...QUERY_OPTS })
    if (existingPref?.updated_at && existingPref.updated_at > clientUpdatedAt && !clean.log.length) {
      return { conflict: true, skippedProfile: true, savedAt: existingPref.updated_at }
    }
  }

  // 1. user_profiles
  await db.collection('user_profiles').updateOne(
    { user_id: userId },
    {
      $set: {
        user_id: userId,
        age_group: clean.age != null ? AGE_GROUPS[clean.age] || null : null,
        profession: clean.role != null ? ROLES[clean.role] || null : null,
        communication_goals: clean.goal != null ? [SCENARIOS[clean.goal] || 'One-to-One'] : [],
        speech_history: {
          focus_index: clean.focus,
          session_count: clean.log.length,
        },
        preferred_scenarios: clean.goal != null ? [SCENARIOS[clean.goal] || 'One-to-One'] : [],
        preferred_difficulty: DIFFICULTIES[clean.log[0]?.next ?? 0] || 'Beginner',
        updated_at: now,
      },
      $setOnInsert: { created_at: now },
    },
    { upsert: true },
  )

  // 2. user_preferences (synced between WebXR & PWA)
  await db.collection('user_preferences').updateOne(
    { user_id: userId },
    {
      $set: {
        user_id: userId,
        language: 'en',
        preferred_voice: 'default',
        speech_speed: 0.88,
        avatar_preference: 'default',
        graphics_quality: 'balanced',
        accessibility_settings: { voice_guide: clean.auto, larger_text: clean.large },
        notification_preferences: { sync_notices: true },
        updated_at: now,
      },
    },
    { upsert: true },
  )

  // 3. psychological_assessments (if check-in present)
  if (clean.check) {
    const completedAt = new Date(clean.check.date || Date.now())
    const clientId = `check-${clean.check.date || completedAt.getTime()}`
    await db.collection('psychological_assessments').updateOne(
      { user_id: userId, client_id: clientId },
      {
        $setOnInsert: {
          user_id: userId,
          client_id: clientId,
          assessment_type: clean.check.domains ? 'BAB-CheckIn' : 'Quick-CheckIn',
          questionnaire_version: 'ansit.m2.v1',
          responses: {
            stress: clean.check.stress ?? null,
            avoid: clean.check.avoid ?? null,
            goal: clean.check.goal ?? null,
          },
          anxiety_rating: clean.check.scenario_anxiety || null,
          confidence_rating: clean.check.confidence ?? null,
          avoidance_indicators: clean.check.avoid ?? null,
          participation_rating: clean.check.ratings?.participation ?? null,
          scoring_details: {
            domains: clean.check.domains || null,
            bab: clean.check.bab || null,
            gentle: Boolean(clean.check.gentle),
          },
          completed_at: completedAt,
        },
      },
      { upsert: true },
    )
  }

  // 4, 5, 6. speech_assessments, practice_sessions, conversation_sessions (idempotent by client_id)
  for (const entry of clean.log.slice(0, 50)) {
    const atMs = Number(entry.at || Date.now())
    const clientId = entry.client_id || `turn-${atMs}`
    const completedAt = new Date(atMs)
    const scenario = entry.room != null ? SCENARIOS[entry.room] || 'One-to-One' : 'Speech check'
    const difficulty = DIFFICULTIES[entry.level ?? 0] || 'Beginner'
    let speechId = null

    if (entry.stats) {
      const counts = entry.stats.counts || [0, 0, 0, 0, 0]
      const predictedEvents = EVENT_NAMES.map((name, i) => ({ event: name, clips: counts[i] || 0 })).filter(
        (x) => x.clips > 0,
      )
      await db.collection('speech_assessments').updateOne(
        { user_id: userId, client_id: `speech-${clientId}` },
        {
          $setOnInsert: {
            user_id: userId,
            client_id: `speech-${clientId}`,
            model_name: 'EAF-StutterNet+ReTrace',
            model_version: 'ansit.m1.f16',
            duration_seconds: entry.stats.seconds || 0,
            predicted_events: predictedEvents,
            classification_confidences: null,
            supported_fluency_metrics: {
              windows: entry.stats.windows || 0,
              flagged_clips: entry.stats.flagged || 0,
              quiet_seconds: entry.stats.quiet || 0,
              gaps: entry.stats.gaps || 0,
              syllables_est: entry.stats.syllables || 0,
              rate_est: entry.stats.rate || 0,
              est_ss: entry.stats.estSS || 0,
            },
            created_at: completedAt,
          },
        },
        { upsert: true },
      )
      speechId = `speech-${clientId}`
    }

    await db.collection('practice_sessions').updateOne(
      { user_id: userId, client_id: clientId },
      {
        $setOnInsert: {
          user_id: userId,
          client_id: clientId,
          scenario,
          difficulty,
          questions_presented: entry.prompt ? [entry.prompt] : [],
          session_duration: Math.round(entry.stats?.seconds || 0),
          speech_assessment_ids: speechId ? [speechId] : [],
          anxiety_before: entry.stress ? 7 : null,
          anxiety_after: entry.anxiety ?? null,
          confidence_before: null,
          confidence_after: entry.confidence10 ?? entry.confidence ?? null,
          completion_status:
            entry.completed === true ? 'completed' : entry.completed === false ? 'in_progress' : 'saved',
          started_at: completedAt,
          completed_at: completedAt,
        },
      },
      { upsert: true },
    )

    if (entry.prompt) {
      await db.collection('conversation_sessions').updateOne(
        { user_id: userId, client_id: `conv-${clientId}` },
        {
          $setOnInsert: {
            user_id: userId,
            client_id: `conv-${clientId}`,
            practice_session_id: clientId,
            scenario,
            difficulty,
            conversation_mode: 'guided-practice',
            questions_generated: [entry.prompt],
            session_metadata: {
              topic_id: entry.topic ?? 0,
              action: entry.action || null,
            },
            created_at: completedAt,
            updated_at: completedAt,
          },
        },
        { upsert: true },
      )
    }

    if (entry.recommendation?.recommendation_id) {
      const rec = entry.recommendation
      await db.collection('personalized_recommendations').updateOne(
        { user_id: userId, recommendation_id: String(rec.recommendation_id) },
        {
          $setOnInsert: {
            user_id: userId,
            recommendation_id: String(rec.recommendation_id),
            practice_session_id: String(rec.session_id || clientId),
            speech_model_version: String(rec.speech_model_version || 'ansit.m1.f16'),
            recommendation_engine_version: String(rec.engine_version || 'conspee.rec.v1'),
            analysis_status: String(rec.analysis_status || 'self_report_only'),
            observed_speech_patterns: Array.isArray(rec.speech_observations) ? rec.speech_observations : [],
            prioritized_practice_areas: Array.isArray(rec.improvement_areas) ? rec.improvement_areas : [],
            recommended_scenario: rec.next_scenario?.name || null,
            recommended_difficulty: rec.next_scenario?.difficulty || null,
            user_feedback: rec.user_feedback || null,
            created_at: rec.created_at ? new Date(rec.created_at) : completedAt,
          },
        },
        { upsert: true },
      )
    }
  }

  // 7. user_progress (calculated from actual sessions)
  const progressDoc = computeProgressDoc(userId, clean.log, now)
  await db
    .collection('user_progress')
    .updateOne({ user_id: userId }, { $set: progressDoc }, { upsert: true })

  // Keep user.data & updated_at synchronized on users collection
  await db
    .collection('users')
    .updateOne({ _id: userId }, { $set: { data: clean, updatedAt: now, updated_at: now } })

  return { ok: true, savedAt: now.toISOString(), progress: progressDoc }
}

/**
 * Paginated session query with efficient projection.
 */
export async function listPracticeSessions(db, userId, { limit = 20, skip = 0 } = {}) {
  const safeLimit = Math.max(1, Math.min(50, Number(limit) || 20))
  const safeSkip = Math.max(0, Number(skip) || 0)
  return db
    .collection('practice_sessions')
    .find(
      { user_id: userId },
      {
        projection: {
          client_id: 1,
          scenario: 1,
          difficulty: 1,
          session_duration: 1,
          anxiety_after: 1,
          confidence_after: 1,
          completion_status: 1,
          completed_at: 1,
        },
        ...QUERY_OPTS,
      },
    )
    .sort({ completed_at: -1 })
    .skip(safeSkip)
    .limit(safeLimit)
    .toArray()
}

/**
 * Securely delete a user and all records across all collections.
 */
export async function deleteUserAccount(db, userId) {
  await Promise.all([
    db.collection('users').deleteOne({ _id: userId }),
    db.collection('sessions').deleteMany({ userId }),
    ...COLLECTIONS.filter((c) => c !== 'users').map((c) => db.collection(c).deleteMany({ user_id: userId })),
  ])
}

/**
 * Clear user practice/assessment data across collections while keeping the user account.
 */
export async function clearUserCollections(db, userId) {
  const clean = freshUserData()
  const now = new Date()
  await Promise.all([
    ...COLLECTIONS.filter((c) => c !== 'users').map((c) => db.collection(c).deleteMany({ user_id: userId })),
    db.collection('users').updateOne({ _id: userId }, { $set: { data: clean, updatedAt: now, updated_at: now } }),
  ])
  return clean
}
