// Left-aligned frames. Silence inside an utterance remains part of the features.
const F = Float32Array,
  vec = (n) => new F(n),
  seq = (n, f) => Array.from({ length: n }, (_, i) => f(i))
export function dot(a, b) {
  let v = 0
  for (let i = 0; i < a.length; i++) v += a[i] * b[i]
  return v
}
export function unit(a) {
  const l = Math.max(1e-8, Math.sqrt(dot(a, a)))
  return a.map((v) => v / l)
}
const clip = (x) => Math.min(4, Math.max(-4, x))
const cos = seq(256, (i) => Math.cos((Math.PI * i) / 256)),
  sin = seq(256, (i) => Math.sin((Math.PI * i) / 256))
function fft(r) {
  const im = new Float64Array(512)
  for (let i = 1, j = 0; i < 512; i++) {
    let k = 256
    while (j & k) {
      j ^= k
      k >>= 1
    }
    j ^= k
    if (i < j) {
      const t = r[i]
      r[i] = r[j]
      r[j] = t
    }
  }
  for (let h = 1; h < 512; h *= 2)
    for (let i = 0; i < 512; i += h * 2)
      for (let j = i, k = 0; j < i + h; j++, k += 256 / h) {
        const p = j + h,
          a = r[p] * cos[k] + im[p] * sin[k],
          b = im[p] * cos[k] - r[p] * sin[k]
        r[p] = r[j] - a
        im[p] = im[j] - b
        r[j] += a
        im[j] += b
      }
  return im
}
function spectrum(x, w) {
  const p = new Float64Array(512)
  for (let i = 0; i < w.length; i++) p[i] = x[i] * w[i]
  const a = fft(p)
  for (let i = 0; i < 512; i++) p[i] = p[i] ** 2 + a[i] ** 2
  return p
}
function mel(p, bank, n) {
  const b = vec(n)
  for (let i = 0; i < n; i++) {
    let v = 0
    for (let j = 0; j < 257; j++) v += bank[i * 257 + j] * p[j]
    b[i] = v
  }
  return b
}
function pitch(x) {
  let mean = 0
  for (let i = 0; i < 640; i++) mean += x[i] / 640
  const a = x.map((v) => v - mean),
    energy = new Float64Array(641),
    score = vec(202)
  for (let i = 0; i < 640; i++) energy[i + 1] = energy[i] + a[i] * a[i]
  for (let k = 39; k <= 201; k++) {
    let c = 0
    for (let i = k; i < 640; i++) c += a[i] * a[i - k]
    score[k] = Math.min(1, c / Math.sqrt(Math.max(1e-12, energy[640 - k] * (energy[640] - energy[k]))))
  }
  let best = 0
  const peaks = []
  for (let k = 40; k <= 200; k++)
    if (score[k] >= score[k - 1] && score[k] > score[k + 1]) {
      peaks.push(k)
      best = Math.max(best, score[k])
    }
  const hit = peaks.find((k) => score[k] >= 0.9 * best)
  return hit ? [score[hit] >= 0.6 ? 40 / hit : 0, score[hit]] : [0, 0]
}
export function features(x, w, bank) {
  const tm = [],
    ac = []
  let low = 0,
    voiced = 0,
    prev,
    fp = 0,
    ep = 0
  for (let i = 0; i + 400 <= x.length; i += 160) {
    const frame = x.subarray(i, i + 400),
      p = spectrum(frame, w).subarray(0, 257)
    ac.push(mel(p, bank, 80).map((t) => Math.log(Math.max(1e-10, t))))
    const rms = Math.sqrt(dot(frame, frame) / 400),
      e = Math.max(0, 1 + Math.log10(Math.max(1e-8, rms)) / 4)
    const avail = i >= 120 && i + 520 <= x.length
    const [f, s] = avail && rms >= 0.005 ? pitch(x.subarray(i - 120, i + 520)) : [0, 0]
    low = rms < 0.015 ? low + 1 : 0
    voiced = f ? voiced + 1 : 0
    let z = 0,
      flux = 0,
      cen = 0,
      total = 0
    for (let k = 1; k < 400; k++) if (frame[k] >= 0 != frame[k - 1] >= 0) z++
    for (let k = 0; k < 257; k++) total += p[k]
    for (let k = 0; k < 257; k++) {
      p[k] /= Math.max(1e-12, total)
      cen += (p[k] * k) / 256
      if (prev) flux += Math.abs(p[k] - prev[k]) * 0.5
    }
    tm.push(
      F.of(
        f,
        fp && f ? f - fp : 0,
        e,
        i ? e - ep : 0,
        z / 399,
        flux,
        cen,
        s,
        !!f,
        low / 300,
        voiced / 300,
        avail,
      ),
    )
    prev = p
    fp = f
    ep = e
  }
  return [ac, tm]
}
const win = F.from(seq(512, (i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / 512)))
const melpoint = (f) => 2595 * Math.log10(1 + f / 700)
const edges = seq(
  50,
  (i) => 700 * (10 ** ((melpoint(60) + ((melpoint(8000) - melpoint(60)) * i) / 49) / 2595) - 1),
)
const bank = F.from(
  seq(48 * 257, (i) => {
    const j = Math.floor(i / 257),
      x = (i % 257) * 31.25
    return Math.max(
      0,
      Math.min(
        (x - edges[j]) / (edges[j + 1] - edges[j]),
        (edges[j + 2] - x) / (edges[j + 2] - edges[j + 1]),
      ),
    )
  }),
)
const lags = [1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 14, 16, 18, 20, 22, 25, 28, 32, 36, 40, 45, 50, 55, 60]
function half(v) {
  if (Math.f16round) return Math.f16round(v)
  const step = 2 ** Math.max(-24, Math.floor(Math.log2(Math.abs(v))) - 10)
  return Math.round(v / step) * step
}
export function secondary(x) {
  const z = [],
    extras = [],
    avg = vec(48)
  let mean = 0
  for (let i = 0; i + 512 <= x.length; i += 320) {
    const a = x.subarray(i, i + 512),
      p = spectrum(a, win),
      b = mel(p, bank, 48)
    let sum = 0,
      c = 0,
      r = 0,
      str = -Infinity,
      lag = 0
    for (let k = 0; k < 48; k++) {
      sum += b[k]
      c += (b[k] * k) / 48
      b[k] = Math.log(Math.max(1e-7, b[k]))
      avg[k] += b[k] / 149
    }
    z.push(b)
    fft(p)
    for (let k = 40; k <= 200; k++)
      if (p[k] > str) {
        str = p[k]
        lag = k
      }
    str /= Math.max(512e-7, p[0])
    for (let k = 1; k < 512; k++) if (a[k - 1] * a[k] < 0) r++
    const log = 0.5 * Math.log(Math.max(1e-10, dot(a, a) / 512))
    mean += log / 149
    extras.push([log, 0, str, (str * 40) / lag, (r * 3) / 511, (2 * c) / Math.max(1e-7, sum), 0, 0])
  }
  const norm = z.map((a) => a.map((v, j) => clip((v - avg[j]) / 3.5)))
  const shape = norm.map((a) => {
    const m = a.reduce((p, c) => p + c, 0) / 48
    return unit(a.map((v) => v - m))
  })
  return norm.map((a, i) => {
    const e = extras[i]
    e[0] -= mean
    e[1] = i ? e[0] - extras[i - 1][0] / 0.6 : 0
    e[6] = +(e[0] < -1.5)
    e[0] *= 0.6
    if (i) for (let j = 0; j < 48; j++) e[7] += (a[j] - norm[i - 1][j]) ** 2 / 48
    return F.from(
      [...a, ...lags.map((l) => (i >= l ? dot(shape[i], shape[i - l]) : 0)), ...e.map(clip)],
      half,
    )
  })
}
export function summary(x) {
  const energy = []
  for (let t = 0; t + 320 <= x.length; t += 320) {
    const f = x.subarray(t, t + 320)
    energy.push(Math.sqrt(dot(f, f) / 320))
  }
  const cut = Math.max(0.002, 0.07 * [...energy].sort((a, b) => a - b)[Math.floor(0.95 * energy.length)])
  let active = 0,
    gaps = 0,
    quiet = 0,
    last = -1,
    syllables = 0,
    lastPeak = -6,
    armed = true
  energy.forEach((v, i) => {
    if (v > cut) {
      active++
      if (last >= 0 && i - last >= 14) {
        gaps++
        quiet += i - last - 1
      }
      if (armed && v > cut * 1.35 && i - lastPeak >= 6 && (i === 0 || v >= energy[i - 1])) {
        syllables++
        lastPeak = i
        armed = false
      }
      last = i
    } else {
      armed = true
    }
    if (!armed && i > 0 && v < energy[i - 1] * 0.72) armed = true
  })
  const activeSec = active / 50
  const rate = activeSec >= 0.5 ? Math.round((syllables * 60) / activeSec) : 0
  return { seconds: x.length / 16000, active: activeSec, gaps, quiet: quiet / 50, syllables, rate }
}
