export class SpeechInputAdapter {
  constructor() {
    this._recognition = null
    this._listening = false
  }

  supportsSpeechRecognition() {
    return typeof window !== 'undefined' && Boolean(window.SpeechRecognition || window.webkitSpeechRecognition)
  }

  isListening() {
    return this._listening
  }

  startDictation({ onInterim, onFinal, onError, onEnd } = {}) {
    const SR = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition)
    if (!SR) {
      onError?.('Browser speech transcription is unavailable on this device. Please type your reply or use microphone practice.')
      return false
    }
    this.stopDictation()
    const rec = new SR()
    rec.lang = 'en-US'
    rec.interimResults = true
    rec.maxAlternatives = 1
    this._recognition = rec
    this._listening = true
    let finalText = ''

    rec.onresult = (event) => {
      let interim = ''
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const transcript = event.results[i][0]?.transcript || ''
        if (event.results[i].isFinal) finalText += transcript + ' '
        else interim += transcript
      }
      if (interim) onInterim?.(finalText + interim)
      if (finalText.trim()) onFinal?.(finalText.trim())
    }
    rec.onerror = (e) => {
      this._listening = false
      onError?.(
        e.error === 'not-allowed'
          ? 'Microphone permission was denied. You can type your reply instead.'
          : 'Speech transcription unavailable (' + e.error + '). Please type your reply.',
      )
    }
    rec.onend = () => {
      this._listening = false
      onEnd?.(finalText.trim())
    }
    try {
      rec.start()
      return true
    } catch {
      this._listening = false
      onError?.('Could not start speech transcription. Please type your reply.')
      return false
    }
  }

  stopDictation() {
    if (this._recognition) {
      try {
        this._recognition.stop()
      } catch {}
      this._recognition = null
    }
    this._listening = false
  }
}
