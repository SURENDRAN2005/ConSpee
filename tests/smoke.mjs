import assert from 'node:assert/strict'
import { readFileSync as read } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { GLTFLoader } from '../dist/vendor/loaders/GLTFLoader.js'
import { rooms, adapt, recommend } from '../dist/coach.js'
import { analyse, Take, setVolume, getVolume, getAudioDiagnostics, recordAudioState } from '../dist/audio.js'
import { Panel } from '../dist/panel.js'
import * as T from '../dist/vendor/three.module.min.js'
import { compute } from '../dist/checkin.js'

assert.equal(adapt(1, 0, 2, null, null), 0)
assert.equal(adapt(1, 2, 2, null, null), 1)
assert.equal(adapt(1, 2, 2, { flagged: 2, windows: 2 }, { flagged: 0, windows: 2 }), 1)
assert.equal(recommend({ role: 1, log: [], goal: null }), 2)
assert.equal(
  compute({ scenario: 'One-to-one', items: {}, stress: true, anxiety: {} }).suggestion.level,
  'Gentle',
)
for (const r of rooms) {
  const buf = new Uint8Array(gunzipSync(read('dist/rooms/' + r.id + '.glb.bin')))
  const g = (await new GLTFLoader().parseAsync(buf.buffer, '')).scene
  const people = []
  g.traverse((n) => {
    if (/^Listener\d\d$/.test(n.name)) people.push(n.userData.order)
  })
  assert.equal(new Set(people).size, r.max)
  assert.equal(r.prompts.flat().length, 45)
}
console.log('6 environments, 49 listeners, 270 prompts and adaptive rules OK')
for (const sr of [16000, 44100, 48000]) {
  const t = new Take()
  t.push(new Float32Array(sr * 4).fill(0.04), sr)
  assert.ok(Math.abs(t.n - 64000) < 2)
  const r = analyse(t.samples.slice(0, t.n), [{ flags: [false, false, false, false, true] }])
  assert.equal(r.flagged, 0)
  assert.equal(r.counts[4], 1)
}
assert.throws(() => analyse(new Float32Array(48000), []), /little sound/)
const voice = new Float32Array(96000).fill(0.03)
voice.fill(0, 16000, 32000)
const out = analyse(voice, [
  { flags: [true, true, false, false, false] },
  { flags: [false, false, false, false, false] },
])
assert.equal(out.flagged, 1)
assert.equal(out.gaps, 1)
assert.equal(out.quiet, 1)
console.log('Silence, overlapping labels, clip denominator, sample rates and pauses OK')
// Test spatial button projection and pagination without pretending to be a headset.
const ctx = new Proxy(
  {
    measureText: (t) => ({ width: t.length * 19 }),
    createLinearGradient: () => ({ addColorStop() {} }),
  },
  { get: (o, k) => o[k] || (() => {}) },
)
globalThis.document = { createElement: () => ({ getContext: () => ctx }) }
globalThis.Image = class {}
const rig = new T.Group(),
  p = new Panel(rig)
p.anchor.visible = true
let action = -1
p.update(
  {
    title: 'Test',
    desc: 'Test the room controls',
    options: Array.from({ length: 9 }, (_, i) => ({ label: String(i), run: () => (action = i) })),
  },
  (a) => a.run(),
  () => {},
  () => {},
  false,
  false,
  false,
)
rig.updateMatrixWorld(true)
const b = p.boxes.find((v) => v.w > 500)
const ray = new T.Vector3(
  ((b.x + b.w / 2) / 1440 - 0.5) * 1.66,
  ((0.5 - (b.y + b.h / 2) / 920) * 1.66 * 920) / 1440,
  0,
)
const hit = p.point(new T.Vector3(), p.surface.localToWorld(ray).normalize())
hit.id()
assert.equal(action, 0)
p.boxes.at(-1).fn()
assert.equal(p.start, 6)
assert.equal(p.surface.material.side, T.DoubleSide)
let debugCalled = false
p.update(
  {
    title: 'XR Test',
    desc: 'Controller & audio check',
    options: [{ label: 'DisabledBtn', disabled: true, run: () => {} }],
  },
  (a) => a.run(),
  () => {},
  () => {},
  false,
  false,
  false,
  () => (debugCalled = true),
)
const debugBox = p.boxes.find((v) => v.label === 'Debug')
assert.ok(debugBox, 'Debug button should exist when onDebug is provided')
debugBox.fn()
assert.equal(debugCalled, true)
const ctrl = new T.Group()
ctrl.position.set(0, 0, 0)
ctrl.lookAt(p.surface.getWorldPosition(new T.Vector3()))
ctrl.rotateY(Math.PI)
ctrl.updateMatrixWorld(true)
const ctrlHit = p.pointController(ctrl)
assert.ok(ctrlHit && ctrlHit.point, 'pointController should hit panel surface')
p.highlight([ctrlHit.box?.id], [ctrlHit.box?.id])
setVolume(0.75)
assert.equal(getVolume(), 0.75)
recordAudioState({ started: true, completed: false, duration: 1.5, error: '' })
const diag = getAudioDiagnostics()
assert.equal(diag.playbackStarted, true)
assert.equal(diag.volume, 0.75)
console.log('Spatial controls, pointController, debug hook and audio diagnostics OK')
const manifest = JSON.parse(read('dist/manifest.webmanifest'))
for (const icon of manifest.icons) {
  const x = read('dist/' + icon.src)
  assert.equal(icon.sizes, x.readUInt32BE(16) + 'x' + x.readUInt32BE(20))
}
console.log('Install icons OK')
