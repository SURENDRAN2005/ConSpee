import { build } from "vite";
import fs from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
await build({
  build: { target: "es2022", modulePreload: { polyfill: false } },
});
function copy(src, dest = path.basename(src)) {
  fs.cpSync(src, "dist/" + dest, { recursive: true });
}
for (const item of [
  "rooms",
  "images",
  "vendor",
  "photos.js",
  "analyse.js",
  "network.js",
  "dsp.js",
  "kernel.wasm",
  "tap.js",
  "software.js",
  "personal.f16",
  "speech.f16",
  "speech.json",
  "manifest.webmanifest",
  "icon-192.png",
  "icon-512.png",
  "icon-safe.png",
  "jakarta.woff2",
  "brand.svg",
])
  copy("../dist/" + item);
const ai = "node_modules/@huggingface/transformers/dist/";
for (const file of [
  "transformers.min.js",
  "ort-wasm-simd-threaded.jsep.mjs",
  "ort-wasm-simd-threaded.jsep.wasm",
])
  copy(ai + file, "ai/" + file);
copy(
  "node_modules/onnxruntime-web/dist/ort.webgpu.bundle.min.mjs",
  "ai/ort.webgpu.bundle.min.mjs",
);
copy("node_modules/phonemizer/dist/phonemizer.js", "ai/phonemizer.js");
copy("node_modules/fflate/esm/browser.js", "ai/fflate.js");
for (const lib of [
  "phonemizer",
  "@huggingface/transformers",
  "fflate",
  "onnxruntime-web",
  "react",
  "react-dom",
  "lucide-react",
]) {
  const dir = "node_modules/" + lib;
  const name = fs.readdirSync(dir).find((n) => /^license/i.test(n));
  if (name)
    copy(dir + "/" + name, "licenses/" + lib.replace("/", "-") + ".txt");
}
const files = fs
  .readdirSync("dist", { recursive: true })
  .filter((k) => fs.statSync("dist/" + k).isFile())
  .sort();
const revision = createHash("sha256").update(fs.readFileSync("src/sw.js"));
for (const key of files)
  revision
    .update(key.replaceAll("\\\\", "/"))
    .update(fs.readFileSync("dist/" + key));
const urls = files
  .map((k) => "/" + k.replaceAll("\\", "/"))
  .filter((k) => !/^\/(ai|licenses)\//.test(k));
const optional = urls.filter((k) =>
  /^\/(vendor|rooms)\/|^\/(speech\.|world|panel|software|analyse|tap\.|network|dsp|kernel|voice-worker)/.test(
    k,
  ),
);
const core = urls.filter((k) => !optional.includes(k));
fs.writeFileSync(
  "dist/sw.js",
  'const VERSION="conspee-shell-' +
    revision.digest("hex").slice(0, 14) +
    '", CORE=' +
    JSON.stringify(core) +
    ", EXTRA=" +
    JSON.stringify(optional) +
    ";\n" +
    fs.readFileSync("src/sw.js", "utf8"),
);
for (const group of [core, optional])
  console.log(
    group === core ? "Offline core" : "Speech + XR",
    group.reduce((sum, k) => sum + fs.statSync("dist" + k).size, 0),
  );
