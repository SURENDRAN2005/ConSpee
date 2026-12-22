export const SMOLLM_MODEL_ID = 'onnx-community/SmolLM2-135M-Instruct-ONNX-MHA'
const CDN_TRANSFORMERS =
  'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2/dist/transformers.web.min.js'

let generatorPromise = null
let activeDevice = 'wasm'

async function getTransformers() {
  try {
    return await import('../../vendor/ai/transformers.web.min.js')
  } catch {
    return await import(CDN_TRANSFORMERS)
  }
}

async function pickDevice() {
  if (typeof navigator !== 'undefined' && navigator.gpu?.requestAdapter) {
    try {
      const adapter = await navigator.gpu.requestAdapter()
      if (adapter) return 'webgpu'
    } catch {}
  }
  return 'wasm'
}

export async function loadSmolLM(onProgress) {
  if (generatorPromise) return generatorPromise
  generatorPromise = (async () => {
    const { pipeline, env } = await getTransformers()
    env.allowLocalModels = false
    env.useBrowserCache = true
    if (env.backends?.onnx?.wasm) {
      const localWasm = new URL('../../vendor/ai/', import.meta.url).href
      try {
        const probe = await fetch(localWasm + 'ort-wasm-simd-threaded.jsep.mjs', { method: 'HEAD' })
        if (probe.ok) env.backends.onnx.wasm.wasmPaths = localWasm
      } catch {}
      env.backends.onnx.wasm.proxy = false
    }
    const device = await pickDevice()
    activeDevice = device
    try {
      return await pipeline('text-generation', SMOLLM_MODEL_ID, {
        dtype: 'q4',
        device,
        progress_callback: (info) => onProgress?.({ model: 'smollm2', device, ...info }),
      })
    } catch (err) {
      if (device === 'webgpu') {
        activeDevice = 'wasm'
        return await pipeline('text-generation', SMOLLM_MODEL_ID, {
          dtype: 'q4',
          device: 'wasm',
          progress_callback: (info) => onProgress?.({ model: 'smollm2', device: 'wasm', ...info }),
        })
      }
      throw err
    }
  })().catch((err) => {
    generatorPromise = null
    throw err
  })
  return generatorPromise
}

export async function generateChat(messages, { maxNewTokens = 64, temperature = 0.45, onProgress } = {}) {
  const gen = await loadSmolLM(onProgress)
  const out = await gen(messages, {
    max_new_tokens: maxNewTokens,
    do_sample: temperature > 0,
    temperature,
    top_p: 0.9,
    repetition_penalty: 1.15,
    return_full_text: false,
  })
  const first = Array.isArray(out) ? out[0] : out
  const generated = first?.generated_text
  if (typeof generated === 'string') return generated.trim()
  if (Array.isArray(generated)) {
    const last = generated.at(-1)
    return typeof last?.content === 'string' ? last.content.trim() : ''
  }
  return ''
}

export function getSmolLMDevice() {
  return activeDevice
}

export async function disposeSmolLM() {
  if (!generatorPromise) return
  try {
    const gen = await generatorPromise
    await gen?.dispose?.()
  } catch {}
  generatorPromise = null
}
