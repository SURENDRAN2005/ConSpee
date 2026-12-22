// No prompts, recordings or answers ever leave this worker. Fetch only pinned model files.
import { env, pipeline } from "/ai/transformers.min.js";
import * as ort from "/ai/ort.webgpu.bundle.min.mjs";
import { phonemize } from "/ai/phonemizer.js";
import { unzipSync } from "/ai/fflate.js";
const lm = "onnx-community/SmolLM2-135M-Instruct-ONNX-MHA";
const revision = "5b6682c7c9df18f004bfb7e635cba3f3d98537d8";
const kitten =
  "https://huggingface.co/KittenML/kitten-tts-nano-0.8-int8/resolve/84781d74e29ee25217551556398b42f80593a813/";
const runtime = {
  wasm: location.origin + "/ai/ort-wasm-simd-threaded.jsep.wasm",
  mjs: location.origin + "/ai/ort-wasm-simd-threaded.jsep.mjs",
};
env.allowLocalModels = false;
env.useBrowserCache = false;
for (const wasm of [env.backends.onnx.wasm, ort.env.wasm]) {
  wasm.numThreads = 1;
  wasm.proxy = false;
  wasm.wasmPaths = runtime;
}
const nativeFetch = self.fetch.bind(self);
let bytes = 0,
  download = 0,
  last = 0;
const log = () => postMessage({ progress: Math.floor(bytes / 1e6), download });
self.fetch = async (input, opts) => {
  const url = typeof input === "string" ? input : input.url || String(input);
  if (
    !url.startsWith(kitten) &&
    !url.startsWith("https://huggingface.co/" + lm + "/")
  )
    return nativeFetch(input, opts);
  const cache = await caches.open("conspee-models-v1");
  const found = await cache.match(url);
  if (found) {
    bytes += Number(found.headers.get("content-length")) || 0;
    log();
    return found;
  }
  const response = await nativeFetch(url, {
    credentials: "omit",
    referrerPolicy: "no-referrer",
  });
  if (!response.ok) return response;
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    bytes += value.length;
    download += value.length;
    chunks.push(value);
    if (performance.now() - last > 200) {
      log();
      last = performance.now();
    }
    if (size > 190e6) throw Error("Unexpected model size");
  }
  const file = new Response(new Blob(chunks), {
    headers: {
      "Content-Type":
        response.headers.get("content-type") || "application/octet-stream",
      "Content-Length": String(size),
    },
  });
  await cache.put(url, file.clone());
  log();
  return file;
};
let generator, voice, style, device;
async function load(low) {
  const weights = await (
    await fetch(kitten + "kitten_tts_nano_v0_8.onnx")
  ).arrayBuffer();
  const npz = unzipSync(
    new Uint8Array(await (await fetch(kitten + "voices.npz")).arrayBuffer()),
  );
  const npy = npz["expr-voice-2-f.npy"];
  const header = new DataView(npy.buffer, npy.byteOffset);
  const offset = 10 + header.getUint16(8, true);
  style = new Float32Array(npy.slice(offset).buffer);
  voice = await ort.InferenceSession.create(weights, {
    executionProviders: ["wasm"],
  });
  device = "wasm";
  try {
    if (
      !low &&
      (navigator.deviceMemory || 8) > 4 &&
      (await navigator.gpu?.requestAdapter())?.features.has("shader-f16")
    )
      device = "webgpu";
  } catch {}
  const start = () =>
    pipeline("text-generation", lm, { dtype: "q4", device, revision });
  try {
    generator = await start();
  } catch (e) {
    if (device === "wasm") throw e;
    device = "wasm";
    generator = await start();
  }
  return { bytes, download, device };
}
// KittenTTS 0.8 English vocabulary, pad, terminal and voice conditioning.
const alphabet =
  '$;:,.!?¡¿—…"«»"" ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz' +
  "ɑɐɒæɓʙβɔɕçɗɖðʤəɘɚɛɜɝɞɟʄɡɠɢʛɦɧħɥʜɨɪʝɭɬɫɮʟɱɯɰŋɳɲɴøɵɸθœɶʘɹɺɾɻʀʁɽʂʃʈʧʉʊʋⱱʌɣɤʍχʎʏʑʐʒʔʡʕʢǀǁǂǃˈˌːˑʼʴʰʱʲʷˠˤ˞↓↑→↗↘'̩'ᵻ";
async function audio(text) {
  const ipa = (await phonemize(text, "en-us")).join(" ");
  const phones = (ipa.match(/[\p{L}\p{N}_]+|[^\p{L}\p{N}_\s]/gu) || []).join(
    " ",
  );
  const ids = [
    0,
    ...Array.from(phones, (c) => alphabet.lastIndexOf(c)).filter((n) => n >= 0),
    10,
    0,
  ];
  const pos = Math.min(text.length, style.length / 256 - 1) * 256;
  const input_ids = new ort.Tensor("int64", BigInt64Array.from(ids, BigInt), [
    1,
    ids.length,
  ]);
  const speed = new ort.Tensor("float32", new Float32Array([0.8]), [1]);
  const ref = new ort.Tensor("float32", style.slice(pos, pos + 256), [1, 256]);
  const out = await voice.run({ input_ids, speed, style: ref });
  const pcm = out[voice.outputNames[0]].data.slice(0, -5000);
  if (!pcm.length || !pcm.every(Number.isFinite))
    throw Error("Invalid voice result");
  return pcm;
}
async function generate({ task, context, message }) {
  const qa = task === "qa";
  const system =
    "You are a speaking coach. Answer with one short sentence. Do not roleplay or give medical advice.";
  const chat = qa
    ? [
        { role: "system", content: system },
        {
          role: "user",
          content: "Give one practical tip in simple English. " + message,
        },
      ]
    : [
        {
          role: "system",
          content:
            "Write one short question for each practice topic. Never answer the question.",
        },
        { role: "user", content: "Topic: teaching. I taught math." },
        {
          role: "assistant",
          content: "What did you like about teaching math?",
        },
        { role: "user", content: "Topic: " + context + ". " + message },
      ];
  const prefix = qa ? "You can" : "What";
  const input =
    generator.tokenizer.apply_chat_template(chat, {
      tokenize: false,
      add_generation_prompt: true,
    }) + prefix;
  const result = await generator(input, {
    max_new_tokens: 32,
    do_sample: false,
    return_full_text: false,
  });
  return (prefix + result[0].generated_text).trim();
}
let queue = Promise.resolve();
onmessage = ({ data }) => {
  queue = queue.then(async () => {
    const { id, task } = data;
    try {
      const result =
        task === "load"
          ? await load(data.low)
          : task === "voice"
            ? await audio(data.text)
            : await generate(data);
      postMessage({ id, result }, task === "voice" ? [result.buffer] : []);
    } catch (e) {
      postMessage({ id, error: String(e.message).slice(0, 190) });
    }
  });
};
