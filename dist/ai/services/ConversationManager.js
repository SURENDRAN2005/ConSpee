import { rooms, roles, levels, recommend, initial } from '../../coach.js'
import { QuestionAnsweringService } from './QuestionAnsweringService.js'
import { QuestionGenerationService } from './QuestionGenerationService.js'
import { TextToSpeechService } from './TextToSpeechService.js'
import { SpeechInputAdapter } from './SpeechInputAdapter.js'
import {
  AI_BUDGET_BYTES,
  checkStorageHeadroom,
  clearAiCache,
  getAiMeta,
  measureAiCacheBytes,
  setAiMeta,
  warmVendorAiCache,
} from '../utils/model-cache.js'

const DIFFICULTIES = ['Beginner', 'Intermediate', 'Advanced']
const AGE_GROUPS = ['Under 18', '18–29', '30–49', '50 or older']

export class ConversationManager {
  constructor() {
    this._worker = null
    this._seq = 0
    this._pending = new Map()
    this._listeners = new Set()
    this._qa = new QuestionAnsweringService((msg, ms) => this._callWorker(msg, ms))
    this._qg = new QuestionGenerationService((msg, ms) => this._callWorker(msg, ms))
    this.tts = new TextToSpeechService()
    this.input = new SpeechInputAdapter()

    const meta = getAiMeta()
    this.state = {
      enabled: Boolean(meta.enabled),
      downloading: false,
      ready: false,
      progressPct: meta.enabled ? 100 : 0,
      progressText: meta.enabled ? 'Cached and ready' : 'Not downloaded (optional, < 300 MB)',
      cachedBytes: meta.cachedBytes || 0,
      budgetBytes: AI_BUDGET_BYTES,
      device: meta.device || 'wasm',
      error: '',
      active: false,
      paused: false,
      thinking: false,
      speaking: false,
      listening: false,
      avatarState: 'idle', // idle | listening | thinking | speaking
      mouthLevel: 0,
      scenario: 0,
      level: 0,
      currentQuestion: '',
      lastAnswer: '',
      caption: '',
      voice: meta.voice || 'Bella',
      speed: meta.speed || 1.0,
      history: [],
      seenQuestions: [],
      benchmarks: {
        initMs: null,
        qaLatencyMs: null,
        qgLatencyMs: null,
        ttsLatencyMs: null,
      },
    }

    this.tts.setVoice(this.state.voice)
    this.tts.setSpeechSpeed(this.state.speed)
    this.tts.setCallbacks({
      onState: ({ speaking, caption }) => {
        this._patch({
          speaking,
          caption: speaking ? caption : this.state.caption,
          avatarState: speaking ? 'speaking' : this.state.thinking ? 'thinking' : 'idle',
        })
      },
      onLevel: (mouthLevel) => {
        this.state.mouthLevel = mouthLevel
        this._onMouth?.(mouthLevel, this.state.avatarState)
      },
    })
  }

  setAvatarHook(fn) {
    this._onMouth = fn
  }

  subscribe(fn) {
    this._listeners.add(fn)
    return () => this._listeners.delete(fn)
  }

  _emit() {
    for (const fn of this._listeners) fn(this.state)
  }

  _patch(patch) {
    Object.assign(this.state, patch)
    this._emit()
  }

  getState() {
    return this.state
  }

  _ensureWorker() {
    if (this._worker) return this._worker
    this._worker = new Worker(new URL('../workers/qa-qg.worker.js', import.meta.url), { type: 'module' })
    this._worker.onmessage = (e) => {
      const { id, progress, ...rest } = e.data || {}
      const job = this._pending.get(id)
      if (!job) return
      if (progress) {
        job.onProgress?.(progress)
        return
      }
      clearTimeout(job.timer)
      this._pending.delete(id)
      if (rest.ok) job.resolve(rest)
      else job.reject(new Error(rest.error || 'Worker error'))
    }
    this._worker.onerror = () => {
      for (const [, job] of this._pending) {
        clearTimeout(job.timer)
        job.reject(new Error('AI worker crashed. Falling back to reviewed questions.'))
      }
      this._pending.clear()
      this._worker?.terminate()
      this._worker = null
    }
    return this._worker
  }

  _callWorker(payload, timeoutMs = 45000, onProgress) {
    const worker = this._ensureWorker()
    const id = ++this._seq
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this._pending.delete(id)
        reject(new Error('AI generation timed out.'))
      }, timeoutMs)
      this._pending.set(id, { resolve, reject, timer, onProgress })
      worker.postMessage({ id, ...payload })
    })
  }

  async enable() {
    if (this.state.downloading || this.state.ready) return true
    this._patch({
      downloading: true,
      error: '',
      progressPct: 2,
      progressText: 'Checking browser storage…',
    })
    try {
      const headroom = await checkStorageHeadroom()
      if (!headroom.ok) {
        throw new Error('Insufficient browser storage (< 270 MB free). Free up space or use standard practice.')
      }

      const t0 = performance.now()
      this._patch({ progressPct: 5, progressText: 'Caching AI runtime…' })
      await warmVendorAiCache((step, total) => {
        const pct = 5 + Math.round((step / total) * 10)
        this._patch({ progressPct: pct, progressText: `Caching AI runtime (${step}/${total})…` })
      })

      this._patch({ progressPct: 16, progressText: 'Loading KittenTTS Nano INT8 voice…' })
      await this.tts.initializeTTS((p) => {
        if (p.model === 'kittentts' && p.total) {
          const frac = Math.min(1, p.loaded / p.total)
          this._patch({
            progressPct: 16 + Math.round(frac * 14),
            progressText: p.cached ? 'Loaded cached KittenTTS voice' : `Downloading KittenTTS (${Math.round(frac * 100)}%)…`,
          })
        }
      })

      this._patch({ progressPct: 32, progressText: 'Loading SmolLM2-135M-Instruct (Q4)…' })
      const llmRes = await this._callWorker({ type: 'init' }, 240000, (p) => {
        if (p.status === 'progress' && p.total) {
          const frac = Math.min(1, (p.loaded || 0) / p.total)
          this._patch({
            progressPct: 32 + Math.round(frac * 65),
            progressText: `Downloading SmolLM2 (${Math.round(frac * 100)}%)…`,
          })
        }
      })

      const cachedBytes = await measureAiCacheBytes()
      const initMs = Math.round(performance.now() - t0)
      setAiMeta({ enabled: true, cachedBytes, device: llmRes.device || 'wasm' })
      this._patch({
        enabled: true,
        downloading: false,
        ready: true,
        progressPct: 100,
        progressText: `Ready offline (${(cachedBytes / (1024 * 1024)).toFixed(1)} MB cached)`,
        cachedBytes,
        device: llmRes.device || 'wasm',
        benchmarks: { ...this.state.benchmarks, initMs },
      })
      return true
    } catch (err) {
      this._patch({
        downloading: false,
        ready: false,
        error: err?.message || 'AI Buddy download failed. Standard practice remains available.',
        progressText: 'Download failed (standard mode active)',
      })
      return false
    }
  }

  async startConversation(d = {}, scenarioIdx = recommend(d), levelIdx = initial(d, scenarioIdx)) {
    this._patch({
      active: true,
      paused: false,
      scenario: scenarioIdx,
      level: levelIdx,
      history: [],
      seenQuestions: [],
      lastAnswer: '',
    })
    return this.generateNextQuestion(d)
  }

  setDifficulty(levelIdx, d = {}) {
    const lv = Math.max(0, Math.min(2, Number(levelIdx) || 0))
    this._patch({ level: lv })
    if (this.state.active) return this.generateNextQuestion(d)
  }

  setVoice(voice) {
    this.tts.setVoice(voice)
    setAiMeta({ voice })
    this._patch({ voice })
  }

  setSpeechSpeed(speed) {
    this.tts.setSpeechSpeed(speed)
    setAiMeta({ speed })
    this._patch({ speed })
  }

  async generateNextQuestion(d = {}, previousInput = '') {
    this.tts.stopSpeaking()
    this._patch({ thinking: true, avatarState: 'thinking', error: '' })
    const scenarioName = rooms[this.state.scenario]?.name || 'One-to-one'
    const profession = d.role != null ? roles[d.role] : 'General'
    const ageGroup = d.age != null ? AGE_GROUPS[d.age] : ''
    const goal = d.goal != null ? `Practise ${rooms[d.goal].name}` : 'Build speaking confidence'
    const comfort = d.check?.stress ? 'May feel nervous; keep it supportive' : ''

    let res
    if (this.state.ready) {
      res = await this._qg.generate({
        d,
        room: this.state.scenario,
        level: this.state.level,
        scenario: scenarioName,
        profession,
        ageGroup,
        goal,
        previousQuestion: this.state.currentQuestion,
        previousInput,
        comfort,
        seen: this.state.seenQuestions,
        turn: this.state.history.length,
      })
    } else {
      res = await this._qg.generate({
        d,
        room: this.state.scenario,
        level: this.state.level,
        seen: this.state.seenQuestions,
        turn: this.state.history.length,
      })
    }

    const seen = [...this.state.seenQuestions, res.text].slice(-12)
    const history = [...this.state.history, { role: 'assistant', content: res.text, kind: 'question', source: res.source }].slice(-12)
    this._patch({
      thinking: false,
      avatarState: 'idle',
      currentQuestion: res.text,
      seenQuestions: seen,
      history,
      benchmarks: {
        ...this.state.benchmarks,
        qgLatencyMs: res.latencyMs || this.state.benchmarks.qgLatencyMs,
      },
    })
    const ttsRes = await this.tts.speak(res.text)
    if (ttsRes.latencyMs) {
      this._patch({ benchmarks: { ...this.state.benchmarks, ttsLatencyMs: ttsRes.latencyMs } })
    }
    return res
  }

  async askQuestion(userText, d = {}) {
    return this.answerQuestion(userText, d)
  }

  async answerQuestion(userText, d = {}) {
    const clean = String(userText || '').trim()
    if (!clean) return null
    this.tts.stopSpeaking()
    const historyWithUser = [...this.state.history, { role: 'user', content: clean }].slice(-12)
    this._patch({
      thinking: true,
      avatarState: 'thinking',
      history: historyWithUser,
      error: '',
    })

    const scenarioName = rooms[this.state.scenario]?.name || 'One-to-one'
    const profession = d.role != null ? roles[d.role] : 'General'
    const goal = d.goal != null ? `Practise ${rooms[d.goal].name}` : 'Build speaking confidence'
    const difficulty = DIFFICULTIES[this.state.level] || 'Beginner'

    let res
    if (this.state.ready) {
      res = await this._qa.answer({
        userText: clean,
        scenario: scenarioName,
        profession,
        goal,
        difficulty,
        history: historyWithUser,
      })
    } else {
      res = {
        text: this._qa.fallbackAnswer(clean, scenarioName, difficulty),
        source: 'fallback',
        latencyMs: 0,
      }
    }

    const history = [...historyWithUser, { role: 'assistant', content: res.text, kind: 'answer', source: res.source }].slice(-12)
    this._patch({
      thinking: false,
      avatarState: 'idle',
      lastAnswer: res.text,
      history,
      benchmarks: {
        ...this.state.benchmarks,
        qaLatencyMs: res.latencyMs || this.state.benchmarks.qaLatencyMs,
      },
    })
    const ttsRes = await this.tts.speak(res.text)
    if (ttsRes.latencyMs) {
      this._patch({ benchmarks: { ...this.state.benchmarks, ttsLatencyMs: ttsRes.latencyMs } })
    }
    return res
  }

  repeatQuestion() {
    if (!this.state.currentQuestion) return Promise.resolve({ ok: false })
    return this.tts.speak(this.state.currentQuestion)
  }

  stopSpeaking() {
    this.tts.stopSpeaking()
  }

  skipQuestion(d = {}) {
    return this.generateNextQuestion(d)
  }

  pauseConversation() {
    this.tts.stopSpeaking()
    this.input.stopDictation()
    this._patch({ paused: true, avatarState: 'idle', listening: false })
  }

  endConversation() {
    this.tts.stopSpeaking()
    this.input.stopDictation()
    this._patch({
      active: false,
      paused: false,
      thinking: false,
      speaking: false,
      listening: false,
      avatarState: 'idle',
      caption: '',
    })
  }

  async clearCache() {
    this.endConversation()
    await this.tts.disposeTTS()
    if (this._worker) {
      await this._callWorker({ type: 'dispose' }, 5000).catch(() => {})
      this._worker.terminate()
      this._worker = null
    }
    await clearAiCache()
    this._patch({
      enabled: false,
      ready: false,
      downloading: false,
      cachedBytes: 0,
      progressPct: 0,
      progressText: 'Not downloaded (optional, < 300 MB)',
      error: '',
    })
  }
}

export const conversationManager = new ConversationManager()
