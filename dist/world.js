import { software } from './software.js'
import * as T from './vendor/three.module.min.js'
import { GLTFLoader } from './vendor/loaders/GLTFLoader.js'
import { Panel } from './panel.js'
import { createHandRig, updateTouchState, SCROLL_DRAG_STEP } from './hands.js'
const rad = Math.PI / 180
const clamp = T.MathUtils.clamp
const loader = new GLTFLoader()
async function readRoom(item) {
  const req = await fetch('./rooms/' + item.id + '.glb.bin')
  if (!req.ok) throw Error('Room is missing')
  const bytes = await req.arrayBuffer()
  const raw = await new Response(
    new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')),
  ).arrayBuffer()
  return (await loader.parseAsync(raw, '')).scene
}
function dispose(root) {
  const store = new Set()
  root.traverse((n) => {
    if (n.isMesh) {
      store.add(n.geometry)
      store.add(n.material)
    }
  })
  store.forEach((x) => x.dispose())
}
export function init(notify) {
  const canvas = document.createElement('canvas')
  canvas.tabIndex = 0
  canvas.setAttribute('aria-label', 'Look around with arrow keys or drag. Home resets the view.')
  let desired = null,
    number = 0,
    loading = null,
    onEnd
  const fire = (fn) => fn()
  if (
    !canvas.getContext('webgl2', {
      antialias: true,
      xrCompatible: true,
      powerPreference: 'high-performance',
    })
  )
    return software(canvas, readRoom, notify)
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
  renderer.setPixelRatio(Math.min(devicePixelRatio, innerWidth < 680 ? 1.35 : 1.55))
  renderer.xr.enabled = true
  renderer.xr.setReferenceSpaceType('local')
  renderer.shadowMap.enabled = true
  renderer.shadowMap.autoUpdate = false
  renderer.shadowMap.type = T.PCFSoftShadowMap
  const scene = new T.Scene(),
    rig = new T.Group(),
    camera = new T.PerspectiveCamera(53, 1, 0.028, 70)
  scene.add(rig)
  rig.add(camera)
  scene.background = new T.Color('#c6d8ff')
  const fill = new T.HemisphereLight(0xfffaf2, 0xf2ddd3, 1.97),
    sun = new T.DirectionalLight(0xfff4df, 1.74),
    rim = new T.DirectionalLight(0xe1f3ff, 0.54)
  rim.position.set(4, 2, -2)
  scene.add(fill, sun, sun.target, rim)
  sun.castShadow = true
  sun.shadow.mapSize.set(1024, 1024)
  sun.shadow.normalBias = 0.009
  sun.shadow.bias = -0.00015
  let meta = { eye: 1.35 },
    root,
    listeners = [],
    version = 0,
    yaw = 0,
    pitch = 0,
    dirty = true,
    drag,
    zoom = 1,
    still = false,
    avatarSpeaking = false,
    fpsSmooth = 0,
    frameTimeMs = 0
  const xrDiag = {
    triggerCount: 0,
    lastRayDir: [0, 0, -1],
    intersectedObject: 'none',
    targetLabel: 'none',
    distance: null,
    lastSelected: 'none',
    lastError: '',
  }
  const xr = renderer.xr,
    panel = new Panel(rig, fire),
    hands = []
  panel.onExit = () => xr.getSession()?.end()
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)')
  let lastMove = -Infinity,
    lastFrame = 0,
    lastSnap = 0,
    firstPose = false,
    localOffset = 0
  function orient() {
    if (xr.isPresenting) return
    pitch = clamp(pitch, -1.38, 1.38)
    camera.rotation.set(pitch, yaw, 0, 'YXZ')
    dirty = true
  }
  function resize() {
    if (xr.isPresenting) return
    const w = canvas.clientWidth,
      h = canvas.clientHeight
    if (!w || !h) return
    renderer.setSize(w, h, false)
    camera.aspect = w / h
    camera.fov = clamp(
      (2 * Math.atan((Math.tan(((meta?.fov || 54) * rad) / 2) * 1.79) / camera.aspect)) / rad / zoom,
      38,
      95,
    )
    camera.updateProjectionMatrix()
    dirty = true
  }
  function center() {
    if (xr.isPresenting) {
      panel.recenter(camera)
      return
    }
    camera.position.set(0, 0, 0)
    yaw = 0
    zoom = 1
    pitch = meta?.pitch || 0
    orient()
    resize()
  }
  new ResizeObserver(resize).observe(canvas)
  canvas.onpointerdown = (e) => {
    drag = [e.clientX, e.clientY]
    canvas.setPointerCapture(e.pointerId)
  }
  canvas.onpointermove = (e) => {
    if (!drag) return
    yaw += (e.clientX - drag[0]) * 0.0043
    pitch += (e.clientY - drag[1]) * 0.0043
    drag = [e.clientX, e.clientY]
    orient()
  }
  canvas.onlostpointercapture = () => (drag = null)
  canvas.onwheel = (e) => {
    zoom = clamp(zoom - e.deltaY * 0.0008, 0.76, 1.52)
    resize()
  }
  canvas.onkeydown = (e) => {
    if (e.key === 'Home') return center()
    if (!e.key.startsWith('Arrow')) return
    e.preventDefault()
    yaw += { ArrowLeft: 0.075, ArrowRight: -0.075 }[e.key] || 0
    pitch += { ArrowUp: 0.07, ArrowDown: -0.07 }[e.key] || 0
    orient()
  }
  function audience(n, paused = false) {
    still = paused
    for (const l of listeners) l.node.visible = !paused && l.node.userData.order <= n
    canvas.dataset.listeners = String(paused ? 0 : n)
    renderer.shadowMap.needsUpdate = true
    dirty = true
  }
  async function load(item, n) {
    const id = ++version
    const g = await readRoom(item)
    if (id !== version) {
      dispose(g)
      return
    }
    const people = []
    g.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = o.name !== 'RoomShell'
        o.receiveShadow = true
      }
      if (/^Listener\d\d$/.test(o.name)) {
        const head = o.getObjectByName(o.name + 'Head')
        people.push({ node: o, head, x: head?.rotation.x, y: head?.rotation.y })
      }
    })
    if (people.length !== item.max) {
      dispose(g)
      throw Error('Room listener count mismatch')
    }
    if (root) {
      scene.remove(root)
      dispose(root)
    }
    root = g
    scene.add(g)
    meta = item
    listeners = people
    const r = { 'public-speaking': 8, classroom: 6, workplace: 4.8 }[meta.id] || 3.7
    sun.position.set(-8, 12, 6 - r * 0.64)
    sun.target.position.set(0, 0, -r * 0.64)
    Object.assign(sun.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: 0.5, far: 40 })
    sun.shadow.camera.updateProjectionMatrix()
    rig.position.y = meta.eye - localOffset
    rig.updateMatrixWorld(true)
    audience(n)
    if (!xr.isPresenting) center()
    canvas.dataset.room = item.id
  }
  function intersect(c) {
    rig.updateMatrixWorld(true)
    c.updateWorldMatrix(true, false)
    return panel.pointController(c)
  }
  const gripMat = new T.MeshStandardMaterial({ color: 0x504ad2, roughness: 0.45, metalness: 0.25 })
  const rayDirTmp = new T.Vector3()
  for (let i = 0; i < 2; i++) {
    const hand = xr.getController(i)
    const grip = xr.getControllerGrip(i)
    const xrHand = typeof xr.getHand === 'function' ? xr.getHand(i) : null
    const handRig = createHandRig(rig)
    if (xrHand) rig.add(xrHand)
    const gripMesh = new T.Mesh(new T.CylinderGeometry(0.016, 0.022, 0.095, 12), gripMat)
    gripMesh.rotation.x = Math.PI / 2.6
    grip.add(gripMesh)
    rig.add(hand, grip)
    const line = new T.Line(
      new T.BufferGeometry().setFromPoints([new T.Vector3(), new T.Vector3(0, 0, -1)]),
      new T.LineBasicMaterial({
        color: 0x7068ff,
        transparent: true,
        opacity: 0.92,
        depthTest: false,
        depthWrite: false,
      }),
    )
    const dot = new T.Mesh(
      new T.SphereGeometry(0.011, 12, 8),
      new T.MeshBasicMaterial({
        color: 0xff823d,
        depthTest: false,
        depthWrite: false,
        transparent: true,
      }),
    )
    line.renderOrder = 101
    dot.renderOrder = 102
    line.visible = dot.visible = false
    hand.add(line, dot)
    const rec = {
      hand,
      grip,
      xrHand,
      handRig,
      line,
      dot,
      source: null,
      inputMode: 'none',
      selecting: false,
      pressedFn: null,
      lastFire: 0,
      dragStartY: null,
      dragScrolled: false,
    }
    hands.push(rec)
    hand.addEventListener('connected', (e) => {
      rec.source = e.data
      const isHand = Boolean(e.data?.hand)
      rec.inputMode = isHand ? 'hand' : 'controller'
      grip.visible = !isHand
      line.visible = e.data?.targetRayMode !== 'gaze'
      dirty = true
    })
    hand.addEventListener('disconnected', () => {
      rec.source = null
      rec.inputMode = 'none'
      rec.selecting = false
      rec.pressedFn = null
      rec.dragStartY = null
      rec.dragScrolled = false
      handRig.hide()
      line.visible = dot.visible = false
    })
    hand.addEventListener('squeezestart', () => panel.recenter(camera))
    hand.addEventListener('selectstart', () => {
      if (!xr.isPresenting || !rec.source || rec.inputMode === 'hand') return
      rec.selecting = true
      const hit = intersect(hand)
      rec.pressedFn = hit?.id || null
      try {
        rec.source.gamepad?.hapticActuators?.[0]?.pulse(0.25, 35)
      } catch {}
    })
    hand.addEventListener('selectend', () => {
      if (rec.inputMode === 'hand') return
      rec.selecting = false
      rec.pressedFn = null
    })
    hand.addEventListener('select', () => {
      if (!xr.isPresenting || !rec.source || rec.inputMode === 'hand') return
      const now = performance.now()
      if (now - rec.lastFire < 180) return
      rec.lastFire = now
      xrDiag.triggerCount++
      const hit = intersect(hand)
      if (hit?.id) {
        xrDiag.lastSelected = hit.label || 'control'
        fire(hit.id)
      } else {
        xrDiag.lastError = 'Trigger pressed with no panel target hit.'
      }
    })
  }
  function updatePointers(nowMs = performance.now()) {
    rig.updateMatrixWorld(true)
    const ids = []
    const pressedIds = []
    let anyHit = null
    for (const rec of hands) {
      const { hand, grip, xrHand, handRig, line, dot, source } = rec
      if (!source) {
        handRig.hide()
        dot.visible = line.visible = false
        continue
      }
      // Automatic switching between WebXR hand tracking and VR controllers
      const handRes = xrHand && source.hand ? handRig.update(xrHand, camera, nowMs) : { tracked: false }
      if (handRes.tracked) {
        rec.inputMode = 'hand'
        grip.visible = false
        const touchHit = panel.pointWorld(handRes.indexWorld, 0.065)
        const touch = updateTouchState(handRes.touchState, touchHit?.signedDistance ?? null, nowMs)
        const rayHit = touchHit ? null : intersect(hand)
        const hit = touchHit || rayHit

        // Far ray visible when not directly touching the panel
        line.visible = !touchHit && source.targetRayMode !== 'gaze'
        line.scale.z = rayHit?.distance || 1.8
        dot.visible = !!hit
        if (hit) {
          anyHit = hit
          if (rayHit) {
            dot.position.z = -rayHit.distance + 0.006
          } else {
            dot.position.set(0, 0, -0.02)
          }
          const activeColor = handRes.pinch.pinching || touch.touching ? 0xfb732e : hit.id ? 0x8db9f0 : 0x147966
          dot.material.color.set(activeColor)
          dot.scale.setScalar(handRes.pinch.pinching || touch.touching ? 1.3 : 1.0)
        }
        if (hit?.id) ids.push(hit.id)

        // Direct fingertip touch selection
        if (touch.justTouched && touchHit?.id) {
          if (nowMs - rec.lastFire >= 220) {
            rec.lastFire = nowMs
            rec.selecting = true
            rec.pressedFn = touchHit.id
            xrDiag.triggerCount++
            xrDiag.lastSelected = touchHit.label || 'touch-control'
            fire(touchHit.id)
          }
        } else if (touch.justReleased && !handRes.pinch.pinching) {
          rec.selecting = false
          rec.pressedFn = null
        }

        // Thumb-index pinch selection & drag-scrolling on paginated panels
        if (handRes.pinch.justStarted) {
          rec.dragStartY = handRes.indexWorld.y
          rec.dragScrolled = false
          rec.selecting = true
          rec.pressedFn = hit?.id || null
        } else if (handRes.pinch.pinching && rec.dragStartY != null) {
          const dy = handRes.indexWorld.y - rec.dragStartY
          if (Math.abs(dy) >= SCROLL_DRAG_STEP) {
            if (panel.pageBy(dy > 0 ? 1 : -1)) {
              rec.dragStartY = handRes.indexWorld.y
              rec.dragScrolled = true
              rec.pressedFn = null
            }
          }
        } else if (handRes.pinch.justEnded) {
          if (!rec.dragScrolled && rec.pressedFn && nowMs - rec.lastFire >= 220) {
            rec.lastFire = nowMs
            xrDiag.triggerCount++
            xrDiag.lastSelected = hit?.label || 'pinch-control'
            fire(rec.pressedFn)
          }
          rec.selecting = false
          rec.pressedFn = null
          rec.dragStartY = null
          rec.dragScrolled = false
        }

        if (rec.selecting && rec.pressedFn) pressedIds.push(rec.pressedFn)
        continue
      }

      // Controller fallback
      rec.inputMode = 'controller'
      handRig.hide()
      grip.visible = true
      dot.scale.setScalar(1.0)
      const hit = intersect(hand)
      rayDirTmp.set(0, 0, -1).transformDirection(hand.matrixWorld).normalize()
      xrDiag.lastRayDir = [+rayDirTmp.x.toFixed(2), +rayDirTmp.y.toFixed(2), +rayDirTmp.z.toFixed(2)]
      line.visible = source.targetRayMode !== 'gaze'
      line.scale.z = hit?.distance || 1.8
      dot.visible = !!hit
      if (hit) {
        anyHit = hit
        dot.position.z = -hit.distance + 0.006
        dot.material.color.set(hit.id ? 0xfb732e : 0x147966)
      }
      if (hit?.id) ids.push(hit.id)
      if (rec.selecting && rec.pressedFn) pressedIds.push(rec.pressedFn)
    }
    if (anyHit) {
      xrDiag.intersectedObject = 'ConSpeeXRPanel'
      xrDiag.targetLabel = anyHit.label || 'panel-bg'
      xrDiag.distance = +anyHit.distance.toFixed(2)
    } else {
      xrDiag.intersectedObject = 'none'
      xrDiag.targetLabel = 'none'
      xrDiag.distance = null
    }
    panel.highlight(ids, pressedIds)
  }
  const fwd = new T.Vector3(),
    side = new T.Vector3(),
    up = new T.Vector3(0, 1, 0)
  function moveRig(t) {
    const dt = lastFrame ? Math.min(0.05, (t - lastFrame) / 1000) : 0
    lastFrame = t
    if (!dt) return
    const activeHands = hands.filter((h) => h.source?.gamepad?.axes?.length >= 2)
    if (!activeHands.length) return
    camera.getWorldDirection(fwd)
    fwd.y = 0
    if (fwd.lengthSq() < 1e-5) fwd.set(0, 0, -1)
    fwd.normalize()
    side.crossVectors(fwd, up).normalize()
    for (const { source } of activeHands) {
      const axes = source.gamepad.axes
      const axRaw = axes.length >= 4 ? axes[2] : axes[0]
      const ayRaw = axes.length >= 4 ? axes[3] : axes[1]
      const ax = Math.abs(axRaw) > 0.18 ? axRaw : 0
      const ay = Math.abs(ayRaw) > 0.18 ? ayRaw : 0
      if (!ax && !ay) continue
      if (source.handedness === 'right' && activeHands.length > 1) {
        if (Math.abs(ax) > 0.55 && t - lastSnap > 300) {
          rig.rotation.y += ax > 0 ? -Math.PI / 6 : Math.PI / 6
          lastSnap = t
        }
        if (ay) rig.position.addScaledVector(fwd, -ay * 1.6 * dt)
      } else {
        if (ay) rig.position.addScaledVector(fwd, -ay * 1.6 * dt)
        if (ax) rig.position.addScaledVector(side, ax * 1.4 * dt)
      }
    }
    rig.position.x = Math.max(-4.5, Math.min(4.5, rig.position.x))
    rig.position.z = Math.max(-4.5, Math.min(4.5, rig.position.z))
  }
  let prevLoopT = 0
  renderer.setAnimationLoop((t, frame) => {
    if (!xr.isPresenting && (!desired || !canvas.isConnected || document.hidden)) return
    if (prevLoopT) {
      const dt = t - prevLoopT
      if (dt > 0 && dt < 500) {
        frameTimeMs = +dt.toFixed(1)
        fpsSmooth = fpsSmooth ? fpsSmooth * 0.9 + (1000 / dt) * 0.1 : 1000 / dt
      }
    }
    prevLoopT = t
    if (xr.isPresenting && frame) {
      if (firstPose) {
        const pose = frame.getViewerPose(xr.getReferenceSpace())
        if (pose) {
          const { position, orientation } = pose.transform
          camera.position.copy(position)
          camera.quaternion.copy(orientation)
          // Normalize any initial local-space offset to the chosen seat.
          localOffset = position.y
          rig.position.set(-position.x, meta.eye - localOffset, -position.z)
          rig.updateMatrixWorld(true)
          panel.recenter(camera)
          firstPose = false
        }
      }
      moveRig(t)
      updatePointers(t)
    }
    if (!still && !reduceMotion.matches && t - lastMove > 60) {
      lastMove = t
      for (const o of listeners) {
        if (!o.node.visible || !o.head) continue
        const phase = t * 0.00065 + o.node.userData.order * 2.4
        const speakPulse = avatarSpeaking && o.node.userData.order === 1 ? 0.055 * Math.sin(t * 0.018) : 0
        o.head.rotation.y = o.y + 0.027 * Math.sin(phase)
        o.head.rotation.x =
          o.x +
          0.017 * Math.sin(phase * 1.5) +
          0.046 * Math.pow(Math.max(0, Math.sin(phase * 0.74)), 18) +
          speakPulse
        dirty = true
      }
    }
    if (dirty || xr.isPresenting) {
      renderer.render(scene, camera)
      dirty = false
    }
  })
  xr.addEventListener('sessionstart', () => {
    document.body.dataset.immersive = 'true'
    panel.anchor.visible = true
    firstPose = true
    lastFrame = 0
    panel.draw()
  })
  xr.addEventListener('sessionend', () => {
    panel.anchor.visible = false
    document.body.dataset.immersive = 'false'
    hands.forEach((r) => {
      r.handRig?.hide()
      r.dot.visible = r.line.visible = false
    })
    localOffset = 0
    lastFrame = 0
    rig.rotation.y = 0
    rig.position.set(0, meta.eye, 0)
    onEnd?.()
    requestAnimationFrame(center)
  })
  async function enter(callback) {
    onEnd = callback
    if (xr.isPresenting) return
    let session
    try {
      session = await navigator.xr.requestSession('immersive-vr', {
        optionalFeatures: ['hand-tracking'],
      })
      camera.position.set(0, 0, 0)
      camera.rotation.set(0, 0, 0)
      await xr.setSession(session)
    } catch (err) {
      console.error('WebXR initialization failed', err.name)
      if (session) await session.end().catch(() => {})
      center()
      throw err
    }
  }

  function status(s) {
    const b = document.getElementById('sceneStatus')
    if (b) b.textContent = s
  }
  function room(r, n) {
    desired = r
    number = n
    if (!r) {
      if (root) root.visible = false
      if (loading) {
        version++
        loading = null
      }
      return
    }
    const host = document.getElementById('viewport')
    if (host && !host.contains(canvas)) host.append(canvas)
    if (root && meta.id === r.id) {
      root.visible = true
      audience(n)
      status('')
      resize()
      return
    }
    if (loading === r.id) return
    loading = r.id
    if (root) root.visible = false
    load(r, n)
      .then(() => {
        if (desired?.id !== r.id) return
        loading = null
        audience(number)
        status('')
        resize()
      })
      .catch(() => {
        if (desired?.id !== r.id) return
        loading = null
        const message = 'The 3D room could not load. Reconnect or continue with the voice prompt.'
        status(message)
        notify(message)
      })
  }
  return {
    enter,
    room,
    active: () => xr.isPresenting,
    show: (v, tap, say, home, rec, busy) => {
      panel.update(v, tap, say, home, rec, busy, !!desired)
    },
    setSpeaking: (flag) => {
      avatarSpeaking = Boolean(flag)
      dirty = true
    },
    diagnostics: () => ({
      xrActive: xr.isPresenting,
      inputSources: hands.filter((h) => h.source).map((h) => h.source.handedness || 'unknown'),
      leftConnected: hands.some((h) => h.source?.handedness === 'left'),
      rightConnected: hands.some((h) => h.source?.handedness === 'right'),
      ...xrDiag,
      fps: Math.round(fpsSmooth),
      frameTimeMs,
      activeScene: desired?.id || 'none',
    }),
    time: (t) => panel.time(t),
    notice: (s) => panel.notice(s),
  }
}
