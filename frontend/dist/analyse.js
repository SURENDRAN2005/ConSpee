import { createModel } from './network.js'
import { dot } from './dsp.js'
const get = async (url, json = false) => {
  const r = await fetch(url)
  if (!r.ok) throw Error('Missing model file')
  return json ? r.json() : r.arrayBuffer()
}
let model
function prepare() {
  return (model ??= Promise.all([
    get('./speech.json', true),
    get('./speech.f16'),
    get('./kernel.wasm').catch(() => null),
  ])
    .then((a) => createModel(...a))
    .catch((e) => {
      model = null
      throw e
    }))
}
self.onmessage = async ({ data: { id, x } }) => {
  try {
    if (!x) {
      await prepare()
      return
    }
    if (dot(x, x) / x.length < 1e-6) {
      postMessage({ id, quiet: true })
      return
    }
    const net = await prepare()
    const { flags, scores } = net.predict(x)
    postMessage({ id, flags, scores })
  } catch {
    if (id) postMessage({ id, error: true })
  }
}
