import { software } from "./software.js";
import * as T from "./vendor/three.module.min.js";
import { GLTFLoader } from "./vendor/loaders/GLTFLoader.js";
import { Panel } from "./panel.js";
const rad = Math.PI / 180;
const clamp = T.MathUtils.clamp;
const loader = new GLTFLoader();
async function readRoom(item) {
  const req = await fetch("./rooms/" + item.id + ".glb.bin");
  if (!req.ok) throw Error("Room is missing");
  const bytes = await req.arrayBuffer();
  const raw = await new Response(
    new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip")),
  ).arrayBuffer();
  return (await loader.parseAsync(raw, "")).scene;
}
function dispose(root) {
  const store = new Set();
  root.traverse((n) => {
    if (n.isMesh) {
      store.add(n.geometry);
      store.add(n.material);
    }
  });
  store.forEach((x) => x.dispose());
}
export function init(notify) {
  const canvas = document.createElement("canvas");
  canvas.tabIndex = 0;
  canvas.setAttribute(
    "aria-label",
    "Look around with arrow keys or drag. Home resets the view.",
  );
  let desired = null,
    number = 0,
    loading = null,
    onEnd;
  const fire = (fn) => fn();
  if (
    !canvas.getContext("webgl2", {
      antialias: true,
      xrCompatible: true,
      powerPreference: "high-performance",
    })
  )
    return software(canvas, readRoom, notify);
  const renderer = new T.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: "high-performance",
  });
  renderer.setPixelRatio(
    Math.min(devicePixelRatio, innerWidth < 680 ? 1.35 : 1.55),
  );
  renderer.xr.enabled = true;
  renderer.xr.setReferenceSpaceType("local");
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  const scene = new T.Scene(),
    rig = new T.Group(),
    camera = new T.PerspectiveCamera(53, 1, 0.028, 70);
  scene.add(rig);
  rig.add(camera);
  scene.background = new T.Color("#c6d8ff");
  const fill = new T.HemisphereLight(0xfffaf2, 0xf2ddd3, 1.97),
    sun = new T.DirectionalLight(0xfff4df, 1.74),
    rim = new T.DirectionalLight(0xe1f3ff, 0.54);
  rim.position.set(4, 2, -2);
  scene.add(fill, sun, sun.target, rim);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.normalBias = 0.009;
  sun.shadow.bias = -0.00015;
  let meta = { eye: 1.35 },
    root,
    listeners = [],
    version = 0,
    yaw = 0,
    pitch = 0,
    dirty = true,
    drag,
    zoom = 1,
    still = false;
  const xr = renderer.xr,
    panel = new Panel(rig, fire),
    hands = [];
  panel.onExit = () => xr.getSession()?.end();
  let quality = "Balanced",
    motion = false,
    amplitude = 0;
  const lobby = new T.Group();
  scene.add(lobby);
  const ground = new T.Mesh(
    new T.CircleGeometry(8, 48),
    new T.MeshBasicMaterial({ color: "#e9e8f8" }),
  );
  ground.rotation.x = -Math.PI / 2;
  lobby.add(ground);
  for (let n = 0; n < 3; n++) {
    const ring = new T.Mesh(
      new T.TorusGeometry(3 + n * 1.35, 0.035, 6, 64),
      new T.MeshBasicMaterial({ color: n === 1 ? "#f5b69e" : "#8db9f0" }),
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.055 + n * 0.06;
    lobby.add(ring);
  }
  rig.position.y = meta.eye;
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
  let lastMove = -Infinity,
    lastFrame = 0,
    lastSnap = 0,
    firstPose = false,
    localOffset = 0;
  function orient() {
    if (xr.isPresenting) return;
    pitch = clamp(pitch, -1.38, 1.38);
    camera.rotation.set(pitch, yaw, 0, "YXZ");
    dirty = true;
  }
  function resize() {
    if (xr.isPresenting) return;
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.fov = clamp(
      (2 *
        Math.atan(
          (Math.tan(((meta?.fov || 54) * rad) / 2) * 1.79) / camera.aspect,
        )) /
        rad /
        zoom,
      38,
      95,
    );
    camera.updateProjectionMatrix();
    dirty = true;
  }
  function center() {
    if (xr.isPresenting) {
      panel.recenter(camera);
      return;
    }
    camera.position.set(0, 0, 0);
    yaw = 0;
    zoom = 1;
    pitch = meta?.pitch || 0;
    orient();
    resize();
  }
  new ResizeObserver(resize).observe(canvas);
  canvas.onpointerdown = (e) => {
    drag = [e.clientX, e.clientY];
    canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove = (e) => {
    if (!drag) return;
    yaw += (e.clientX - drag[0]) * 0.0043;
    pitch += (e.clientY - drag[1]) * 0.0043;
    drag = [e.clientX, e.clientY];
    orient();
  };
  canvas.onlostpointercapture = () => (drag = null);
  canvas.onwheel = (e) => {
    zoom = clamp(zoom - e.deltaY * 0.0008, 0.76, 1.52);
    resize();
  };
  canvas.onkeydown = (e) => {
    if (e.key === "Home") return center();
    if (!e.key.startsWith("Arrow")) return;
    e.preventDefault();
    yaw += { ArrowLeft: 0.075, ArrowRight: -0.075 }[e.key] || 0;
    pitch += { ArrowUp: 0.07, ArrowDown: -0.07 }[e.key] || 0;
    orient();
  };
  function audience(n, paused = false) {
    still = paused;
    for (const l of listeners)
      l.node.visible = !paused && l.node.userData.order <= n;
    canvas.dataset.listeners = String(paused ? 0 : n);
    renderer.shadowMap.needsUpdate = true;
    dirty = true;
  }
  async function load(item, n) {
    const id = ++version;
    const g = await readRoom(item);
    if (id !== version) {
      dispose(g);
      return;
    }
    const people = [];
    g.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = o.name !== "RoomShell";
        o.receiveShadow = true;
      }
      if (/^Listener\d\d$/.test(o.name)) {
        const head = o.getObjectByName(o.name + "Head");
        let mouth;
        if (head && o.userData.order === 1) {
          const bounds = new T.Box3().setFromBufferAttribute(
            head.geometry.attributes.position,
          );
          mouth = new T.Mesh(
            new T.SphereGeometry(0.014, 12, 8),
            new T.MeshBasicMaterial({ color: "#532e3a" }),
          );
          mouth.position.set(
            0,
            bounds.min.y + (bounds.max.y - bounds.min.y) * 0.36,
            bounds.max.z * 0.95,
          );
          mouth.scale.set(1.45, 0.24, 0.38);
          mouth.visible = false;
          head.add(mouth);
        }
        people.push({
          node: o,
          head,
          mouth,
          x: head?.rotation.x,
          y: head?.rotation.y,
        });
      }
    });
    if (people.length !== item.max) {
      dispose(g);
      throw Error("Room listener count mismatch");
    }
    if (root) {
      scene.remove(root);
      dispose(root);
    }
    root = g;
    scene.add(g);
    meta = item;
    listeners = people;
    const r =
      { "public-speaking": 8, classroom: 6, workplace: 4.8 }[meta.id] || 3.7;
    sun.position.set(-8, 12, 6 - r * 0.64);
    sun.target.position.set(0, 0, -r * 0.64);
    Object.assign(sun.shadow.camera, {
      left: -r,
      right: r,
      top: r,
      bottom: -r,
      near: 0.5,
      far: 40,
    });
    sun.shadow.camera.updateProjectionMatrix();
    rig.position.y = meta.eye - localOffset;
    rig.updateMatrixWorld(true);
    audience(n);
    if (!xr.isPresenting) center();
    canvas.dataset.room = item.id;
  }
  function intersect(c) {
    c.updateWorldMatrix(true, false);
    panel.surface.updateWorldMatrix(true, false);
    const origin = new T.Vector3().setFromMatrixPosition(c.matrixWorld);
    return panel.point(
      origin,
      new T.Vector3(0, 0, -1).transformDirection(c.matrixWorld),
    );
  }
  for (let i = 0; i < 2; i++) {
    const hand = xr.getController(i);
    rig.add(hand);
    const line = new T.Line(
      new T.BufferGeometry().setFromPoints([
        new T.Vector3(),
        new T.Vector3(0, 0, -1),
      ]),
      new T.LineBasicMaterial({
        color: 0x7068ff,
        transparent: true,
        opacity: 0.9,
        depthTest: false,
        depthWrite: false,
      }),
    );
    const dot = new T.Mesh(
      new T.SphereGeometry(0.009, 12, 8),
      new T.MeshBasicMaterial({
        color: 0xff823d,
        depthTest: false,
        depthWrite: false,
        transparent: true,
      }),
    );
    line.renderOrder = 101;
    dot.renderOrder = 102;
    line.visible = dot.visible = false;
    hand.add(line, dot);
    const rec = { hand, line, dot, source: null };
    hands.push(rec);
    hand.addEventListener("connected", (e) => (rec.source = e.data));
    hand.addEventListener("disconnected", () => {
      rec.source = null;
      line.visible = dot.visible = false;
    });
    hand.addEventListener("squeezestart", () => {
      rig.position.set(
        -camera.position.x,
        meta.eye - localOffset,
        -camera.position.z,
      );
      rig.rotation.y = 0;
      panel.recenter(camera);
    });
    hand.addEventListener("select", () => {
      if (!xr.isPresenting || !hand.visible || !rec.source) return;
      const hit = intersect(hand);
      if (hit?.id) fire(hit.id);
    });
  }
  function updatePointers() {
    const ids = [];
    for (const { hand, line, dot, source } of hands) {
      if (!source || !hand.visible) {
        dot.visible = line.visible = false;
        continue;
      }
      const hit = intersect(hand);
      line.visible = source.targetRayMode !== "gaze";
      line.scale.z = hit?.distance || 1.8;
      dot.visible = !!hit;
      if (hit) {
        dot.position.z = -hit.distance + 0.006;
        dot.material.color.set(hit.id ? 0xfb732e : 0x147966);
      }
      if (hit?.id) ids.push(hit.id);
    }
    panel.highlight(ids);
  }
  const fwd = new T.Vector3(),
    side = new T.Vector3(),
    up = new T.Vector3(0, 1, 0);
  function moveRig(t) {
    const dt = lastFrame ? Math.min(0.05, (t - lastFrame) / 1000) : 0;
    lastFrame = t;
    if (!dt) return;
    const activeHands = hands.filter(
      (h) => h.source?.gamepad?.axes?.length >= 2,
    );
    if (!activeHands.length) return;
    camera.getWorldDirection(fwd);
    fwd.y = 0;
    if (fwd.lengthSq() < 1e-5) fwd.set(0, 0, -1);
    fwd.normalize();
    side.crossVectors(fwd, up).normalize();
    for (const { source } of activeHands) {
      const axes = source.gamepad.axes;
      const axRaw = axes.length >= 4 ? axes[2] : axes[0];
      const ayRaw = axes.length >= 4 ? axes[3] : axes[1];
      const ax = Math.abs(axRaw) > 0.18 ? axRaw : 0;
      const ay = Math.abs(ayRaw) > 0.18 ? ayRaw : 0;
      if (!ax && !ay) continue;
      if (motion || reduceMotion.matches) {
        if (t - lastSnap > 520) {
          rig.position
            .addScaledVector(fwd, -ay * 0.6)
            .addScaledVector(side, ax * 0.6);
          lastSnap = t;
        }
        continue;
      }
      if (source.handedness === "right" && activeHands.length > 1) {
        if (Math.abs(ax) > 0.55 && t - lastSnap > 300) {
          rig.rotation.y += ax > 0 ? -Math.PI / 6 : Math.PI / 6;
          lastSnap = t;
        }
        if (ay) rig.position.addScaledVector(fwd, -ay * 1.6 * dt);
      } else {
        if (ay) rig.position.addScaledVector(fwd, -ay * 1.6 * dt);
        if (ax) rig.position.addScaledVector(side, ax * 1.4 * dt);
      }
    }
    rig.position.x = Math.max(-4.5, Math.min(4.5, rig.position.x));
    rig.position.z = Math.max(-4.5, Math.min(4.5, rig.position.z));
  }
  renderer.setAnimationLoop((t, frame) => {
    if (
      !xr.isPresenting &&
      (!desired || !canvas.isConnected || document.hidden)
    )
      return;
    if (xr.isPresenting && frame) {
      if (firstPose) {
        const pose = frame.getViewerPose(xr.getReferenceSpace());
        if (pose) {
          const { position, orientation } = pose.transform;
          camera.position.copy(position);
          camera.quaternion.copy(orientation);
          // Normalize any initial local-space offset to the chosen seat.
          localOffset = position.y;
          rig.position.set(-position.x, meta.eye - localOffset, -position.z);
          panel.recenter(camera);
          firstPose = false;
        }
      }
      moveRig(t);
      updatePointers();
    }
    if (
      !still &&
      !motion &&
      !reduceMotion.matches &&
      t - lastMove > (quality === "Low" ? 125 : 60)
    ) {
      lastMove = t;
      for (const o of listeners) {
        if (!o.node.visible || !o.head) continue;
        if (o.mouth) {
          o.mouth.visible = amplitude > 0.04;
          o.mouth.scale.y = 0.2 + amplitude * 0.85;
        }
        const phase = t * 0.00065 + o.node.userData.order * 2.4;
        o.head.rotation.y = o.y + 0.027 * Math.sin(phase);
        o.head.rotation.x =
          o.x +
          0.017 * Math.sin(phase * 1.5) +
          0.046 * Math.pow(Math.max(0, Math.sin(phase * 0.74)), 18);
        dirty = true;
      }
    }
    if (dirty || xr.isPresenting) {
      renderer.render(scene, camera);
      dirty = false;
    }
  });
  xr.addEventListener("sessionstart", () => {
    document.body.dataset.immersive = "true";
    panel.anchor.visible = true;
    firstPose = true;
    lastFrame = 0;
    panel.draw();
  });
  xr.addEventListener("sessionend", () => {
    panel.anchor.visible = false;
    document.body.dataset.immersive = "false";
    hands.forEach((r) => (r.dot.visible = r.line.visible = false));
    localOffset = 0;
    lastFrame = 0;
    rig.rotation.y = 0;
    rig.position.set(0, meta.eye, 0);
    onEnd?.();
    requestAnimationFrame(center);
  });
  async function enter(callback) {
    onEnd = callback;
    if (xr.isPresenting) return;
    let session;
    try {
      session = await navigator.xr.requestSession("immersive-vr", {
        optionalFeatures: ["hand-tracking"],
      });
      camera.position.set(0, 0, 0);
      camera.rotation.set(0, 0, 0);
      await xr.setSession(session);
    } catch (err) {
      console.error("WebXR initialization failed", err.name);
      if (session) await session.end().catch(() => {});
      center();
      throw err;
    }
  }

  function status(s) {
    const b = document.getElementById("sceneStatus");
    if (b) b.textContent = s;
  }
  function room(r, n) {
    lobby.visible = !r;
    desired = r;
    number = n;
    if (!r) {
      if (root) {
        scene.remove(root);
        dispose(root);
        root = null;
        listeners = [];
      }
      rig.position.set(0, 1.35 - localOffset, 0);
      if (loading) {
        version++;
        loading = null;
      }
      return;
    }
    const host = document.getElementById("viewport");
    if (host && !host.contains(canvas)) host.append(canvas);
    if (root && meta.id === r.id) {
      root.visible = true;
      audience(n);
      status("");
      resize();
      return;
    }
    if (loading === r.id) return;
    loading = r.id;
    if (root) root.visible = false;
    load(r, n)
      .then(() => {
        if (desired?.id !== r.id) return;
        loading = null;
        audience(number);
        status("");
        resize();
      })
      .catch(() => {
        if (desired?.id !== r.id) return;
        loading = null;
        const message =
          "The 3D room could not load. Reconnect or continue with the voice prompt.";
        status(message);
        notify(message);
      });
  }
  return {
    enter,
    room,
    voice(value) {
      amplitude = value;
    },
    quality(prefs) {
      motion = prefs.motion;
      quality = prefs.quality;
      if (!xr.isPresenting) {
        const ratio = { Low: 0.8, Balanced: 1.35, High: 1.8 }[quality] || 1;
        renderer.setPixelRatio(Math.min(devicePixelRatio, ratio));
        xr.setFramebufferScaleFactor(
          { Low: 0.72, Balanced: 0.9, High: 1 }[quality],
        );
        renderer.shadowMap.enabled = quality !== "Low";
        resize();
      }
    },
    active: () => xr.isPresenting,
    show: (v, tap, say, home, rec, busy) =>
      panel.update(v, tap, say, home, rec, busy, !!desired),
    time: (t) => panel.time(t),
    notice: (s) => panel.notice(s),
  };
}
