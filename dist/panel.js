import * as T from './vendor/three.module.min.js'
import { activityPhotos } from './photos.js'
// Spatial copy of the same action list, including pagination and audio controls.
// No DOM overlay is required in an immersive session.
const W = 1440,
  H = 920,
  ink = '#191e51',
  accent = '#504ad2'
export class Panel {
  constructor(rig) {
    this.anchor = new T.Group()
    rig.add(this.anchor)
    this.anchor.visible = false
    this.canvas = document.createElement('canvas')
    this.canvas.width = W
    this.canvas.height = H
    this.c = this.canvas.getContext('2d')
    this.tex = new T.CanvasTexture(this.canvas)
    this.tex.colorSpace = T.SRGBColorSpace
    this.tex.generateMipmaps = false
    this.tex.minFilter = T.LinearFilter
    this.surface = new T.Mesh(
      new T.PlaneGeometry(1.66, (1.66 * H) / W),
      new T.MeshBasicMaterial({
        map: this.tex,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        side: T.DoubleSide,
      }),
    )
    this.surface.name = 'ConSpeeXRPanel'
    this.anchor.add(this.surface)
    this.surface.renderOrder = 80
    this.ray = new T.Raycaster()
    this.boxes = []
    this.photos = activityPhotos.map(src => {
      const photo = new Image()
      photo.onload = () => this.draw()
      photo.src = src
      return photo
    })
    this.hover = []
    this.pressed = []
    this.start = 0
    this.timeText = ''
    this.msg = ''
    this.offset = 0
  }
  recenter(camera) {
    this.anchor.position.copy(camera.position)
    const a = new T.Euler().setFromQuaternion(camera.quaternion, 'YXZ')
    this.anchor.rotation.set(0, a.y, 0)
    this.anchor.updateMatrixWorld(true)
  }
  point(origin, dir) {
    this.surface.updateWorldMatrix(true, true)
    this.ray.set(origin, dir)
    const p = this.ray.intersectObject(this.surface, false)[0]
    if (!p) return null
    const x = p.uv.x * W,
      y = (1 - p.uv.y) * H
    const hitBox = this.boxes.find((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h)
    return {
      id: hitBox && !hitBox.disabled ? hitBox.fn : undefined,
      label: hitBox?.label || '',
      distance: p.distance,
      point: p.point,
    }
  }
  pointController(controller) {
    if (typeof this.ray.setFromXRController === 'function') {
      this.surface.updateWorldMatrix(true, true)
      this.ray.setFromXRController(controller)
      const p = this.ray.intersectObject(this.surface, false)[0]
      if (!p) return null
      const x = p.uv.x * W,
        y = (1 - p.uv.y) * H
      const hitBox = this.boxes.find((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h)
      return {
        id: hitBox && !hitBox.disabled ? hitBox.fn : undefined,
        label: hitBox?.label || '',
        distance: p.distance,
        point: p.point,
      }
    }
    const origin = new T.Vector3().setFromMatrixPosition(controller.matrixWorld)
    const dir = new T.Vector3(0, 0, -1).transformDirection(controller.matrixWorld).normalize()
    return this.point(origin, dir)
  }
  pointWorld(worldPoint, maxDistance = 0.06) {
    if (!this.anchor.visible || !worldPoint) return null
    this.surface.updateWorldMatrix(true, true)
    const local = this.surface.worldToLocal(worldPoint.clone())
    const halfW = 1.66 / 2
    const halfH = (1.66 * H) / W / 2
    if (Math.abs(local.x) > halfW || Math.abs(local.y) > halfH) return null
    const signedDistance = local.z * this.surface.scale.z
    if (Math.abs(signedDistance) > maxDistance) return null
    const u = local.x / (halfW * 2) + 0.5
    const v = local.y / (halfH * 2) + 0.5
    const x = u * W
    const y = (1 - v) * H
    const hitBox = this.boxes.find((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h)
    return {
      id: hitBox && !hitBox.disabled ? hitBox.fn : undefined,
      label: hitBox?.label || '',
      distance: Math.abs(signedDistance),
      signedDistance,
      point: worldPoint.clone(),
    }
  }
  pageBy(direction) {
    if (!this.v || !this.anchor.visible) return false
    const all = this.v.xrOptions || this.v.options || []
    const limit = this.lastLimit || 6
    if (all.length <= limit) return false
    const next = Math.max(0, Math.min(all.length - 1, this.start + (direction > 0 ? limit : -limit)))
    if (next === this.start) return false
    this.start = next
    this.draw()
    return true
  }
  highlight(ids, pressedIds = this.pressed) {
    if (!this.anchor.visible) return
    const hit = this.boxes.map((b, i) => (ids.includes(b.fn) ? i : -1)).filter((x) => x >= 0)
    const press = this.boxes.map((b, i) => (pressedIds.includes(b.fn) ? i : -1)).filter((x) => x >= 0)
    if (String(this.hover) !== String(hit) || String(this.pressed) !== String(press)) {
      this.hover = hit
      this.pressed = press
      this.draw()
    }
  }
  time(t) {
    if (t === this.timeText) return
    this.timeText = t
    if (this.rec) this.draw()
  }
  notice(s) {
    if (!this.anchor.visible) return
    this.msg = s
    this.draw()
    clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.msg = ''
      this.draw()
    }, 3600)
  }
  update(v, tap, say, home, rec, busy, inRoom) {
    if (this.v?.title !== v.title) this.start = 0
    Object.assign(this, { v, tap, say, home, rec, busy, inRoom })
    if (!rec) this.timeText = ''
    this.surface.scale.setScalar(inRoom ? 0.72 : 1)
    this.surface.position.set(inRoom ? -0.92 : 0, inRoom ? -0.18 : -0.055, inRoom ? -1.08 : -1.43)
    this.surface.rotation.set(inRoom ? 0.14 : 0, inRoom ? 0.48 : 0, 0)
    this.draw()
  }
  rect(x, y, w, h, r, fill) {
    const c = this.c
    c.beginPath()
    c.roundRect(x, y, w, h, r)
    c.fillStyle = fill
    c.fill()
  }
  text(t, x, y, size, color = ink, bold = 650, max = W - 100) {
    const c = this.c
    c.font = bold + ' ' + size + 'px Jakarta, sans-serif'
    c.textBaseline = 'middle'
    c.textAlign = 'center'
    c.fillStyle = color
    c.fillText(t || '', x, y, max)
  }
  lines(text, size, max) {
    const c = this.c
    c.font = '600 ' + size + 'px Jakarta, sans-serif'
    const lines = []
    let line = ''
    for (const word of String(text || '').split(' ')) {
      if (line && c.measureText(line + ' ' + word).width > max) {
        lines.push(line)
        line = ''
      }
      line += (line ? ' ' : '') + word
    }
    if (line) lines.push(line)
    return lines
  }
  button(x, y, w, h, label, fn, style = '', detail = '', photoIndex = -1) {
    const idx = this.boxes.length
    const hit = this.hover.includes(idx),
      down = this.pressed.includes(idx),
      disabled = style.includes('disabled'),
      primary = style.includes('primary') || style.includes('sel')
    this.boxes.push({ x, y, w, h, fn, label, disabled })
    this.rect(
      x,
      y,
      w,
      h,
      26,
      disabled
        ? '#e5e8f6'
        : down
          ? '#f5b69e'
          : hit
            ? '#ffccb6'
            : primary
              ? accent
              : style === 'danger'
                ? '#ffdbd7'
                : '#fff',
    )
    const color = disabled ? '#7f88ad' : primary && !hit && !down ? 'white' : ink
    const photo = this.photos[photoIndex]
    const size = h - 20
    const thumbWidth = Math.round(size * 1.4)
    if (photo?.naturalWidth) {
      const cropWidth = Math.min(photo.naturalWidth, photo.naturalHeight * 1.4)
      this.c.save()
      this.c.beginPath()
      this.c.roundRect(x + 10, y + 10, thumbWidth, size, 16)
      this.c.clip()
      this.c.drawImage(
        photo, (photo.naturalWidth - cropWidth) / 2, 0, cropWidth, photo.naturalHeight,
        x + 10, y + 10, thumbWidth, size,
      )
      this.c.restore()
    }
    const width = w - (photo ? thumbWidth + 20 : 0)
    const cx = x + w - width / 2
    this.text(label, cx, y + h / 2 - (detail ? 16 : 0), h > 99 ? 37 : 32, color, 750, width - 30)
    if (detail) this.text(detail, cx, y + h / 2 + 27, 27, color, 500, width - 26)
  }
  draw() {
    if (!this.anchor.visible || !this.v) return
    const { v, c } = this
    c.clearRect(0, 0, W, H)
    const gradient = c.createLinearGradient(0, 0, W, H)
    gradient.addColorStop(0, '#f7f9ff')
    gradient.addColorStop(1, '#d2defd')
    this.rect(0, 0, W, H, 60, gradient)
    this.boxes = []
    this.button(35, 30, 174, 88, 'Home', this.home)
    if (v.back && !this.rec && !this.busy) this.button(223, 30, 160, 88, 'Back', v.back)
    this.text(
      this.rec ? 'Recording  ' + (this.timeText || '0:00') : v.over || 'ConSpee',
      W / 2,
      75,
      35,
      accent,
      800,
      610,
    )
    if (!this.rec && !this.busy) {
      this.button(1047, 30, 155, 88, 'Listen', this.say)
    }
    this.button(1216, 30, 186, 88, 'Exit VR', this.onExit)
    let y = 177
    const lines = this.lines(v.title, 52, W - 114)
    for (const t of lines) {
      this.text(t, W / 2, y, 52, ink, 800)
      y += 62
    }
    const paragraph =
      this.msg ||
      v.xrText ||
      (this.inRoom && !this.rec && !this.busy ? 'Speak when you are ready.' : v.desc)
    const copy = this.lines(paragraph, 33, W - 112)
    for (const t of copy) {
      this.text(t, W / 2, y, 33, this.msg ? '#923430' : '#404975', 600)
      y += 42
    }
    y += 16
    const all = v.xrOptions || v.options,
      limit = y > 454 ? 4 : 6
    this.lastLimit = limit
    if (this.start >= all.length) this.start = 0
    const pages = all.length > limit
    const items = all.slice(this.start, this.start + limit)
    const cols = items.length > 1 ? 2 : 1
    const size = Math.min(
      150,
      Math.floor((H - y - (pages ? 132 : 34)) / Math.ceil(items.length / cols)) - 13,
    )
    const step = (W - 64) / cols
    items.forEach((a, i) => {
      const photoIndex = ['Check in', 'Speech check', 'Practice rooms', 'My progress'].indexOf(a.label)
      this.button(
        39 + (i % cols) * step,
        y + Math.floor(i / cols) * (size + 13),
        step - 14,
        size,
        a.label,
        () => this.tap(a),
        a.kind,
        a.detail,
        photoIndex,
      )
    })
    if (pages) {
      if (this.start)
        this.button(40, 802, 320, 85, 'Previous', () => {
          this.start = Math.max(0, this.start - limit)
          this.draw()
        })
      this.text(
        1 + Math.floor(this.start / limit) + ' / ' + Math.ceil(all.length / limit),
        W / 2,
        844,
        30,
      )
      if (this.start + limit < all.length)
        this.button(W - 360, 802, 320, 85, 'More', () => {
          this.start += limit
          this.draw()
        })
    }
    this.tex.needsUpdate = true
  }
}
