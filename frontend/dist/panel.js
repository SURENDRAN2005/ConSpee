import * as T from "./vendor/three.module.min.js";
import { activityPhotos } from "./photos.js";
// Spatial copy of the same action list, including pagination and audio controls.
// No DOM overlay is required in an immersive session.
const W = 1440,
  H = 920,
  ink = "#191e51",
  accent = "#504ad2";
export class Panel {
  constructor(rig) {
    this.anchor = new T.Group();
    rig.add(this.anchor);
    this.anchor.visible = false;
    this.canvas = document.createElement("canvas");
    this.canvas.width = W;
    this.canvas.height = H;
    this.c = this.canvas.getContext("2d");
    this.tex = new T.CanvasTexture(this.canvas);
    this.tex.colorSpace = T.SRGBColorSpace;
    this.tex.generateMipmaps = false;
    this.tex.minFilter = T.LinearFilter;
    this.surface = new T.Mesh(
      new T.PlaneGeometry(1.66, (1.66 * H) / W),
      new T.MeshBasicMaterial({
        map: this.tex,
        transparent: true,
        depthTest: false,
        depthWrite: false,
      }),
    );
    this.anchor.add(this.surface);
    this.surface.renderOrder = 80;
    this.ray = new T.Raycaster();
    this.boxes = [];
    this.photos = activityPhotos.map((src) => {
      const photo = new Image();
      photo.onload = () => this.draw();
      photo.src = src;
      return photo;
    });
    this.hover = [];
    this.start = 0;
    this.timeText = "";
    this.msg = "";
    this.offset = 0;
  }
  recenter(camera) {
    this.anchor.position.copy(camera.position);
    const a = new T.Euler().setFromQuaternion(camera.quaternion, "YXZ");
    this.anchor.rotation.set(0, a.y, 0);
  }
  point(origin, dir) {
    this.ray.set(origin, dir);
    const p = this.ray.intersectObject(this.surface, false)[0];
    if (!p) return null;
    const x = p.uv.x * W,
      y = (1 - p.uv.y) * H;
    return {
      id: this.boxes.find(
        (b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h,
      )?.fn,
      distance: p.distance,
    };
  }
  highlight(ids) {
    if (!this.anchor.visible) return;
    const hit = this.boxes
      .map((b, i) => (ids.includes(b.fn) ? i : -1))
      .filter((x) => x >= 0);
    if (String(this.hover) !== String(hit)) {
      this.hover = hit;
      this.draw();
    }
  }
  time(t) {
    if (t === this.timeText) return;
    this.timeText = t;
    if (this.rec) this.draw();
  }
  notice(s) {
    if (!this.anchor.visible) return;
    this.msg = s;
    this.draw();
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.msg = "";
      this.draw();
    }, 3600);
  }
  update(v, tap, say, home, rec, busy, inRoom) {
    if (this.v?.title !== v.title) {
      this.start = 0;
      this.edit = null;
      this.details = 0;
    }
    Object.assign(this, { v, tap, say, home, rec, busy, inRoom });
    if (!rec) this.timeText = "";
    this.surface.scale.setScalar(inRoom ? 0.74 : 1);
    this.surface.position.set(
      0,
      inRoom ? -0.57 : -0.055,
      inRoom ? -1.14 : -1.43,
    );
    this.surface.rotation.x = inRoom ? 0.46 : 0;
    this.draw();
  }
  rect(x, y, w, h, r, fill) {
    const c = this.c;
    c.beginPath();
    c.roundRect(x, y, w, h, r);
    c.fillStyle = fill;
    c.fill();
  }
  text(t, x, y, size, color = ink, bold = 650, max = W - 100) {
    const c = this.c;
    c.font =
      bold +
      " " +
      size * (this.v?.prefs?.large ? 1.16 : 1) +
      "px Jakarta, sans-serif";
    c.textBaseline = "middle";
    c.textAlign = "center";
    c.fillStyle = color;
    c.fillText(t || "", x, y, max);
  }
  lines(text, size, max) {
    const c = this.c;
    c.font = "600 " + size + "px Jakarta, sans-serif";
    const lines = [];
    let line = "";
    for (const word of String(text || "").split(" ")) {
      if (line && c.measureText(line + " " + word).width > max) {
        lines.push(line);
        line = "";
      }
      line += (line ? " " : "") + word;
    }
    if (line) lines.push(line);
    return lines;
  }
  button(x, y, w, h, label, fn, style = "", detail = "", photoIndex = -1) {
    const hit = this.hover.includes(this.boxes.length),
      primary = style.includes("primary") || style.includes("sel");
    this.boxes.push({ x, y, w, h, fn });
    this.rect(
      x,
      y,
      w,
      h,
      26,
      hit
        ? "#ffccb6"
        : primary
          ? accent
          : style === "danger"
            ? "#ffdbd7"
            : "#fff",
    );
    const color = primary && !hit ? "white" : ink;
    const photo = this.photos[photoIndex];
    const size = h - 20;
    const thumbWidth = Math.round(size * 1.4);
    if (photo?.naturalWidth) {
      const cropWidth = Math.min(photo.naturalWidth, photo.naturalHeight * 1.4);
      this.c.save();
      this.c.beginPath();
      this.c.roundRect(x + 10, y + 10, thumbWidth, size, 16);
      this.c.clip();
      this.c.drawImage(
        photo,
        (photo.naturalWidth - cropWidth) / 2,
        0,
        cropWidth,
        photo.naturalHeight,
        x + 10,
        y + 10,
        thumbWidth,
        size,
      );
      this.c.restore();
    }
    const width = w - (photo ? thumbWidth + 20 : 0);
    const cx = x + w - width / 2;
    this.text(
      label,
      cx,
      y + h / 2 - (detail ? 16 : 0),
      h > 99 ? 37 : 32,
      color,
      750,
      width - 30,
    );
    if (detail)
      this.text(detail, cx, y + h / 2 + 27, 27, color, 500, width - 26);
  }
  keyboard() {
    const f = this.edit,
      v = this.v;
    const submit = () => {
      this.edit = null;
      v.field(f.name, f.value);
      this.draw();
    };
    this.button(35, 24, 220, 85, "Cancel", () => {
      this.edit = null;
      this.draw();
    });
    this.button(1150, 24, 250, 85, "Done", submit, "primary");
    this.text(f.label, 720, 70, 40, ink, 750, 820);
    if (f.options) {
      f.options.forEach((value, i) =>
        this.button(
          42 + (i % 2) * 688,
          145 + Math.floor(i / 2) * 124,
          667,
          105,
          value,
          () => {
            f.value = i;
            submit();
          },
          i === f.value ? "sel" : "",
        ),
      );
      return;
    }
    this.rect(65, 138, 1310, 98, 25, "white");
    this.text(
      (f.type === "password" && !v.reveal
        ? "•".repeat(f.value.length)
        : f.value
      ).slice(-44) + "│",
      720,
      186,
      42,
    );
    const rows = f.symbols
      ? ["1234567890", "!@#$%^&*()", "-_=+[]{}|~", ':;,.?/<>\x27"', "\\`"]
      : ["1234567890", "qwertyuiop", "asdfghjkl", "zxcvbnm@."];
    const push = (x) => {
      if (f.value.length < f.max) f.value += x;
      this.draw();
    };
    rows.forEach((line, r) => {
      const y = 257 + r * 103;
      [...line].forEach((ch, i) => {
        const key = f.shift ? ch.toUpperCase() : ch;
        this.button(720 - line.length * 65 + i * 130, y, 116, 90, key, () =>
          push(key),
        );
      });
    });
    const y = 785;
    this.button(
      60,
      y,
      260,
      94,
      "Shift",
      () => {
        f.shift = !f.shift;
        this.draw();
      },
      f.shift ? "sel" : "",
    );
    this.button(334, y, 220, 94, f.symbols ? "ABC" : "#+=", () => {
      f.symbols = !f.symbols;
      this.draw();
    });
    this.button(569, y, 480, 94, "Space", () => push(" "));
    this.button(1064, y, 320, 94, "Backspace", () => {
      f.value = f.value.slice(0, -1);
      this.draw();
    });
  }
  draw() {
    if (!this.anchor.visible || !this.v) return;
    const { v, c } = this;
    c.clearRect(0, 0, W, H);
    const gradient = c.createLinearGradient(0, 0, W, H);
    gradient.addColorStop(0, "#f7f9ff");
    gradient.addColorStop(1, "#d2defd");
    this.rect(0, 0, W, H, 60, v.prefs?.contrast ? "white" : gradient);
    this.boxes = [];
    if (this.edit) {
      this.keyboard();
      this.tex.needsUpdate = true;
      return;
    }
    this.button(35, 30, 174, 88, "Home", this.home);
    if (v.back && !this.rec && !this.busy)
      this.button(223, 30, 160, 88, "Back", v.back);
    this.text(
      this.rec
        ? "Recording  " + (this.timeText || "0:00")
        : v.over || "ConSpee",
      W / 2,
      75,
      35,
      accent,
      800,
      610,
    );
    if (!this.rec && !this.busy && !v.secret)
      this.button(1047, 30, 155, 88, v.speaking ? "Stop" : "Listen", this.say);
    this.button(1216, 30, 186, 88, "Exit VR", this.onExit);
    let y = 177;
    const lines = this.lines(v.title, 52, W - 114);
    for (const t of lines) {
      this.text(t, W / 2, y, 52, ink, 800);
      y += 62;
    }
    const paragraph =
      v.error ||
      this.msg ||
      v.xrText ||
      (this.inRoom && !this.rec && !this.busy
        ? "Speak when you are ready."
        : v.desc);
    const copy = this.lines(paragraph, 33, W - 112);
    for (const t of copy.slice(0, 5)) {
      this.text(t, W / 2, y, 33, this.msg ? "#923430" : "#404975", 600);
      y += 42;
    }
    y += 16;
    if (this.rec && v.wave?.length) {
      v.wave.forEach((n, i) =>
        this.rect(120 + i * 24, y + 45 - n * 42, 15, 5 + n * 84, 7, accent),
      );
      y += 105;
    }
    if (v.plot) {
      const max = v.metric === "Flagged clips" ? 100 : 10;
      this.text(v.metric, 230, y + 52, 30);
      v.plot.forEach(({ value }, i) => {
        const h = (75 * value) / max;
        this.rect(462 + i * 74, y + 76 - h, 43, h + 2, 5, accent);
        this.text(String(value), 483 + i * 74, y + 100, 25);
      });
      if (!v.plot.length) this.text("No entries yet", 810, y + 48, 30);
      y += 135;
    }
    const fields = (v.fields || []).map((f) => {
      const value = v.form[f.name] ?? "";
      return {
        label: f.label,
        detail: f.options
          ? f.options[value] || "Select"
          : f.type === "password" && !v.reveal
            ? "•".repeat(Math.min(18, value.length)) || "Enter"
            : value || "Enter",
        run: () => {
          this.edit = { ...f, value, shift: false, symbols: false };
          this.hover = [];
          this.draw();
        },
      };
    });
    const rows = (v.rows || []).map(([label, value]) => ({
      label,
      detail: String(value),
      run: () => this.notice(label + " · " + value),
    }));
    const all = [...fields, ...v.options, ...rows],
      limit = y > 580 ? 2 : y > 452 ? 4 : 6;
    if (this.start >= all.length) this.start = 0;
    const pages = all.length > limit;
    const items = all.slice(this.start, this.start + limit);
    const cols = items.length > 1 ? 2 : 1;
    const size = Math.min(
      150,
      Math.floor(
        (H - y - (pages ? 132 : 34)) / Math.ceil(items.length / cols),
      ) - 13,
    );
    const step = (W - 64) / cols;
    items.forEach((a, i) => {
      const photoIndex = [
        "Psychological Check-in",
        "Speech Assessment",
        "Practice Scenarios",
        "Progress Report",
      ].indexOf(a.label);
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
      );
    });
    if (pages) {
      if (this.start)
        this.button(40, 802, 320, 85, "Previous", () => {
          this.start = Math.max(0, this.start - limit);
          this.draw();
        });
      this.text(
        1 +
          Math.floor(this.start / limit) +
          " / " +
          Math.ceil(all.length / limit),
        W / 2,
        844,
        30,
      );
      if (this.start + limit < all.length)
        this.button(W - 360, 802, 320, 85, "More", () => {
          this.start += limit;
          this.draw();
        });
    }
    this.tex.needsUpdate = true;
  }
}
