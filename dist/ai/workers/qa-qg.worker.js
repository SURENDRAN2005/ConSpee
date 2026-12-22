import { loadSmolLM, generateChat, disposeSmolLM, getSmolLMDevice } from '../models/smollm-loader.js'

let busy = false

self.onmessage = async (event) => {
  const { id, type, messages, maxNewTokens, temperature } = event.data || {}
  if (!id) return
  if (type === 'dispose') {
    await disposeSmolLM()
    self.postMessage({ id, ok: true })
    return
  }
  if (type === 'init') {
    try {
      const t0 = performance.now()
      await loadSmolLM((info) => {
        self.postMessage({ id, progress: info })
      })
      self.postMessage({
        id,
        ok: true,
        device: getSmolLMDevice(),
        initMs: Math.round(performance.now() - t0),
      })
    } catch (err) {
      self.postMessage({ id, ok: false, error: err?.message || 'Failed to load SmolLM2.' })
    }
    return
  }
  if (type === 'generate') {
    if (busy) {
      self.postMessage({ id, ok: false, error: 'AI is busy with another request.' })
      return
    }
    busy = true
    try {
      const t0 = performance.now()
      const text = await generateChat(messages, { maxNewTokens, temperature })
      self.postMessage({
        id,
        ok: true,
        text,
        device: getSmolLMDevice(),
        latencyMs: Math.round(performance.now() - t0),
      })
    } catch (err) {
      self.postMessage({ id, ok: false, error: err?.message || 'Generation failed.' })
    } finally {
      busy = false
    }
  }
}
