import { summary } from './dsp.js'
let worker,
  serial = 0
const jobs = new Map()
export function warm() {
  if (worker) return
  try {
    worker = new Worker(new URL('./analyse.js', import.meta.url), { type: 'module' })
    worker.onmessage = ({ data }) => {
      jobs.get(data.id)?.(data)
      jobs.delete(data.id)
    }
    worker.onerror = () => {
      dispose()
    }
    worker.postMessage({})
  } catch {
    worker = null
  }
}
export function dispose() {
  worker?.terminate()
  worker = null
  jobs.forEach((fn) => fn({ error: true }))
  jobs.clear()
}
function score(x) {
  if (!worker) return Promise.resolve({ error: true })
  return new Promise((resolve) => {
    const id = ++serial
    jobs.set(id, resolve)
    worker.postMessage({ id, x }, [x.buffer])
  })
}
export function analyse(samples, rows) {
  const s = summary(samples)
  if (s.active < 0.18)
    throw Error('We heard very little sound. Please move closer to the microphone and try again.')
  const clips = rows.filter((r) => r.flags)
  const flagged = clips.filter((r) => r.flags.slice(0, 4).some(Boolean)).length
  const counts = Array.from({ length: 5 }, (_, j) => clips.filter((r) => r.flags[j]).length)
  // M1 classifies three-second clips. It cannot locate event boundaries within a clip.
  const eventSeconds = null
  const estStuttered = Math.min(s.syllables || 0, counts.slice(0, 4).reduce((a, b) => a + b, 0))
  const estSS = s.syllables ? Math.round((estStuttered * 100) / s.syllables) : 0
  return {
    ...s,
    tail: (samples.length % 48000) / 16000,
    total: rows.length,
    windows: clips.length,
    failed: rows.some((r) => r.error),
    flagged,
    counts,
    eventSeconds,
    estStuttered,
    estSS,
    timeline: rows.map((r) => r.flags || null),
  }
}
export class Take {
  constructor() {
    this.samples = new Float32Array(60 * 16000)
    this.n = 0
    this.rows = []
    this.done = false
  }
  async start(tick) {
    if (!navigator.mediaDevices?.getUserMedia)
      throw Error(
        'Microphone access needs a secure browser. Open ConSpee directly over HTTPS or practise without recording.',
      )
    warm()
    const ctx = (this.ctx = new AudioContext())
    const running = ctx.resume().catch(() => {})
    const stream = (this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, autoGainControl: true },
    }))
    if (this.done) {
      this.stop()
      return
    }
    await running
    const src = (this.source = ctx.createMediaStreamSource(stream))
    const mute = ctx.createGain()
    mute.gain.value = 0
    mute.connect(ctx.destination)
    let input
    const block = (x) => {
      if (this.done) return
      this.push(x, ctx.sampleRate)
      tick(this.n / 16000, this.level)
    }
    try {
      await ctx.audioWorklet.addModule('./tap.js')
      input = new AudioWorkletNode(ctx, 'voice-tap')
      input.port.onmessage = (e) => block(e.data)
    } catch {
      if (this.done) return
      input = ctx.createScriptProcessor(2048, 1, 1)
      input.onaudioprocess = (e) => block(e.inputBuffer.getChannelData(0))
    }
    if (this.done) return
    this.input = input
    src.connect(input)
    input.connect(mute)
    stream.getAudioTracks()[0].onended = () => {
      if (!this.done) tick(-1, 0)
    }
  }
  push(x, rate) {
    // Box low-pass with fractional block carry. Preserve pauses and original level.
    const delta = rate / 16000
    let pos = this.pos || 0,
      power = 0
    for (let i = 0; i < x.length; i++) power += x[i] * x[i]
    this.level = Math.min(1, Math.sqrt(power / x.length) * 8)
    while (pos < x.length && this.n < this.samples.length) {
      const i = Math.floor(pos),
        end = Math.min(x.length, Math.max(i + 1, Math.floor(pos + delta)))
      let v = 0
      for (let j = i; j < end; j++) v += x[j]
      this.samples[this.n++] = v / (end - i)
      pos += delta
      if (this.n % 48000 === 0) this.rows.push(score(this.samples.slice(this.n - 48000, this.n)))
    }
    this.pos = pos - x.length
  }
  stop() {
    this.done = true
    this.input?.disconnect()
    this.source?.disconnect()
    this.stream?.getTracks().forEach((t) => t.stop())
    if (this.ctx && this.ctx.state !== 'closed') this.ctx.close().catch(() => {})
  }
  async finish() {
    this.stop()
    if (this.n < 48000) throw Error('Try speaking for at least 3 seconds. Take your time.')
    this.samples = this.samples.slice(0, this.n)
    let timer
    const rows = await Promise.race([
      Promise.all(this.rows),
      new Promise((r) => (timer = setTimeout(() => r(this.rows.map(() => ({ error: true }))), 10000))),
    ])
    clearTimeout(timer)
    if (!rows.length || rows.every((r) => r.error)) dispose()
    return analyse(this.samples, rows)
  }
}
let sharedCtx = null,
  sharedGain = null,
  outputVolume = 1.0,
  player = null,
  lastAudioError = '',
  lastBufferDuration = 0,
  playbackStarted = false,
  playbackCompleted = false

export function getAudioContext() {
  if (typeof window === 'undefined') return null
  const Ctx = window.AudioContext || window.webkitAudioContext
  if (!Ctx) {
    lastAudioError = 'Web Audio API unavailable in this browser.'
    return null
  }
  if (!sharedCtx || sharedCtx.state === 'closed') {
    sharedCtx = new Ctx()
    sharedGain = sharedCtx.createGain()
    sharedGain.gain.value = outputVolume
    sharedGain.connect(sharedCtx.destination)
  }
  return sharedCtx
}

export async function unlockAudio() {
  const ctx = getAudioContext()
  if (!ctx) return false
  try {
    if (ctx.state === 'suspended') await ctx.resume()
    lastAudioError = ''
    return ctx.state === 'running'
  } catch (err) {
    lastAudioError = err?.message || 'AudioContext resume blocked.'
    return false
  }
}

export function setVolume(v) {
  outputVolume = Math.max(0, Math.min(1, Number(v) || 0))
  if (sharedGain && sharedCtx) {
    sharedGain.gain.setValueAtTime(outputVolume, sharedCtx.currentTime)
  }
  return outputVolume
}

export function getVolume() {
  return outputVolume
}

export function getAudioDiagnostics() {
  return {
    contextState: sharedCtx ? sharedCtx.state : 'uninitialized',
    sampleRate: sharedCtx ? sharedCtx.sampleRate : 0,
    volume: outputVolume,
    bufferDuration: lastBufferDuration,
    playbackStarted,
    playbackCompleted,
    lastError: lastAudioError,
  }
}

export function recordAudioState(patch = {}) {
  if ('started' in patch) playbackStarted = Boolean(patch.started)
  if ('completed' in patch) playbackCompleted = Boolean(patch.completed)
  if ('duration' in patch) lastBufferDuration = Number(patch.duration) || 0
  if ('error' in patch) lastAudioError = String(patch.error || '')
}

export async function playTestTone() {
  const ok = await unlockAudio()
  const ctx = getAudioContext()
  if (!ok || !ctx || !sharedGain) return false
  try {
    const now = ctx.currentTime
    const osc = ctx.createOscillator()
    const env = ctx.createGain()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(440, now)
    osc.frequency.exponentialRampToValueAtTime(660, now + 0.18)
    env.gain.setValueAtTime(0.001, now)
    env.gain.exponentialRampToValueAtTime(0.22, now + 0.03)
    env.gain.exponentialRampToValueAtTime(0.001, now + 0.28)
    osc.connect(env)
    env.connect(sharedGain)
    playbackStarted = true
    playbackCompleted = false
    lastBufferDuration = 0.28
    osc.onended = () => {
      playbackCompleted = true
      osc.disconnect()
      env.disconnect()
    }
    osc.start(now)
    osc.stop(now + 0.3)
    return true
  } catch (err) {
    lastAudioError = err?.message || 'Test tone failed.'
    return false
  }
}

export function silence() {
  if (player) {
    player.onended = null
    try {
      player.stop()
      player.disconnect()
    } catch {}
    player = null
  }
}

export function play(pcm, end) {
  silence()
  const ctx = getAudioContext()
  if (!ctx || !sharedGain) {
    end?.()
    return
  }
  try {
    const a = ctx.createBuffer(1, pcm.length, 16000)
    a.copyToChannel(pcm, 0)
    player = ctx.createBufferSource()
    player.buffer = a
    player.connect(sharedGain)
    lastBufferDuration = +(pcm.length / 16000).toFixed(2)
    playbackStarted = true
    playbackCompleted = false
    lastAudioError = ''
    player.onended = () => {
      silence()
      playbackCompleted = true
      end?.()
    }
    if (ctx.state === 'suspended') {
      ctx.resume().catch((err) => {
        lastAudioError = err?.message || 'AudioContext suspended.'
      })
    }
    player.start()
  } catch (err) {
    lastAudioError = err?.message || 'Audio playback failed.'
    silence()
    end?.()
  }
}
