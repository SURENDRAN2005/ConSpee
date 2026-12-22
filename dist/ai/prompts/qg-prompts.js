export const QG_SYSTEM_PROMPT =
  'You are a friendly speaking-practice interviewer in ConSpee. Generate exactly one natural practice question for the selected scenario and difficulty level. Consider the user\'s profession, goal and previous responses. Avoid repeating the same question. Do not generate multiple questions, explanations or unnecessary commentary. Keep the question easy to understand.'

export function buildQgMessages({
  scenario = 'One-to-one',
  difficulty = 'Beginner',
  profession = 'General',
  ageGroup = '',
  goal = 'Build speaking confidence',
  previousQuestion = '',
  previousInput = '',
  comfort = '',
  seen = [],
}) {
  const diffGuide =
    difficulty === 'Beginner'
      ? 'Short, simple question requiring a brief 1-2 sentence response.'
      : difficulty === 'Intermediate'
        ? 'Contextual question asking for a short explanation or example.'
        : 'Open-ended question inviting a structured, multi-point response.'

  const avoidText = seen.length ? `Avoid repeating: ${seen.slice(-4).join(' | ')}.` : ''
  const userCtx = [
    `Scenario: ${scenario}`,
    `Difficulty: ${difficulty} (${diffGuide})`,
    `Profession: ${profession}`,
    ageGroup ? `Age group: ${ageGroup}` : '',
    `Goal: ${goal}`,
    comfort ? `User comfort: ${comfort}` : '',
    previousQuestion ? `Previous question: ${previousQuestion}` : '',
    previousInput ? `User's last reply: ${previousInput.slice(0, 180)}` : '',
    avoidText,
  ]
    .filter(Boolean)
    .join('\n')

  return [
    { role: 'system', content: QG_SYSTEM_PROMPT },
    { role: 'user', content: `${userCtx}\nGenerate exactly one practice question now:` },
  ]
}
