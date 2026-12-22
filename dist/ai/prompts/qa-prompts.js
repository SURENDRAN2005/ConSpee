export const QA_SYSTEM_PROMPT =
  'You are ConSpee AI Buddy, a supportive speaking-practice assistant. Answer the user\'s question clearly and briefly. Use the selected scenario, profession and conversation context. Avoid clinical diagnoses. Keep responses natural, encouraging and easy to understand. If you do not know something, say so.'

export function buildQaMessages({
  userText,
  scenario = 'One-to-one',
  profession = 'General',
  goal = 'Build speaking confidence',
  difficulty = 'Beginner',
  history = [],
}) {
  const safeHistory = (Array.isArray(history) ? history : [])
    .slice(-4)
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .map((m) => ({ role: m.role, content: m.content.slice(0, 220) }))

  const contextLine = `Context: Scenario=${scenario}; Difficulty=${difficulty}; Profession=${profession}; Goal=${goal}. Keep the reply under 2 short sentences suitable for voice playback.`

  return [
    { role: 'system', content: `${QA_SYSTEM_PROMPT}\n${contextLine}` },
    ...safeHistory,
    { role: 'user', content: String(userText || '').trim().slice(0, 400) },
  ]
}
