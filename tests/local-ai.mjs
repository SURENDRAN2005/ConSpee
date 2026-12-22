import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage();
  page.on("console", (m) => {
    if (m.type() === "error") console.log(m.text().slice(0, 190));
  });
  page.on("pageerror", (e) => console.log(e.message));
  page.on("requestfailed", (r) =>
    console.log(r.url().split("?")[0].slice(0, 110), r.failure()),
  );
  await page.goto(process.env.BASE || "http://127.0.0.1:8191");
  await page.evaluate(() => navigator.serviceWorker.ready);
  const cdp = await browser.newBrowserCDPSession();
  await page.exposeFunction("workingSet", async () => {
    if (process.platform !== "win32") return null;
    const { processInfo } = await cdp.send("SystemInfo.getProcessInfo");
    const ids = processInfo
      .map((x) => x.id)
      .filter((n) => Number.isSafeInteger(n));
    return Number(
      execFileSync(
        "powershell.exe",
        [
          "-NoProfile",
          "-Command",
          "(Get-Process -Id " +
            ids.join(",") +
            " -ErrorAction SilentlyContinue | Measure-Object -Property WorkingSet64 -Sum).Sum",
        ],
        { windowsHide: true },
      )
        .toString()
        .trim(),
    );
  });
  const test = async (offline) =>
    await page.evaluate(async (offline) => {
      const worker = new Worker("/voice-worker.js", { type: "module" });
      const logs = { workingSetBefore: await window.workingSet() };
      try {
        for (const data of [
          { task: "load", low: offline },
          { task: "voice", text: "What do you like to do for fun?" },
          {
            task: "qa",
            context: "Job interview",
            message: "How can I introduce myself?",
          },
          {
            task: "qg",
            context: "Job interview, easy English",
            message: "I enjoy creating websites.",
          },
        ]) {
          const start = performance.now();
          const result = await new Promise((resolve, reject) => {
            worker.onmessage = ({ data }) => {
              if (data.error) reject(Error(data.error));
              if (data.result) resolve(data.result);
            };
            worker.onerror = (e) => reject(Error(e.message));
            worker.postMessage({ ...data, id: 1 });
          });
          logs[data.task] = [
            Math.round(performance.now() - start),
            data.task === "voice"
              ? [result.length, Math.max(...result.slice(0, 30000))]
              : result,
          ];
        }
        logs.workingSetAfter = await window.workingSet();
        logs.heap = performance.memory?.usedJSHeapSize;
        logs.cached = await Promise.all(
          (await caches.keys())
            .filter((k) => /models|runtime/.test(k))
            .map(async (k) => {
              const c = await caches.open(k);
              return (
                await Promise.all(
                  (await c.keys()).map(
                    async (r) => (await (await c.match(r)).blob()).size,
                  ),
                )
              ).reduce((a, b) => a + b, 0);
            }),
        );
        return logs;
      } finally {
        worker.terminate();
      }
    }, offline);
  const first = await test(false);
  console.log(first);
  assert.ok(first.voice[1][0] > 24000 && first.voice[1][1] > 0);
  assert.ok(first.qa[1] && first.qg[1].includes("?"));
  await page.evaluate(async () => {
    const port = new MessageChannel();
    const result = new Promise(
      (res) => (port.port1.onmessage = (e) => res(e.data)),
    );
    navigator.serviceWorker.controller.postMessage("pack", [port.port2]);
    if (!(await result)) throw Error("Could not pack rooms");
  });
  await page.context().setOffline(true);
  const second = await test(true);
  console.log(second);
  assert.equal(second.load[1].download, 0);
  assert.equal(second.load[1].device, "wasm");
  await page.getByRole("button", { name: "Continue as guest" }).click();
  await page.locator("aside").getByText("Settings").click();
  const pick = (name) =>
    page.locator("main").getByRole("button", { name }).first().click();
  await pick(/Local AI & voice/);
  await pick(/Enable local AI/);
  await page
    .getByText(/Ready · (webgpu|wasm)/)
    .first()
    .waitFor({ timeout: 60000 });
  await pick(/AI Buddy/);
  await pick(/Start conversation/);
  await page
    .getByText(/SmolLM2 · local AI|Reviewed practice bank/)
    .first()
    .waitFor({ timeout: 60000 });
  await page.getByRole("button", { name: "Stop audio" }).first().waitFor();
  await page.waitForTimeout(8000);
  await page
    .getByRole("button", { name: "Replay question" })
    .waitFor({ timeout: 30000 });
  await pick(/Ask AI Buddy/);
  await page.locator("textarea").fill("How can I introduce myself?");
  await pick(/^Ask$/);
  await page
    .getByText(/Local AI response/)
    .first()
    .waitFor({ timeout: 60000 });
  console.log("Offline app integration and voice playback OK");
} finally {
  await browser.close();
}
