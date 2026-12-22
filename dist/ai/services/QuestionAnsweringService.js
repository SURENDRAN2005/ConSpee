import { buildQaMessages } from '../prompts/qa-prompts.js'
import { validateAnswer } from '../utils/question-validator.js'

export class QuestionAnsweringService {
  constructor(runWorker) {
    this._runWorker = runWorker
  }

  async answer(params) {
    const { userText, scenario = 'One-to-one', difficulty = 'Beginner' } = params
    const messages = buildQaMessages(params)
    try {
      const res = await this._runWorker(
        { type: 'generate', messages, maxNewTokens: 96, temperature: 0.45 },
        25000,
      )
      const checked = validateAnswer(res.text)
      if (checked.ok) {
        return { text: checked.text, source: 'smollm2', latencyMs: res.latencyMs, device: res.device }
      }
    } catch {
      // Fallback below keeps conversation moving without blocking.
    }
    return {
      text: this.fallbackAnswer(userText, scenario, difficulty),
      source: 'fallback',
      latencyMs: 0,
    }
  }

  fallbackAnswer(userText, scenario, difficulty) {
    const q = String(userText || '').toLowerCase()
    if (/\b(introduc|myself|start|begin)\b/.test(q)) {
      return 'You can start with your name, what you do, and one skill or interest you enjoy sharing.'
    }
    if (/\b(nervous|anxious|scared|stutter|pause|block)\b/.test(q)) {
      return 'Take a slow breath and speak at your own pace. Pausing for a moment is completely fine.'
    }
    if (/\b(project|work|study|interview)\b/.test(q)) {
      return 'Focus on one clear example: what you worked on, what you did, and one thing you learned.'
    }
    return `For ${scenario} (${difficulty}), keep your answer simple—share one main idea first, then add a short detail.`
  }
}
