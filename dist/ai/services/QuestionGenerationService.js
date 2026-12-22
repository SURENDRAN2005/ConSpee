import { buildQgMessages } from '../prompts/qg-prompts.js'
import { validateQuestion } from '../utils/question-validator.js'
import { question as bankQuestion } from '../../coach.js'

const DIFF_LABELS = ['Beginner', 'Intermediate', 'Advanced']

export class QuestionGenerationService {
  constructor(runWorker) {
    this._runWorker = runWorker
  }

  async generate({
    d = {},
    room = 0,
    level = 0,
    scenario = 'One-to-one',
    profession = 'General',
    ageGroup = '',
    goal = 'Build speaking confidence',
    previousQuestion = '',
    previousInput = '',
    comfort = '',
    seen = [],
    turn = 0,
  }) {
    const difficulty = DIFF_LABELS[level] || 'Beginner'
    const messages = buildQgMessages({
      scenario,
      difficulty,
      profession,
      ageGroup,
      goal,
      previousQuestion,
      previousInput,
      comfort,
      seen,
    })

    try {
      const res = await this._runWorker(
        { type: 'generate', messages, maxNewTokens: 48, temperature: 0.6 },
        25000,
      )
      const checked = validateQuestion(res.text, { seen, level })
      if (checked.ok) {
        return {
          text: checked.text,
          source: 'smollm2',
          latencyMs: res.latencyMs,
          device: res.device,
        }
      }
    } catch {
      // Fall back to the reviewed question bank if generation fails or times out.
    }

    const fb = bankQuestion(d, room, level, turn, seen)
    return {
      text: fb.text,
      source: fb.source || 'Practice bank',
      latencyMs: 0,
    }
  }
}
