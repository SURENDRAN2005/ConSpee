export const AI_CACHE_NAME = 'conspee-ai-v1'
export const AI_META_KEY = 'conspee.ai.meta.v1'
export const AI_BUDGET_BYTES = 300 * 1024 * 1024

export const VENDOR_AI_ASSETS = [
  '../vendor/ai/transformers.web.min.js',
  '../vendor/ai/kitten-tts.js',
  '../vendor/ai/ort-wasm-simd-threaded.jsep.mjs',
  '../vendor/ai/ort-wasm-simd-threaded.jsep.wasm',
  '../vendor/ai/ort-wasm-simd-threaded.mjs',
  '../vendor/ai/ort-wasm-simd-threaded.wasm',
]

export async function checkStorageHeadroom(requiredBytes = 270 * 1024 * 1024) {
  if (!navigator.storage?.estimate) return { ok: true, available: null }
  try {
    const { quota, usage } = await navigator.storage.estimate()
    if (!quota) return { ok: true, available: null }
    const available = Math.max(0, quota - (usage || 0))
    return { ok: available >= requiredBytes, available, quota, usage: usage || 0 }
  } catch {
    return { ok: true, available: null }
  }
}

export async function fetchWithProgress(url, onChunk) {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`)
  const total = Number(res.headers.get('content-length') || 0)
  if (!res.body?.getReader) {
    const buf = await res.arrayBuffer()
    onChunk?.(buf.byteLength, total || buf.byteLength)
    return buf
  }
  const reader = res.body.getReader()
  const chunks = []
  let loaded = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    loaded += value.byteLength
    onChunk?.(loaded, total)
  }
  const out = new Uint8Array(loaded)
  let offset = 0
  for (const c of chunks) {
    out.set(c, offset)
    offset += c.byteLength
  }
  return out.buffer
}

export async function getCachedBuffer(cacheKey, url, onProgress) {
  if (typeof caches !== 'undefined') {
    const cache = await caches.open(AI_CACHE_NAME)
    const hit = await cache.match('/' + cacheKey)
    if (hit) {
      const buf = await hit.arrayBuffer()
      onProgress?.(buf.byteLength, buf.byteLength, true)
      return buf
    }
  }
  const buf = await fetchWithProgress(url, (loaded, total) => onProgress?.(loaded, total, false))
  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(AI_CACHE_NAME)
      await cache.put('/' + cacheKey, new Response(buf, { headers: { 'Content-Length': String(buf.byteLength) } }))
    } catch (err) {
      if (err?.name === 'QuotaExceededError') {
        throw new Error('Not enough browser storage space to cache the AI models.')
      }
    }
  }
  return buf
}

export async function warmVendorAiCache(onProgress) {
  if (typeof caches === 'undefined') return 0
  const cache = await caches.open(AI_CACHE_NAME)
  let totalBytes = 0
  for (let i = 0; i < VENDOR_AI_ASSETS.length; i++) {
    const url = new URL(VENDOR_AI_ASSETS[i], import.meta.url).href
    let res = await cache.match(url)
    if (!res) {
      const fetched = await fetch(url)
      if (!fetched.ok) throw new Error(`Failed to fetch runtime asset: ${VENDOR_AI_ASSETS[i]}`)
      res = fetched.clone()
      await cache.put(url, fetched)
    }
    const buf = await res.arrayBuffer()
    totalBytes += buf.byteLength
    onProgress?.(i + 1, VENDOR_AI_ASSETS.length, totalBytes)
  }
  return totalBytes
}

export async function measureAiCacheBytes() {
  let total = 0
  if (typeof caches !== 'undefined') {
    for (const name of [AI_CACHE_NAME, 'transformers-cache', 'kitten-tts']) {
      if (!(await caches.has(name))) continue
      const cache = await caches.open(name)
      const keys = await cache.keys()
      for (const req of keys) {
        const res = await cache.match(req)
        if (!res) continue
        const len = Number(res.headers.get('content-length') || 0)
        if (len > 0) total += len
        else {
          const buf = await res.clone().arrayBuffer()
          total += buf.byteLength
        }
      }
    }
  }
  return total
}

export function getAiMeta() {
  try {
    return JSON.parse(localStorage.getItem(AI_META_KEY) || '{}')
  } catch {
    return {}
  }
}

export function setAiMeta(patch) {
  try {
    const next = { ...getAiMeta(), ...patch }
    localStorage.setItem(AI_META_KEY, JSON.stringify(next))
    return next
  } catch {
    return patch
  }
}

export async function clearAiCache() {
  if (typeof caches !== 'undefined') {
    await Promise.all(
      [AI_CACHE_NAME, 'transformers-cache', 'kitten-tts'].map((n) => caches.delete(n).catch(() => {})),
    )
  }
  try {
    localStorage.removeItem(AI_META_KEY)
  } catch {}
}
