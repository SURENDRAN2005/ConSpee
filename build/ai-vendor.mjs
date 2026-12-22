import fs from 'node:fs'
import path from 'node:path'
import { build } from 'esbuild'

const outDir = path.resolve('dist/vendor/ai')
fs.mkdirSync(outDir, { recursive: true })

// 1. Copy Transformers.js browser bundle + ONNX Runtime Web WASM assets
const copies = [
  ['node_modules/@huggingface/transformers/dist/transformers.web.min.js', 'transformers.web.min.js'],
  ['node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.mjs', 'ort-wasm-simd-threaded.jsep.mjs'],
  ['node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.wasm', 'ort-wasm-simd-threaded.jsep.wasm'],
  ['node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.mjs'],
  ['node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm', 'ort-wasm-simd-threaded.wasm'],
]
for (const [src, name] of copies) {
  fs.copyFileSync(src, path.join(outDir, name))
}

// 2. Bundle kitten-tts-js + onnxruntime-web + phonemizer for browser ESM
const entry = `
export { KittenTTS } from '../node_modules/kitten-tts-js/src/kitten-tts.js';
export { loadNpz } from '../node_modules/kitten-tts-js/src/npz-loader.js';
export { TextCleaner, basic_english_tokenize } from '../node_modules/kitten-tts-js/src/text-cleaner.js';
export { TextPreprocessor } from '../node_modules/kitten-tts-js/src/preprocess.js';
export { phonemize } from '../node_modules/kitten-tts-js/src/phonemizer.js';
export { RawAudio } from '../node_modules/kitten-tts-js/src/audio.js';
import * as ort from 'onnxruntime-web';
export { ort };
`
const tmpEntry = path.resolve('build/.kitten-entry.mjs')
fs.writeFileSync(tmpEntry, entry)
try {
  await build({
    entryPoints: [tmpEntry],
    bundle: true,
    minify: true,
    format: 'esm',
    platform: 'browser',
    outfile: path.join(outDir, 'kitten-tts.js'),
    external: ['onnxruntime-node', 'fs', 'path', 'os', 'stream', 'url', 'crypto', 'module', 'node:*'],
  })
} finally {
  fs.rmSync(tmpEntry, { force: true })
}

for (const f of fs.readdirSync(outDir)) {
  const sz = fs.statSync(path.join(outDir, f)).size
  console.log('AI vendor:', f, sz, 'bytes')
}
