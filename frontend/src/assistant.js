let worker,
  model,
  serial = 0,
  player,
  frame,
  audioSerial = 0;
const jobs = new Map();
export const ready = () => !!model;
function call(data, timeout = 90000) {
  const id = ++serial;
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => {
      jobs.delete(id);
      reject(Error("Local inference timed out."));
    }, timeout);
    jobs.set(id, (r) => {
      clearTimeout(t);
      r.error ? reject(Error(r.error)) : resolve(r.result);
    });
    worker.postMessage({ id, ...data });
  });
}
export async function load(report, low = false) {
  cancel();
  const w = (worker = new Worker("/voice-worker.js", { type: "module" }));
  w.onmessage = ({ data }) => {
    if (data.progress != null) return report(data.progress);
    jobs.get(data.id)?.(data);
    jobs.delete(data.id);
  };
  w.onerror = () => {
    if (worker === w) cancel();
  };
  const result = await call({ task: "load", low }, 900000);
  if (worker === w) {
    model = result;
    return model;
  }
  throw Error("Cancelled");
}
export function cancel() {
  stop();
  worker?.terminate();
  worker = model = null;
  jobs.forEach((f) => f({ error: "Stopped" }));
  jobs.clear();
}
export async function clear() {
  cancel();
  await caches.delete("conspee-models-v1");
  for (const name of await caches.keys())
    if (name.startsWith("conspee-runtime-")) await caches.delete(name);
}
export async function generate(task, context, message) {
  if (
    !ready() ||
    /\b(diagnos\w*|medic\w*|drugs?|therapy|cure|suicid\w*|self.harm|treat\w*|prescri\w*)\b/i.test(
      message,
    )
  )
    return "";
  try {
    const raw = await call({
      task,
      context: context.slice(0, 550),
      message: message.slice(0, 300),
    });
    const text = raw
      .split("\n")[0]
      .replace(/^(assistant|answer|question):\s*/i, "")
      .match(/^[^.!?]+[.!?]/)?.[0]
      ?.trim();
    if (
      !text ||
      text.length > 180 ||
      text.length < 8 ||
      (task === "qg" && !text.endsWith("?")) ||
      /https?|@|\b(diagnos\w*|medic\w*|therapy|cure|drug\w*|kill|hate|sex\w*|stupid|suicid\w*|password|address|email|phone number|disorder|disease|treatment|prescri\w*)\b/i.test(
        text,
      )
    )
      return "";
    return text;
  } catch {
    return "";
  }
}
export function stop() {
  audioSerial++;
  cancelAnimationFrame(frame);
  if (player) {
    player.close().catch(() => {});
    player = null;
  }
}
export async function speak(text, level, end) {
  stop();
  const ctx = (player = new AudioContext()),
    id = audioSerial;
  await ctx.resume();
  const chunks = text.match(/.{1,145}(?:\s+|$)/g) || [];
  for (const line of chunks) {
    const pcm = await call({ task: "voice", text: line.trim() });
    if (audioSerial !== id) return;
    const src = ctx.createBufferSource(),
      analyser = ctx.createAnalyser();
    const buffer = ctx.createBuffer(1, pcm.length, 24000);
    buffer.copyToChannel(pcm, 0);
    src.buffer = buffer;
    src.connect(analyser).connect(ctx.destination);
    const sample = new Float32Array(256);
    function animate() {
      analyser.getFloatTimeDomainData(sample);
      level(
        Math.min(
          1,
          Math.sqrt(sample.reduce((sum, x) => sum + x * x, 0) / sample.length) *
            9,
        ),
      );
      frame = requestAnimationFrame(animate);
    }
    animate();
    await new Promise((resolve) => {
      src.onended = resolve;
      src.start();
    });
    if (id !== audioSerial) return;
    cancelAnimationFrame(frame);
  }
  end();
}
