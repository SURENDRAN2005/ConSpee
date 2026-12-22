import { KittenTTS, loadNpz, ort } from '../../vendor/ai/kitten-tts.js'
import { getCachedBuffer, warmVendorAiCache } from '../utils/model-cache.js'

export const KITTEN_MODEL_ID = 'KittenML/kitten-tts-nano-0.8-int8'
const HF_BASE = 'https://huggingface.co'

let ttsPromise = null

export async function loadKittenTTS(onProgress) {
  if (ttsPromise) return ttsPromise
  ttsPromise = (async () => {
    await warmVendorAiCache((step, total, bytes) => {
      onProgress?.({ model: 'runtime', step, total, bytes })
    })

    const base = `${HF_BASE}/${KITTEN_MODEL_ID}/resolve/main`
    const cfgBuf = await getCachedBuffer('kitten-tts-nano-0.8-int8__config.json', `${base}/config.json`)
    const config = JSON.parse(new TextDecoder().decode(cfgBuf))
    const modelFile = config.model_file || 'kitten_tts_nano_v0_8.onnx'
    const voicesFile = config.voices || 'voices.npz'

    const [modelBuffer, voicesBuffer] = await Promise.all([
      getCachedBuffer(`kitten-tts-nano-0.8-int8__${modelFile}`, `${base}/${modelFile}`, (loaded, total, cached) => {
        onProgress?.({ model: 'kittentts', file: modelFile, loaded, total, cached })
      }),
      getCachedBuffer(`kitten-tts-nano-0.8-int8__${voicesFile}`, `${base}/${voicesFile}`, (loaded, total, cached) => {
        onProgress?.({ model: 'kittentts', file: voicesFile, loaded, total, cached })
      }),
    ])

    ort.env.wasm.wasmPaths = new URL('../../vendor/ai/', import.meta.url).href
    ort.env.wasm.simd = true
    ort.env.wasm.numThreads = typeof navigator !== 'undefined' ? Math.min(4, navigator.hardwareConcurrency || 2) : 2

    const session = await ort.InferenceSession.create(modelBuffer, { executionProviders: ['wasm'] })
    const voices = await loadNpz(voicesBuffer)
    return new KittenTTS(session, voices, config)
  })().catch((err) => {
    ttsPromise = null
    throw err
  })
  return ttsPromise
}

export async function synthesizeSpeech(text, { voice = 'Bella', speed = 1.0, onProgress } = {}) {
  const tts = await loadKittenTTS(onProgress)
  const raw = await tts.generate(text, { voice, speed })
  return {
    samples: raw.data,
    sampleRate: raw.sampleRate || tts.sampleRate || 24000,
    voices: tts.list_voices(),
  }
}

export async function disposeKittenTTS() {
  if (!ttsPromise) return
  try {
    const tts = await ttsPromise
    await tts?._session?.release?.()
  } catch {}
  ttsPromise = null
}
