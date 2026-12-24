import assert from 'node:assert/strict'
import * as T from '../dist/vendor/three.module.min.js'
import {
  HAND_JOINTS,
  PINCH_START_DIST,
  PINCH_RELEASE_DIST,
  TOUCH_ENTER_DIST,
  TOUCH_EXIT_DIST,
  createHandRig,
  updatePinchState,
  updateTouchState,
} from '../dist/hands.js'
import { Panel } from '../dist/panel.js'

// 1. Verify all 25 standard WebXR hand joints are registered
assert.equal(HAND_JOINTS.length, 25)
assert.ok(HAND_JOINTS.includes('wrist'))
assert.ok(HAND_JOINTS.includes('thumb-tip'))
assert.ok(HAND_JOINTS.includes('index-finger-tip'))

// 2. Pinch hysteresis & debounce
const ps = { pinching: false, lastToggle: 0, strength: 0 }
let r = updatePinchState(ps, 0.06, 500)
assert.equal(r.pinching, false)
assert.equal(r.justStarted, false)

r = updatePinchState(ps, PINCH_START_DIST - 0.004, 600)
assert.equal(r.pinching, true)
assert.equal(r.justStarted, true)

// Within hysteresis band (between start and release) stays pinched
r = updatePinchState(ps, (PINCH_START_DIST + PINCH_RELEASE_DIST) / 2, 700)
assert.equal(r.pinching, true)
assert.equal(r.justEnded, false)

// Past release threshold exits pinch
r = updatePinchState(ps, PINCH_RELEASE_DIST + 0.005, 800)
assert.equal(r.pinching, false)
assert.equal(r.justEnded, true)

// Rapid bounce within debounce window is ignored
r = updatePinchState(ps, PINCH_START_DIST - 0.005, 850)
assert.equal(r.pinching, false)
assert.equal(r.justStarted, false)

// Tracking loss (NaN / null) clears pinch gracefully
r = updatePinchState(ps, PINCH_START_DIST - 0.005, 1200)
assert.equal(r.pinching, true)
r = updatePinchState(ps, null, 1250)
assert.equal(r.pinching, false)
assert.equal(r.justEnded, true)

// 3. Direct fingertip touch hysteresis
const ts = { touching: false, lastTouch: 0 }
let tr = updateTouchState(ts, 0.08, 500)
assert.equal(tr.touching, false)
tr = updateTouchState(ts, TOUCH_ENTER_DIST - 0.005, 600)
assert.equal(tr.touching, true)
assert.equal(tr.justTouched, true)
tr = updateTouchState(ts, TOUCH_EXIT_DIST + 0.01, 700)
assert.equal(tr.touching, false)
assert.equal(tr.justReleased, true)

// 4. Virtual hand rig tracks real joint poses & hides cleanly on tracking loss
const rig = new T.Group()
const handRig = createHandRig(rig)
assert.equal(handRig.group.visible, false)
const fakeJoints = {}
for (const name of HAND_JOINTS) {
  fakeJoints[name] = {
    visible: true,
    position: new T.Vector3(0, 1.4, -0.4),
    quaternion: new T.Quaternion(),
    jointRadius: 0.009,
  }
}
fakeJoints['thumb-tip'].position.set(0, 1.4, -0.4)
fakeJoints['index-finger-tip'].position.set(0.01, 1.4, -0.4)
const cam = new T.PerspectiveCamera()
const res = handRig.update({ joints: fakeJoints }, cam, 1000)
assert.equal(res.tracked, true)
assert.equal(res.pinch.pinching, true)
assert.equal(handRig.group.visible, true)

// Tracking loss hides hand rig immediately
fakeJoints['wrist'].visible = false
const lost = handRig.update({ joints: fakeJoints }, cam, 1100)
assert.equal(lost.tracked, false)
assert.equal(handRig.group.visible, false)

// 5. Panel direct fingertip touch (pointWorld) and pinch-drag paging (pageBy)
const ctx = new Proxy(
  {
    measureText: (t) => ({ width: t.length * 19 }),
    createLinearGradient: () => ({ addColorStop() {} }),
  },
  { get: (o, k) => o[k] || (() => {}) },
)
globalThis.document = { createElement: () => ({ getContext: () => ctx }) }
globalThis.Image = class {}
const panel = new Panel(rig)
panel.anchor.visible = true
panel.update(
  {
    title: 'Hand Test',
    desc: 'Pinch or touch a button',
    options: Array.from({ length: 10 }, (_, i) => ({ label: `Item ${i}`, run: () => {} })),
  },
  (a) => a.run(),
  () => {},
  () => {},
  false,
  false,
  false,
)
rig.updateMatrixWorld(true)
const box = panel.boxes.find((b) => b.label === 'Item 0')
const localHit = new T.Vector3(
  ((box.x + box.w / 2) / 1440 - 0.5) * 1.66,
  ((0.5 - (box.y + box.h / 2) / 920) * 1.66 * 920) / 1440,
  0.015,
)
const worldHit = panel.surface.localToWorld(localHit.clone())
const touched = panel.pointWorld(worldHit, 0.06)
assert.ok(touched && touched.label === 'Item 0')
assert.equal(panel.pageBy(1), true)
assert.ok(panel.start > 0)
assert.equal(panel.pageBy(-1), true)
assert.equal(panel.start, 0)

console.log('WebXR hand tracking, pinch/touch hysteresis, pointWorld and pageBy OK')
