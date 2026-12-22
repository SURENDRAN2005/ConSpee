import fs from 'node:fs'
import { createHash } from 'node:crypto'
const names = fs
  .readdirSync('dist', { recursive: true })
  .filter(
    (p) =>
      fs.statSync('dist/' + p).isFile() &&
      p !== 'sw.js' &&
      !p.endsWith('.txt') &&
      !p.replaceAll('\\', '/').startsWith('vendor/ai/'),
  )
  .map((p) => './' + p.replaceAll('\\', '/'))
  .sort()
const main = names.filter(
  (p) => !/rooms\/|vendor\/|world.js|panel.js|f16|kernel.wasm|speech.json|network.js|analyse.js|ai\/models\/|ai\/workers\//.test(p),
)
const contents = fs.readFileSync('build/sw.in', 'utf8')
const hash = createHash('sha256').update(contents)
for (const n of names) hash.update(n).update(fs.readFileSync('dist/' + n))
fs.writeFileSync(
  'dist/sw.js',
  'const cacheName="conspee-' +
    hash.digest('hex').slice(0, 14) +
    '", main=' +
    JSON.stringify(main) +
    ', assets=' +
    JSON.stringify(names) +
    '\n' +
    contents,
)
console.log(
  'Core and full sizes',
  ...[main, names].map((files) => files.reduce((n, p) => n + fs.statSync('dist/' + p).size, 0)),
)
