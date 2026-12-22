// ConSpee port of the supplied ANSIT M1 ensemble for full 48,000-sample clips.
import { dot, unit, features, secondary } from './dsp.js'
const vec = (n) => new Float32Array(n),
  seq = (n, f) => Array.from({ length: n }, (_, i) => f(i))
const sig = (x) => 1 / (1 + Math.exp(-x)),
  add = (a, b) => a.map((r, i) => r.map((x, j) => x + b[i][j]))
function gelu(v) {
  const x = Math.abs(v) / Math.SQRT2,
    t = 1 / (1 + 0.3275911 * x)
  const erfc =
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
    t *
    Math.exp(-x * x)
  return v * (v < 0 ? erfc / 2 : 1 - erfc / 2)
}
function act(a) {
  for (const r of a) for (let j = 0; j < r.length; j++) r[j] = gelu(r[j])
  return a
}
function soft(r) {
  const m = Math.max(...r),
    y = r.map((v) => Math.exp(v - m)),
    s = y.reduce((a, b) => a + b, 0)
  return y.map((v) => v / s)
}
function cat(...list) {
  const n = list.reduce((s, a) => a[0].length + s, 0)
  return list[0].map((_, i) => {
    const r = vec(n)
    let p = 0
    for (const a of list) {
      r.set(a[i], p)
      p += a[i].length
    }
    return r
  })
}
function maps(x, smooth) {
  const z = x.map(unit),
    r = x.map(() => vec(smooth ? 15 : 12))
  ;[5, 10, 25, 50, 100].forEach((lag, l) => {
    const h = [1, 2, 4, 7, 12][l],
      p = l * (smooth ? 3 : 2)
    for (let i = lag; i < r.length; i++) {
      r[i][p] = dot(z[i], z[i - lag])
      r[i][p + (smooth ? 2 : 1)] = 1
    }
    if (smooth)
      for (let i = lag; i < r.length; i++) {
        const lo = Math.max(lag, i - h),
          hi = Math.min(r.length, i + h + 1)
        for (let j = lo; j < hi; j++) r[i][p + 1] += r[j][p] / (hi - lo)
      }
  })
  if (!smooth)
    x.forEach((row, i) =>
      row.forEach((v, k) => {
        r[i][10] -= (v * Math.log(Math.max(1e-8, v))) / Math.log(64)
        if (i) r[i][11] += 0.5 * Math.abs(v - x[i - 1][k])
      }),
    )
  return r
}
export async function createModel({ index, fusion }, data, kernel) {
  let fast
  try {
    fast = (await WebAssembly.instantiate(kernel)).instance.exports
  } catch {}
  const raw = new Uint16Array(data),
    w = fast ? new Float32Array(fast.memory.buffer) : vec(raw.length)
  const lut = vec(65536)
  for (let i = 0; i < 65536; i++) {
    let e = (i >>> 10) & 31,
      m = i & 1023
    lut[i] = (i & 32768 ? -1 : 1) * (e ? (1 + m / 1024) * 2 ** (e - 15) : m / 16777216)
  }
  for (let i = 0; i < raw.length; i++) w[i] = lut[raw[i]]
  const v = {}
  for (const [key, [p, o, d = 1]] of Object.entries(index)) {
    if (p + o * d > raw.length) throw Error('Incomplete model')
    v[key] = w.subarray(p, p + o * d)
  }
  const src = raw.length + 16,
    dst = src + 200000
  function matrix(rows, key, bkey) {
    const [ptr, out, dim] = index[key],
      b = v[bkey],
      N = rows.length
    if (dim !== rows[0].length || N * dim > 200000 || N * out > 150000) throw Error(key + ' shape')
    const result = seq(N, () => vec(out))
    if (fast && out % 16 === 0) {
      for (let i = 0; i < N; i++) w.set(rows[i], src + i * dim)
      fast.linear(src * 4, ptr * 4, dst * 4, N, dim, out)
      for (let i = 0, p = dst; i < N; i++, p += out) result[i].set(w.subarray(p, p + out))
    } else if (out % 16 === 0) {
      for (let i = 0; i < N; i++) {
        const row = rows[i],
          res = result[i]
        let p = ptr
        for (let j = 0; j < out; j += 16)
          for (let k = 0; k < dim; k++) {
            const x = row[k]
            for (let l = j; l < j + 16; l++) res[l] += x * w[p++]
          }
      }
    } else {
      for (let i = 0; i < N; i++)
        for (let j = 0; j < out; j++)
          result[i][j] = dot(rows[i], w.subarray(ptr + j * dim, ptr + (j + 1) * dim))
    }
    if (b) for (let i = 0; i < N; i++) for (let j = 0; j < out; j++) result[i][j] += b[j]
    return result
  }
  const lin = (a, k) => matrix(a, k + '.weight', k + '.bias')
  function norm(rows, k) {
    const s = v[k + '.weight'],
      b = v[k + '.bias'],
      m = v[k + '.running_mean'],
      q = v[k + '.running_var']
    if (m) return rows.map((r) => r.map((x, j) => ((x - m[j]) / Math.sqrt(q[j] + 1e-5)) * s[j] + b[j]))
    return rows.map((r) => {
      let mu = 0,
        t = 0
      for (let i = 0; i < r.length; i++) mu += r[i]
      mu /= r.length
      for (let i = 0; i < r.length; i++) t += (r[i] - mu) ** 2
      const gain = 1 / Math.sqrt(t / r.length + 1e-5)
      return r.map((x, j) => (x - mu) * gain * s[j] + b[j])
    })
  }
  const proj = (x, k) => act(norm(lin(x, k + '.0'), k + '.1'))
  function conv(x, k, size, dil = 1, stride = 1) {
    const n = x[0].length
    return lin(
      seq(Math.ceil(x.length / stride), (i) => {
        const r = vec(n * size)
        for (let j = 0; j < size; j++) {
          const a = x[stride * i + (j - (size >> 1)) * dil]
          if (a) r.set(a, j * n)
        }
        return r
      }),
      k,
    )
  }
  function recurrent(x, layer, reverse) {
    const key = 'context_encoder.gru.',
      tail = '_l' + layer + (reverse ? '_reverse' : '')
    const inputs = matrix(x, key + 'weight_ih' + tail, key + 'bias_ih' + tail)
    const y = new Array(x.length),
      state = vec(128)
    for (let i = 0; i < x.length; i++) {
      const j = reverse ? x.length - i - 1 : i,
        r = inputs[j]
      const h = matrix([state], key + 'weight_hh' + tail, key + 'bias_hh' + tail)[0]
      for (let d = 0; d < 128; d++) {
        const z = sig(r[128 + d] + h[128 + d]),
          n = Math.tanh(r[256 + d] + sig(r[d] + h[d]) * h[256 + d])
        state[d] = z * state[d] + (1 - z) * n
      }
      y[j] = state.slice()
    }
    return y
  }
  function eaf(x) {
    const [mel, t] = features(x, v['acoustic_extractor.window'], v['acoustic_extractor.mel_filterbank'])
    const d = 'dual_encoder.',
      m = norm(mel, d + 'acoustic_norm')
    const ac = proj(
      cat(...[3, 5, 7].map((k, i) => act(conv(m, d + 'cnn_branches.' + i, k)))),
      d + 'acoustic_projection',
    )
    const tp = d + 'temporal_projection.',
      time = norm(lin(act(lin(t, tp + '0')), tp + '2'), tp + '3')
    let a = proj(cat(ac, time), d + 'fusion')
    for (let i = 0; i < 7; i++) {
      const k = 'context_encoder.tcn.' + i + '.'
      a = add(
        a,
        lin(act(conv(act(lin(norm(a, k + 'norm'), k + 'down')), k + 'conv', 3, 1 << i)), k + 'up'),
      )
    }
    let u = a
    for (let i = 0; i < 2; i++) u = cat(recurrent(u, i, false), recurrent(u, i, true))
    const ctx = norm(add(a, u), 'context_encoder.out_norm')
    const g = 'acoustic_evidence.',
      local = proj(ac, g + 'local_projection'),
      rep = maps(local, true)
    const dur = t.map((r) => Float32Array.from([2, 3, 5, 7, 8, 9, 10, 11], (j) => r[j]))
    const ae = proj(
      cat(
        local,
        proj(rep, g + 'repetition_projection'),
        proj(dur, g + 'duration_projection'),
        proj(ctx, g + 'context_projection'),
      ),
      g + 'fusion',
    )
    const s = 'speech_pattern.',
      prob = lin(proj(ctx, s + 'unit_projection'), s + 'unit_classifier').map(soft)
    const units = matrix(prob, s + 'unit_embeddings'),
      pat = maps(prob, false)
    const sequence = act(norm(conv(units, s + 'sequence_conv', 5), s + 'sequence_norm'))
    const pe = proj(cat(units, sequence, proj(pat, s + 'pattern_projection')), s + 'fusion')
    const f = 'adaptive_fusion.',
      A = proj(ae, f + 'acoustic_projection'),
      P = proj(pe, f + 'pattern_projection')
    const diff = A.map((r, i) => r.map((y, j) => Math.abs(y - P[i][j]))),
      prod = A.map((r, i) => r.map((y, j) => y * P[i][j]))
    const gate = lin(
      proj(
        cat(A, P, diff, prod, proj(ctx, f + 'context_projection'), rep, dur, pat),
        f + 'gate_network',
      ),
      f + 'gate_network.4',
    )
    return seq(5, (c) => {
      const head = 'classification_head.',
        k = head + 'classifiers.' + c
      const rows = A.map((r, i) => {
        const z = sig(gate[i][c])
        return r.map((a, j) => z * a + (1 - z) * P[i][j])
      })
      const att = soft(lin(rows, head + 'attention.' + c).map((r) => r[0])),
        pool = vec(128)
      for (let i = 0; i < rows.length; i++) for (let j = 0; j < 128; j++) pool[j] += rows[i][j] * att[i]
      return lin(act(lin([pool], k + '.0')), k + '.3')[0][0]
    })
  }
  function retrace(x) {
    const z = secondary(x)
    let a = act(
      norm(
        cat(
          conv(
            z.map((r) => r.subarray(0, 48)),
            'rt.spectral',
            5,
            1,
            2,
          ),
          conv(
            z.map((r) => r.subarray(48)),
            'rt.pattern',
            5,
            1,
            2,
          ),
        ),
        'rt.start.0',
      ),
    )
    for (let i = 0; i < 5; i++) {
      const k = 'rt.blocks.' + i + '.'
      a = add(a, lin(act(norm(conv(norm(a, k + 'norm'), k + 'f.0', 3, 1 << i), k + 'f.1')), k + 'f.4'))
    }
    const y = lin(act(norm(a, 'rt.bottom.0')), 'rt.project')
    return seq(5, (j) =>
      dot(
        y.map((r) => r[j]),
        soft(y.map((r) => r[j + 5])),
      ),
    )
  }
  return {
    simd: !!fast,
    predict(x) {
      if (x.length !== 48000) throw Error('Expected 3 seconds')
      const logits = [...eaf(x), ...retrace(x)].map((v) => Math.max(-13.81551, Math.min(13.81551, v)))
      const scores = fusion.weights.map((r, i) => sig(dot(r, logits) + fusion.bias[i]))
      if (!scores.every(Number.isFinite)) throw Error('Invalid scores')
      return { scores, flags: scores.map((s, j) => s >= fusion.thresholds[j]), logits }
    },
  }
}
