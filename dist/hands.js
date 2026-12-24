import * as T from './vendor/three.module.min.js'

// Standard WebXR Hand Input API joint names (25 joints)
export const HAND_JOINTS = [
  'wrist',
  'thumb-metacarpal',
  'thumb-phalanx-proximal',
  'thumb-phalanx-distal',
  'thumb-tip',
  'index-finger-metacarpal',
  'index-finger-phalanx-proximal',
  'index-finger-phalanx-intermediate',
  'index-finger-phalanx-distal',
  'index-finger-tip',
  'middle-finger-metacarpal',
  'middle-finger-phalanx-proximal',
  'middle-finger-phalanx-intermediate',
  'middle-finger-phalanx-distal',
  'middle-finger-tip',
  'ring-finger-metacarpal',
  'ring-finger-phalanx-proximal',
  'ring-finger-phalanx-intermediate',
  'ring-finger-phalanx-distal',
  'ring-finger-tip',
  'pinky-finger-metacarpal',
  'pinky-finger-phalanx-proximal',
  'pinky-finger-phalanx-intermediate',
  'pinky-finger-phalanx-distal',
  'pinky-finger-tip',
]

// Bone segments linking WebXR joints for a lightweight articulated hand
const BONE_PAIRS = [
  ['wrist', 'thumb-metacarpal'],
  ['thumb-metacarpal', 'thumb-phalanx-proximal'],
  ['thumb-phalanx-proximal', 'thumb-phalanx-distal'],
  ['thumb-phalanx-distal', 'thumb-tip'],
  ['wrist', 'index-finger-metacarpal'],
  ['index-finger-metacarpal', 'index-finger-phalanx-proximal'],
  ['index-finger-phalanx-proximal', 'index-finger-phalanx-intermediate'],
  ['index-finger-phalanx-intermediate', 'index-finger-phalanx-distal'],
  ['index-finger-phalanx-distal', 'index-finger-tip'],
  ['wrist', 'middle-finger-metacarpal'],
  ['middle-finger-metacarpal', 'middle-finger-phalanx-proximal'],
  ['middle-finger-phalanx-proximal', 'middle-finger-phalanx-intermediate'],
  ['middle-finger-phalanx-intermediate', 'middle-finger-phalanx-distal'],
  ['middle-finger-phalanx-distal', 'middle-finger-tip'],
  ['wrist', 'ring-finger-metacarpal'],
  ['ring-finger-metacarpal', 'ring-finger-phalanx-proximal'],
  ['ring-finger-phalanx-proximal', 'ring-finger-phalanx-intermediate'],
  ['ring-finger-phalanx-intermediate', 'ring-finger-phalanx-distal'],
  ['ring-finger-phalanx-distal', 'ring-finger-tip'],
  ['wrist', 'pinky-finger-metacarpal'],
  ['pinky-finger-metacarpal', 'pinky-finger-phalanx-proximal'],
  ['pinky-finger-phalanx-proximal', 'pinky-finger-phalanx-intermediate'],
  ['pinky-finger-phalanx-intermediate', 'pinky-finger-phalanx-distal'],
  ['pinky-finger-phalanx-distal', 'pinky-finger-tip'],
]

export const PINCH_START_DIST = 0.024
export const PINCH_RELEASE_DIST = 0.036
export const PINCH_DEBOUNCE_MS = 220
export const TOUCH_ENTER_DIST = 0.028
export const TOUCH_EXIT_DIST = 0.055
export const SCROLL_DRAG_STEP = 0.065

/**
 * Pure pinch state updater with hysteresis and debouncing.
 * Returns { pinching, justStarted, justEnded, strength } where strength is 0..1.
 */
export function updatePinchState(state, distanceMeters, nowMs) {
  if (typeof distanceMeters !== 'number' || !Number.isFinite(distanceMeters)) {
    const wasPinching = state.pinching
    state.pinching = false
    state.strength = 0
    return { pinching: false, justStarted: false, justEnded: wasPinching, strength: 0 }
  }
  const strength = Math.max(0, Math.min(1, 1 - (distanceMeters - PINCH_START_DIST) / 0.05))
  let justStarted = false
  let justEnded = false
  if (!state.pinching && distanceMeters <= PINCH_START_DIST) {
    if (nowMs - state.lastToggle >= PINCH_DEBOUNCE_MS) {
      state.pinching = true
      state.lastToggle = nowMs
      justStarted = true
    }
  } else if (state.pinching && distanceMeters >= PINCH_RELEASE_DIST) {
    state.pinching = false
    state.lastToggle = nowMs
    justEnded = true
  }
  state.strength = strength
  return { pinching: state.pinching, justStarted, justEnded, strength }
}

/**
 * Pure touch state updater with hysteresis for direct fingertip panel touches.
 */
export function updateTouchState(state, signedDistanceMeters, nowMs) {
  if (typeof signedDistanceMeters !== 'number' || !Number.isFinite(signedDistanceMeters)) {
    const wasTouching = state.touching
    state.touching = false
    return { touching: false, justTouched: false, justReleased: wasTouching }
  }
  const absDist = Math.abs(signedDistanceMeters)
  let justTouched = false
  let justReleased = false
  if (!state.touching && absDist <= TOUCH_ENTER_DIST) {
    if (nowMs - state.lastTouch >= PINCH_DEBOUNCE_MS) {
      state.touching = true
      state.lastTouch = nowMs
      justTouched = true
    }
  } else if (state.touching && absDist >= TOUCH_EXIT_DIST) {
    state.touching = false
    justReleased = true
  }
  return { touching: state.touching, justTouched, justReleased }
}

/**
 * Lightweight articulated WebXR Hand Rig for one hand (zero external GLB downloads).
 */
export function createHandRig(parent) {
  const group = new T.Group()
  group.name = 'ConSpeeXRHand'
  group.visible = false
  parent.add(group)

  const jointGeo = new T.SphereGeometry(0.0085, 8, 6)
  const tipGeo = new T.SphereGeometry(0.0105, 10, 8)
  const boneGeo = new T.CylinderGeometry(0.0058, 0.0068, 1, 6)

  // ConSpee palette: Soft Powder Blue / Lavender skin-friendly hand skeleton + Warm Peach tips
  const jointMat = new T.MeshStandardMaterial({
    color: 0xe9e8f8,
    emissive: 0x8db9f0,
    emissiveIntensity: 0.16,
    roughness: 0.45,
    metalness: 0.05,
    transparent: true,
    opacity: 0.92,
  })
  const tipMat = new T.MeshStandardMaterial({
    color: 0xf5b69e,
    emissive: 0x7068ff,
    emissiveIntensity: 0.12,
    roughness: 0.35,
    transparent: true,
    opacity: 0.95,
  })
  const boneMat = new T.MeshStandardMaterial({
    color: 0x8db9f0,
    roughness: 0.55,
    metalness: 0.05,
    transparent: true,
    opacity: 0.78,
  })

  const jointMeshes = {}
  for (const name of HAND_JOINTS) {
    const isTip = name.endsWith('-tip')
    const m = new T.Mesh(isTip ? tipGeo : jointGeo, isTip ? tipMat : jointMat)
    m.visible = false
    group.add(m)
    jointMeshes[name] = m
  }

  const bones = BONE_PAIRS.map(([a, b]) => {
    const m = new T.Mesh(boneGeo, boneMat)
    m.visible = false
    group.add(m)
    return { a, b, mesh: m }
  })

  // Animated pinch-feedback ring centered between thumb-tip and index-tip
  const pinchRing = new T.Mesh(
    new T.RingGeometry(0.011, 0.016, 20),
    new T.MeshBasicMaterial({
      color: 0xf5b69e,
      side: T.DoubleSide,
      transparent: true,
      opacity: 0.0,
      depthTest: false,
      depthWrite: false,
    }),
  )
  pinchRing.renderOrder = 104
  pinchRing.visible = false
  group.add(pinchRing)

  const vA = new T.Vector3()
  const vB = new T.Vector3()
  const mid = new T.Vector3()
  const dir = new T.Vector3()
  const up = new T.Vector3(0, 1, 0)
  const quat = new T.Quaternion()

  const pinchState = { pinching: false, lastToggle: 0, strength: 0 }
  const touchState = { touching: false, lastTouch: 0 }

  function hide() {
    group.visible = false
    pinchRing.visible = false
    pinchState.pinching = false
    pinchState.strength = 0
    touchState.touching = false
  }

  function update(xrHand, camera, nowMs) {
    if (!xrHand?.joints) {
      hide()
      return { tracked: false }
    }
    const wrist = xrHand.joints['wrist']
    const thumbTip = xrHand.joints['thumb-tip']
    const indexTip = xrHand.joints['index-finger-tip']
    if (!wrist?.visible || !thumbTip?.visible || !indexTip?.visible) {
      hide()
      return { tracked: false }
    }

    group.visible = true
    for (const name of HAND_JOINTS) {
      const joint = xrHand.joints[name]
      const mesh = jointMeshes[name]
      if (joint?.visible) {
        mesh.position.copy(joint.position)
        mesh.quaternion.copy(joint.quaternion)
        const radius = joint.jointRadius || (name.endsWith('-tip') ? 0.010 : 0.0085)
        mesh.scale.setScalar(radius / 0.0085)
        mesh.visible = true
      } else {
        mesh.visible = false
      }
    }

    for (const { a, b, mesh } of bones) {
      const ja = jointMeshes[a]
      const jb = jointMeshes[b]
      if (!ja?.visible || !jb?.visible) {
        mesh.visible = false
        continue
      }
      vA.copy(ja.position)
      vB.copy(jb.position)
      const len = vA.distanceTo(vB)
      if (len < 0.001) {
        mesh.visible = false
        continue
      }
      mid.addVectors(vA, vB).multiplyScalar(0.5)
      dir.subVectors(vB, vA).normalize()
      quat.setFromUnitVectors(up, dir)
      mesh.position.copy(mid)
      mesh.quaternion.copy(quat)
      mesh.scale.set(1, len, 1)
      mesh.visible = true
    }

    // Pinch distance & animated feedback ring in rig-local space
    vA.copy(thumbTip.position)
    vB.copy(indexTip.position)
    const pinchDist = vA.distanceTo(vB)
    const pinch = updatePinchState(pinchState, pinchDist, nowMs)

    mid.addVectors(vA, vB).multiplyScalar(0.5)
    pinchRing.position.copy(mid)
    if (camera) pinchRing.lookAt(camera.getWorldPosition(dir))
    const scale = pinch.pinching ? 0.65 : 1.25 - pinch.strength * 0.5
    pinchRing.scale.setScalar(scale)
    pinchRing.material.opacity = pinch.pinching ? 0.95 : pinch.strength * 0.65
    pinchRing.material.color.set(pinch.pinching ? 0xfb732e : 0xf5b69e)
    pinchRing.visible = pinch.strength > 0.1 || pinch.pinching

    // World-space positions for panel hit-testing & drag-scrolling
    const indexWorld = new T.Vector3()
    const thumbWorld = new T.Vector3()
    jointMeshes['index-finger-tip'].getWorldPosition(indexWorld)
    jointMeshes['thumb-tip'].getWorldPosition(thumbWorld)

    return {
      tracked: true,
      pinchDist,
      pinch,
      indexWorld,
      thumbWorld,
      touchState,
    }
  }

  return { group, pinchState, touchState, update, hide }
}
