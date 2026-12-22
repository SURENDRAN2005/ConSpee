// Canvas fallback for browsers without WebGL2. Reuses the GLB geometry and
// the real seat, listeners and camera. Rasterise on demand, never on a timer.
import * as T from './vendor/three.module.min.js'
function bake(scene) {
  scene.updateMatrixWorld(true)
  const chunks = []
  const L = new T.Vector3(-0.56, 0.75, 0.46).normalize(),
    N = new T.Vector3(),
    P = new T.Vector3()
  scene.traverseVisible((o) => {
    if (!o.isMesh) return
    const { position: p, color: c, normal: n } = o.geometry.attributes,
      normal = new T.Matrix3().getNormalMatrix(o.matrixWorld)
    const xyz = new Float32Array(3 * p.count),
      rgb = new Uint8ClampedArray(3 * p.count)
    const gamma = (x) => 255 * Math.pow(Math.min(1, x), 1 / 2.2)
    for (let i = 0; i < p.count; i++) {
      P.fromBufferAttribute(p, i)
        .applyMatrix4(o.matrixWorld)
        .toArray(xyz, 3 * i)
      N.fromBufferAttribute(n, i).applyMatrix3(normal).normalize()
      const a = 0.48 + 0.11 * N.y + 0.45 * Math.max(0, N.dot(L))
      rgb[3 * i] = gamma(c.getX(i) * a * 1.05)
      rgb[3 * i + 1] = gamma(c.getY(i) * a)
      rgb[3 * i + 2] = gamma(c.getZ(i) * a * 1.02)
    }
    chunks.push({ xyz, rgb, tri: o.geometry.index.array, pos: new Float32Array(xyz.length) })
  })
  return chunks
}
// Reciprocal depth implements perspective-correct visibility.
export function draw(parts, ctx, w, h, view, eye) {
  const frame = ctx.createImageData(w, h),
    dst = new Uint32Array(frame.data.buffer),
    depth = new Float32Array(w * h)
  dst.fill(0xffffddc7)
  const half = w * 0.5,
    mid = h * 0.5,
    f = mid / Math.tan((view.fov * Math.PI) / 360)
  const a = Math.cos(view.yaw),
    b = Math.sin(view.yaw),
    c = Math.cos(view.pitch),
    s = Math.sin(view.pitch)
  function tri(x, y, z, u, v, t, p, q, r, color) {
    x = half + (x * f) / z
    y = mid - (y * f) / z
    u = half + (u * f) / t
    v = mid - (v * f) / t
    p = half + (p * f) / r
    q = mid - (q * f) / r
    const minX = Math.max(0, Math.ceil(Math.min(x, u, p))),
      maxX = Math.min(w - 1, Math.floor(Math.max(x, u, p)))
    const minY = Math.max(0, Math.ceil(Math.min(y, v, q))),
      maxY = Math.min(h - 1, Math.floor(Math.max(y, v, q)))
    if (minX > maxX || minY > maxY) return
    const det = (v - q) * (x - p) + (p - u) * (y - q)
    if (Math.abs(det) < 1e-5) return
    const dx = (v - q) / det,
      dy = (p - u) / det,
      ex = (q - y) / det,
      ey = (x - p) / det
    const da = 1 / z - 1 / r,
      db = 1 / t - 1 / r,
      d0 = 1 / r
    for (let yy = minY; yy <= maxY; yy++) {
      let i = yy * w + minX,
        alpha = dx * (minX - p) + dy * (yy - q),
        beta = ex * (minX - p) + ey * (yy - q)
      for (let xx = minX; xx <= maxX; xx++, i++, alpha += dx, beta += ex) {
        if (alpha < -0.00001 || beta < -0.00001 || alpha + beta > 1.00001) continue
        const d = d0 + alpha * da + beta * db
        if (d > depth[i]) {
          depth[i] = d
          dst[i] = color
        }
      }
    }
  }
  const near = 0.04
  for (const { xyz, rgb, tri: indices, pos: m } of parts) {
    for (let i = 0; i < xyz.length; i += 3) {
      const x = xyz[i],
        y = xyz[i + 1] - eye,
        z = xyz[i + 2],
        dz = x * b + z * a
      m[i] = x * a - z * b
      m[i + 1] = y * c + dz * s
      m[i + 2] = y * s - dz * c
    }
    for (let i = 0; i < indices.length; i += 3) {
      const j = indices[i] * 3,
        k = indices[i + 1] * 3,
        l = indices[i + 2] * 3
      if (m[j + 2] < near && m[k + 2] < near && m[l + 2] < near) continue
      const color = 0xff000000 | (rgb[j + 2] << 16) | (rgb[j + 1] << 8) | rgb[j]
      if (m[j + 2] >= near && m[k + 2] >= near && m[l + 2] >= near) {
        tri(m[j], m[j + 1], m[j + 2], m[k], m[k + 1], m[k + 2], m[l], m[l + 1], m[l + 2], color)
      } else {
        const poly = []
        let t = l
        for (const u of [j, k, l]) {
          const inU = m[u + 2] >= near,
            inT = m[t + 2] >= near
          if (inU !== inT) {
            const ratio = (near - m[t + 2]) / (m[u + 2] - m[t + 2])
            poly.push([m[t] + (m[u] - m[t]) * ratio, m[t + 1] + (m[u + 1] - m[t + 1]) * ratio, near])
          }
          if (inU) poly.push([m[u], m[u + 1], m[u + 2]])
          t = u
        }
        for (let d = 2; d < poly.length; d++) tri(...poly[0], ...poly[d - 1], ...poly[d], color)
      }
    }
  }
  ctx.putImageData(frame, 0, 0)
}
export function software(canvas, readRoom, notify) {
  const ctx = canvas.getContext('2d', { alpha: false })
  const view = { yaw: 0, pitch: 0, fov: 54 }
  let request,
    selected,
    group,
    parts,
    count,
    desired,
    drag,
    queued = false
  function paint() {
    if (queued) return
    queued = true
    requestAnimationFrame(() => {
      queued = false
      if (!parts || !canvas.isConnected || !canvas.clientWidth || selected !== desired) return
      const factor = Math.min(drag ? 0.55 : 1.15, (drag ? 580 : 1150) / canvas.clientWidth)
      const w = (canvas.width = Math.round(canvas.clientWidth * factor)),
        h = (canvas.height = Math.round(canvas.clientHeight * factor))
      view.fov = Math.min(
        91,
        Math.max(
          39,
          (Math.atan((Math.tan((selected.fov * Math.PI) / 360) * 1.79 * h) / w) * 360) / Math.PI,
        ),
      )
      draw(parts, ctx, w, h, view, selected.eye)
    })
  }
  function status(s) {
    const el = document.querySelector('#sceneStatus')
    if (el) el.textContent = s
  }
  async function room(r, n) {
    desired = r
    count = n
    if (!r) return
    document.querySelector('#viewport')?.append(canvas)
    if (r !== selected) {
      if (request === r) return
      request = r
      try {
        const g = await readRoom(r)
        if (request !== r) return
        request = null
        if (desired !== r) return
        group = g
        selected = r
        view.yaw = 0
        view.pitch = r.pitch
        parts = null
      } catch {
        request = null
        status('Room unavailable offline. You can still practise with the question.')
        return
      }
    }
    if (!parts || canvas.dataset.listeners !== String(count)) {
      group.traverse((o) => {
        if (/^Listener\d\d$/.test(o.name)) o.visible = o.userData.order <= count
      })
      parts = bake(group)
      canvas.dataset.listeners = count
    }
    canvas.dataset.room = r.id
    status('')
    paint()
  }
  new ResizeObserver(paint).observe(canvas)
  canvas.onpointerdown = (e) => {
    drag = [e.clientX, e.clientY]
    canvas.setPointerCapture(e.pointerId)
  }
  canvas.onpointermove = (e) => {
    if (!drag) return
    view.yaw += (e.clientX - drag[0]) * 0.005
    view.pitch = T.MathUtils.clamp(view.pitch + (e.clientY - drag[1]) * 0.005, -1.3, 1.3)
    drag = [e.clientX, e.clientY]
    paint()
  }
  canvas.onlostpointercapture = () => {
    drag = null
    paint()
  }
  canvas.onkeydown = (e) => {
    if (!selected) return
    if (e.key === 'Home') {
      view.yaw = 0
      view.pitch = selected.pitch
    } else if (e.key.startsWith('Arrow')) {
      view.yaw += { ArrowLeft: 0.12, ArrowRight: -0.12 }[e.key] || 0
      view.pitch = T.MathUtils.clamp(
        view.pitch + ({ ArrowUp: 0.09, ArrowDown: -0.09 }[e.key] || 0),
        -1.3,
        1.3,
      )
    } else return
    e.preventDefault()
    paint()
  }
  return {
    room,
    active: () => false,
    enter: async () => {
      throw Error('WebGL is required for VR')
    },
    show() {},
    time() {},
    notice() {},
  }
}
