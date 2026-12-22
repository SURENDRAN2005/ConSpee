const UNSAFE_OR_OFFTOPIC =
  /\b(diagnos(e|is)|prescrib|medication|drug|suicid|self-harm|kill|password|credit card|http:\/\/|https:\/\/|<script)\b/i

const META_PREFIX =
  /^(sure|here('s| is)|okay|certainly|question:|answer:|practice question:)\s*/i

export function cleanModelText(raw) {
  if (typeof raw !== 'string') return ''
  let s = raw.replace(/<\|[^>]+?\|>/g, ' ').replace(/\s+/g, ' ').trim()
  s = s.replace(/^["'“”]+|["'“”]+$/g, '').trim()
  s = s.replace(META_PREFIX, '').trim()
  s = s.replace(/^["'“”]+|["'“”]+$/g, '').trim()
  return s
}

export function validateQuestion(raw, { seen = [], level = 0 } = {}) {
  const text = cleanModelText(raw)
  if (!text || text.length < 8) return { ok: false, reason: 'empty' }
  const firstLine = text.split(/(?<=[?.!])\s+/)[0].trim()
  const words = firstLine.split(/\s+/)
  const maxWords = [18, 26, 36][level] || 26
  if (words.length < 3 || words.length > maxWords) return { ok: false, reason: 'length' }
  if (UNSAFE_OR_OFFTOPIC.test(firstLine)) return { ok: false, reason: 'unsafe' }
  if (!/[A-Za-z]{2,}/.test(firstLine)) return { ok: false, reason: 'malformed' }
  const normalized = firstLine.toLowerCase().replace(/[^a-z0-9 ]/g, '')
  if (
    seen.some((q) => {
      const prev = String(q || '').toLowerCase().replace(/[^a-z0-9 ]/g, '')
      return prev === normalized
    })
  ) {
    return { ok: false, reason: 'repeated' }
  }
  const formatted = firstLine.charAt(0).toUpperCase() + firstLine.slice(1)
  return {
    ok: true,
    text: /[?.!]$/.test(formatted) ? formatted : formatted + '?',
  }
}

export function validateAnswer(raw) {
  const text = cleanModelText(raw)
  if (!text || text.length < 6) return { ok: false, reason: 'empty' }
  if (UNSAFE_OR_OFFTOPIC.test(text)) return { ok: false, reason: 'unsafe' }
  if (!/[A-Za-z]{2,}/.test(text)) return { ok: false, reason: 'malformed' }
  const sentences = text.split(/(?<=[?.!])\s+/).slice(0, 3)
  let out = sentences.join(' ').trim()
  if (out.length > 320) out = out.slice(0, 317).replace(/\s+\S*$/, '') + '.'
  if (!/[?.!]$/.test(out)) out += '.'
  return { ok: true, text: out }
}
