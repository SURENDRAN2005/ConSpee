import { readFileSync as read } from 'node:fs'
import { createModel } from '../dist/network.js'
const bin = (p) => new Uint8Array(read(p)).buffer
const net = await createModel(
  JSON.parse(read('dist/speech.json')),
  bin('dist/speech.f16'),
  bin('dist/kernel.wasm'),
)
console.log('SIMD', net.simd)
const x = new Float32Array(bin(process.argv[2]))
const results = []
for (let i = 0; i < x.length; i += 48000) {
  const start = performance.now()
  const { scores, flags } = net.predict(x.slice(i, i + 48000))
  console.log(
    Math.round(performance.now() - start) + ' ms',
    scores.map((s) => s.toFixed(5)),
    flags,
  )
  results.push(scores)
}
if (process.argv[3]) {
  const ref = JSON.parse(read(process.argv[3]))
  const delta = Math.max(...results.flat().map((v, j) => Math.abs(v - ref.flat()[j])))
  console.log('Max absolute difference', delta)
  if (!(delta < 0.01)) process.exitCode = 1
}
