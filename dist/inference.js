import manifest from './weights.js'
import { tokens } from './questions.js'

const vector = n => new Float32Array(n)
const sigmoid = x => 1 / (1 + Math.exp(-x))
const relu = x => Math.max(0, x)
const add = (x, y) => x.map((v, i) => v + y[i])
export function softmax(scores, mask = scores.map(() => true)) {
  const max = Math.max(...scores.filter((_, i) => mask[i]))
  const exp = scores.map((v, i) => mask[i] ? Math.exp(v - max) : 0)
  const total = exp.reduce((a, b) => a + b, 0)
  return exp.map(x => total ? x / total : 0)
}

function unpack(kind, buffer) {
  const { index, size } = manifest[kind]
  if (buffer.byteLength !== size * 2) throw Error('Incomplete practice model')
  const lut = vector(65536)
  for (let i = 0; i < lut.length; i++) {
    const e = (i >>> 10) & 31
    lut[i] = (i & 32768 ? -1 : 1) * (e ? (1 + i % 1024 / 1024) * 2 ** (e - 15) : i / 16777216)
  }
  const floats = Float32Array.from(new Uint16Array(buffer), v => lut[v])
  const w = {}
  for (const [name, [start, rows, cols = 1]] of Object.entries(index)) {
    w[name] = floats.subarray(start, start + rows * cols)
  }
  function dense(x, matrix, bias) {
    const weights = w[matrix], out = w[bias].slice()
    if (out.length * x.length !== weights.length) throw Error('Invalid shape for ' + matrix)
    for (let i = 0, p = 0; i < out.length; i++) {
      let v = out[i]
      for (let j = 0; j < x.length; j++) v += weights[p++] * x[j]
      out[i] = v
    }
    return out
  }
  function norm(x, k) {
    const mean = x.reduce((a, b) => a + b, 0) / x.length
    const std = Math.sqrt(x.reduce((a, v) => a + (v - mean) ** 2, 0) / x.length + 1e-5)
    return x.map((v, i) => ((v - mean) / std) * w[k + '.weight'][i] + w[k + '.bias'][i])
  }
  function embed(name, i) {
    const key = name + '.weight'
    const width = index[key][2]
    return w[key].subarray(i * width, (i + 1) * width)
  }
  const linear = (x, key) => dense(x, key + '.weight', key + '.bias')
  return { linear, norm, embed, dense }
}

export function personalModel(buffer) {
  const { linear, norm, embed, dense } = unpack('personal', buffer)
  function fuse(inputs, mask) {
    const context = vector(516)
    inputs.forEach((x, i) => {
      if (mask[i]) context.set(linear(x, 'fusion.proj.' + i).map(Math.tanh), i * 128)
    })
    context.set(mask, 512)
    const gate = linear(context, 'fusion.gate.0').map(Math.tanh)
    const alpha = softmax([...linear(gate, 'fusion.gate.2')], mask)
    const z = vector(128)
    for (let i = 0; i < 4; i++)
      for (let j = 0; j < 128; j++) z[j] += alpha[i] * context[i * 128 + j]
    return { Z: [...(mask.some(Boolean) ? norm(z, 'fusion.norm') : z)], alpha }
  }
  const embedding = i => embed('ranking.scenario', i)
  function score(z, i) {
    const x = [...z, ...embedding(i)]
    const h = linear(x, 'ranking.mlp.0').map(relu)
    return sigmoid(linear(linear(h, 'ranking.mlp.2').map(relu), 'ranking.mlp.4')[0])
  }
  function update(x, prev) {
    const old = prev?.length === 8 && prev.every(Number.isFinite) ? prev : vector(8)
    const a = dense(x, 'control.gru.weight_ih', 'control.gru.bias_ih')
    const b = dense(old, 'control.gru.weight_hh', 'control.gru.bias_hh')
    const userState = Array.from(old, (v, j) => {
      const r = sigmoid(a[j] + b[j])
      const z = sigmoid(a[j + 8] + b[j + 8])
      return z * v + (1 - z) * Math.tanh(a[j + 16] + r * b[j + 16])
    })
    const logits = linear(linear(userState, 'control.head.0').map(relu), 'control.head.2')
    return { userState, logits: [...logits] }
  }
  return { fuse, embedding, score, update }
}

function attend(query, memory) {
  const out = vector(256)
  for (let offset = 0; offset < 256; offset += 64) {
    const scores = memory.map(kv => {
      let s = 0
      for (let i = offset; i < offset + 64; i++) s += query[i] * kv[256 + i]
      return s / 8
    })
    const weights = softmax(scores)
    memory.forEach((kv, j) => {
      for (let i = offset; i < offset + 64; i++) out[i] += weights[j] * kv[512 + i]
    })
  }
  return out
}

export function questionModel(buffer) {
  const { linear, norm, embed, dense } = unpack('questions', buffer)
  const vocab = manifest.vocab
  const project = (x, k) => dense(x, k + '.in_proj_weight', k + '.in_proj_bias')
  function start(z, context) {
    const memory = [linear(z, 'state'), ...context.map((v, i) => embed('context.' + i, v))]
    const layers = Array.from({ length: 4 }, (_, i) => {
      const key = 'layers.' + i + '.'
      return { key, past: [], cross: memory.map(m => project(m, key + 'multihead_attn')) }
    })
    let position = 0
    // Cache only previous and current keys/values. Future tokens are inaccessible.
    return function step(token) {
      let x = add(embed('word', token), embed('position', position++))
      for (const { key, past, cross } of layers) {
        const q = project(x, key + 'self_attn')
        past.push(q)
        x = norm(add(x, linear(attend(q, past), key + 'self_attn.out_proj')), key + 'norm1')
        const y = project(x, key + 'multihead_attn')
        x = norm(add(x, linear(attend(y, cross), key + 'multihead_attn.out_proj')), key + 'norm2')
        const ff = linear(linear(x, key + 'linear1').map(relu), key + 'linear2')
        x = norm(add(x, ff), key + 'norm3')
      }
      return linear(x, 'out')
    }
  }
  function generate(z, context, allowed) {
    let paths = allowed.map(text => ({ text, ids: [...tokens(text).map(t => vocab.indexOf(t)), 2] }))
      .filter(p => !p.ids.includes(-1) && p.ids.length <= 32)
    if (!paths.length) return null
    const step = start(z, context)
    let previous = 1
    for (let pos = 0; pos < 32; pos++) {
      if (paths.length === 1) return paths[0].text
      const logits = step(previous)
      const options = [...new Set(paths.map(p => p.ids[pos]))]
      const p = softmax(options.map(i => logits[i]))
      previous = options[p.indexOf(Math.max(...p))]
      paths = paths.filter(item => item.ids[pos] === previous)
      if (previous === 2) return paths[0]?.text
    }
    return null
  }
  return { generate, start }
}
