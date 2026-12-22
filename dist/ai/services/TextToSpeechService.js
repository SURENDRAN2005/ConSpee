export class TextToSpeechService {
  constructor() {
    this._voice = 'Bella'
    this._speed = 1.0
    this._ready = false
    this._speaking = false
    this._lastText = ''
    this._lastAudio = null
    this._ctx = null
    this._source = null
    this._raf = 0
    this._onState = null
    this._onLevel = null
  }

  setCallbacks({ onState, onLevel } = {}) {
    this._onState = onState || null
    this._onLevel = onLevel || null
  }

  async initializeTTS(onProgress) {
    const { loadKittenTTS } = await import('../models/kitten-tts-loader.js')
    await loadKittenTTS(onProgress)
    this._ready = true
    return true
  }

  isReady() {
    return this._ready
  }

  isSpeaking() {
    return this._speaking
  }

  setVoice(voice) {
    if (voice) this._voice = voice
  }

  setSpeechSpeed(speed) {
    const n = Number(speed)
    if (Number.isFinite(n) && n >= 0.6 && n <= 1.5) this._speed = n
  }

  getVoices() {
    return ['Bella', 'Jasper', 'Luna', 'Bruno', 'Rosie', 'Hugo', 'Kiki', 'Leo']
  }

  async speak(text, { useBrowserFallback = true } = {}) {
    const clean = String(text || '').trim()
    if (!clean) return { ok: false, engine: 'none', latencyMs: 0 }
    this.stopSpeaking()
    this._lastText = clean

    if (this._ready) {
      try {
        const t0 = performance.now()
        const { synthesizeSpeech } = await import('../models/kitten-tts-loader.js')
        const synth = await synthesizeSpeech(clean, { voice: this._voice, speed: this._speed })
        const latencyMs = Math.round(performance.now() - t0)
        this._lastAudio = synth
        await this._playPcm(synth.samples, synth.sampleRate, clean)
        return { ok: true, engine: 'kittentts', latencyMs }
      } catch {
        if (!useBrowserFallback) return { ok: false, engine: 'kittentts', latencyMs: 0 }
      }
    }

    if (useBrowserFallback) {
      return this._speakBrowser(clean)
    }
    return { ok: false, engine: 'none', latencyMs: 0 }
  }

  async replaySpeech() {
    if (!this._lastText) return { ok: false }
    if (this._lastAudio && this._ready) {
      this.stopSpeaking()
      await this._playPcm(this._lastAudio.samples, this._lastAudio.sampleRate, this._lastText)
      return { ok: true, engine: 'kittentts' }
    }
    return this.speak(this._lastText)
  }

  stopSpeaking() {
    cancelAnimationFrame(this._raf)
    this._raf = 0
    if (this._source) {
      try {
        this._source.onended = null
        this._source.stop()
        this._source.disconnect()
      } catch {}
      this._source = null
    }
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      try {
        window.speechSynthesis.cancel()
      } catch {}
    }
    this._speaking = false
    this._onLevel?.(0)
    this._onState?.({ speaking: false, caption: '' })
  }

  async _playPcm(samples, sampleRate, caption) {
    const AudioCtx = window.AudioContext || window.webkitAudioContext
    if (!AudioCtx) return this._speakBrowser(caption)
    if (!this._ctx || this._ctx.state === 'closed') this._ctx = new AudioCtx()
    if (this._ctx.state === 'suspended') {
      await this._ctx.resume().catch(() => {})
    }
    const buf = this._ctx.createBuffer(1, samples.length, sampleRate)
    buf.getChannelData(0).set(samples)

    const src = this._ctx.createBufferSource()
    src.buffer = buf
    const analyser = this._ctx.createAnalyser()
    analyser.fftSize = 256
    const data = new Uint8Array(analyser.frequencyBinCount)

    src.connect(analyser)
    analyser.connect(this._ctx.destination)
    this._source = src
    this._speaking = true
    this._onState?.({ speaking: true, caption })

    const pump = () => {
      if (!this._speaking) return
      analyser.getByteTimeDomainData(data)
      let sum = 0
      for (let i = 0; i < data.length; i++) {
        const v = (data[i] - 128) / 128
        sum += v * v
      }
      const level = Math.min(1, Math.sqrt(sum / data.length) * 4)
      this._onLevel?.(level)
      this._raf = requestAnimationFrame(pump)
    }
    this._raf = requestAnimationFrame(pump)

    return new Promise((resolve) => {
      src.onended = () => {
        if (this._source === src) {
          this._source = null
          this._speaking = false
          cancelAnimationFrame(this._raf)
          this._onLevel?.(0)
          this._onState?.({ speaking: false, caption: '' })
        }
        resolve()
      }
      try {
        src.start(0)
      } catch {
        src.onended()
      }
    })
  }

  _speakBrowser(text) {
    if (typeof window === 'undefined' || !window.speechSynthesis) {
      return Promise.resolve({ ok: false, engine: 'none', latencyMs: 0 })
    }
    return new Promise((resolve) => {
      const u = new SpeechSynthesisUtterance(text)
      u.rate = Math.max(0.75, Math.min(1.25, 0.92 * this._speed))
      this._speaking = true
      this._onState?.({ speaking: true, caption: text })
      let tick = 0
      const pulse = () => {
        if (!this._speaking) return
        tick += 0.25
        this._onLevel?.(0.35 + 0.3 * Math.abs(Math.sin(tick)))
        this._raf = requestAnimationFrame(pulse)
      }
      this._raf = requestAnimationFrame(pulse)
      u.onend = u.onerror = () => {
        this._speaking = false
        cancelAnimationFrame(this._raf)
        this._onLevel?.(0)
        this._onState?.({ speaking: false, caption: '' })
        resolve({ ok: true, engine: 'browser-tts', latencyMs: 0 })
      }
      try {
        window.speechSynthesis.speak(u)
      } catch {
        u.onend()
      }
    })
  }

  async disposeTTS() {
    this.stopSpeaking()
    this._lastAudio = null
    this._ready = false
    if (this._ctx && this._ctx.state !== 'closed') {
      await this._ctx.close().catch(() => {})
      this._ctx = null
    }
    if (this._ready) {
      try {
        const { disposeKittenTTS } = await import('../models/kitten-tts-loader.js')
        await disposeKittenTTS()
      } catch {}
    }
  }
}
