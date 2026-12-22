import { summary } from "../../dist/dsp.js";
let worker,
  serial = 0;
const jobs = new Map();
export function warm() {
  if (worker) return;
  try {
    worker = new Worker("/analyse.js", { type: "module" });
    worker.onmessage = ({ data }) => {
      jobs.get(data.id)?.(data);
      jobs.delete(data.id);
    };
    worker.onerror = () => {
      dispose();
    };
    worker.postMessage({});
  } catch {
    worker = null;
  }
}
export function dispose() {
  worker?.terminate();
  worker = null;
  jobs.forEach((fn) => fn({ error: true }));
  jobs.clear();
}
function score(x) {
  if (!worker) return Promise.resolve({ error: true });
  return new Promise((resolve) => {
    const id = ++serial;
    jobs.set(id, resolve);
    worker.postMessage({ id, x }, [x.buffer]);
  });
}
export function analyse(samples, rows) {
  const s = summary(samples);
  if (s.active < 0.18)
    throw Error(
      "We heard very little sound. Please move closer to the microphone and try again.",
    );
  const clips = rows.filter((r) => r.flags);
  const flagged = clips.filter((r) => r.flags.slice(0, 4).some(Boolean)).length;
  const counts = Array.from(
    { length: 5 },
    (_, j) => clips.filter((r) => r.flags[j]).length,
  );
  // M1 classifies three-second clips. It cannot locate event boundaries within a clip.
  const eventSeconds = null;
  return {
    ...s,
    tail: (samples.length % 48000) / 16000,
    total: rows.length,
    windows: clips.length,
    failed: rows.some((r) => r.error),
    flagged,
    counts,
    eventSeconds,
    scores: clips.length
      ? counts.map(
          (_, i) =>
            Math.round(
              (10000 * clips.reduce((n, c) => n + c.scores[i], 0)) /
                clips.length,
            ) / 10000,
        )
      : null,
    timeline: rows.map((r) => r.flags || null),
  };
}
export class Take {
  constructor() {
    this.samples = new Float32Array(60 * 16000);
    this.n = 0;
    this.rows = [];
    this.done = false;
  }
  async start(tick) {
    if (!navigator.mediaDevices?.getUserMedia)
      throw Error(
        "Microphone access needs a secure browser. Open ConSpee directly over HTTPS or practise without recording.",
      );
    warm();
    const ctx = (this.ctx = new AudioContext());
    const running = ctx.resume().catch(() => {});
    const stream = (this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, autoGainControl: true },
    }));
    if (this.done) {
      this.stop();
      return;
    }
    await running;
    const src = (this.source = ctx.createMediaStreamSource(stream));
    const mute = ctx.createGain();
    mute.gain.value = 0;
    mute.connect(ctx.destination);
    let input;
    const block = (x) => {
      if (this.done) return;
      this.push(x, ctx.sampleRate);
      tick(this.n / 16000, this.level);
    };
    try {
      await ctx.audioWorklet.addModule("./tap.js");
      input = new AudioWorkletNode(ctx, "voice-tap");
      input.port.onmessage = (e) => block(e.data);
    } catch {
      if (this.done) return;
      input = ctx.createScriptProcessor(2048, 1, 1);
      input.onaudioprocess = (e) => block(e.inputBuffer.getChannelData(0));
    }
    if (this.done) return;
    this.input = input;
    src.connect(input);
    input.connect(mute);
    stream.getAudioTracks()[0].onended = () => {
      if (!this.done) tick(-1, 0);
    };
  }
  push(x, rate) {
    // Box low-pass with fractional block carry. Preserve pauses and original level.
    const delta = rate / 16000;
    let pos = this.pos || 0,
      power = 0;
    for (let i = 0; i < x.length; i++) power += x[i] * x[i];
    this.level = Math.min(1, Math.sqrt(power / x.length) * 8);
    while (pos < x.length && this.n < this.samples.length) {
      const i = Math.floor(pos),
        end = Math.min(x.length, Math.max(i + 1, Math.floor(pos + delta)));
      let v = 0;
      for (let j = i; j < end; j++) v += x[j];
      this.samples[this.n++] = v / (end - i);
      pos += delta;
      if (this.n % 48000 === 0)
        this.rows.push(score(this.samples.slice(this.n - 48000, this.n)));
    }
    this.pos = pos - x.length;
  }
  stop() {
    this.done = true;
    this.input?.disconnect();
    this.source?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    if (this.ctx && this.ctx.state !== "closed")
      this.ctx.close().catch(() => {});
  }
  async finish() {
    this.stop();
    if (this.n < 48000)
      throw Error("Try speaking for at least 3 seconds. Take your time.");
    this.samples = this.samples.slice(0, this.n);
    let timer;
    const rows = await Promise.race([
      Promise.all(this.rows),
      new Promise(
        (r) =>
          (timer = setTimeout(
            () => r(this.rows.map(() => ({ error: true }))),
            10000,
          )),
      ),
    ]);
    clearTimeout(timer);
    if (!rows.length || rows.every((r) => r.error)) dispose();
    return analyse(this.samples, rows);
  }
}
let player;
export function silence() {
  if (player) {
    player.onended = null;
    try {
      player.stop();
    } catch {}
    player.context.close().catch(() => {});
    player = null;
  }
}
export function play(pcm, end) {
  silence();
  const ctx = new AudioContext(),
    a = ctx.createBuffer(1, pcm.length, 16000);
  a.copyToChannel(pcm, 0);
  player = ctx.createBufferSource();
  player.buffer = a;
  player.connect(ctx.destination);
  player.onended = () => {
    silence();
    end();
  };
  ctx.resume();
  player.start();
}
