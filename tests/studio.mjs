import { chromium } from "playwright-core";
import assert from "node:assert/strict";
const base = process.env.BASE || "http://127.0.0.1:8191";
const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: [
    "--use-fake-device-for-media-stream",
    "--use-fake-ui-for-media-stream",
    "--enable-unsafe-swiftshader",
  ],
});
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
page.setDefaultTimeout(12000);
const errors = [];
page.on("pageerror", (e) => {
  errors.push(e.message);
  console.error(e.message);
});
page.on("response", (r) => {
  if (r.status() >= 400) console.log(r.status(), r.url().split("?")[0]);
});
const main = page.locator("main");
const click = async (name) =>
  main
    .getByRole("button", { name, exact: typeof name === "string" })
    .first()
    .click();
const home = () => page.locator(".dock button").first().click();
const fits = async () =>
  assert.ok(
    await page.evaluate(() => document.body.scrollWidth <= innerWidth + 1),
  );
try {
  await page.goto(base);
  await click("Continue as guest");
  await page.evaluate(() => navigator.serviceWorker.ready);
  console.log(
    "Load",
    await page.evaluate(() =>
      Math.round(performance.getEntriesByType("navigation")[0].loadEventEnd),
    ),
  );
  for (const width of [320, 390, 768, 1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    await fits();
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await click("Psychological Check-in");
  await click("Job interview");
  await click("Next");
  await click("Save & leave");
  await page.reload();
  await click("Psychological Check-in");
  for (let i = 1; i < 18; i++) {
    await page.locator(".choices button").first().click();
    await click(i === 17 ? "Save check-in" : "Next");
  }
  await page.getByRole("heading", { name: "Check-in saved" }).waitFor();
  await home();
  await click("Start Assessment");
  await click(/Record my voice/);
  await page.waitForTimeout(4800);
  await click("Stop & analyse");
  await click("Play recording");
  await click("Stop playback");
  console.log("Voice", await page.locator("dl").innerText());
  assert.ok((await page.locator("dl").innerText()).includes("%"));
  await click("Save assessment");
  await click("Flagged clips");
  await page.locator(".chart circle").first().waitFor();
  await home();
  for (const room of [
    "classroom",
    "interview",
    "public-speaking",
    "one-to-one",
    "workplace",
    "online",
  ]) {
    await page
      .locator(".tiles button")
      .nth(
        [
          "classroom",
          "interview",
          "public-speaking",
          "one-to-one",
          "workplace",
          "online",
        ].indexOf(room),
      )
      .click();
    await page.locator('canvas[data-room="' + room + '"]').waitFor();
    await fits();
    console.log("Loaded", room);
    if (room === "classroom") {
      await click("Pause");
      await click("Resume");
      await click("Type a reply");
      await page.locator("textarea").fill("I like to study music.");
      await click("Review my turn");
      for (const [name, value] of [
        ["comfort", 2],
        ["confidence", 9],
        ["anxiety", 2],
        ["participation", 8],
        ["avoidance", 0],
        ["preference", 2],
      ]) {
        await page.locator("#" + name).selectOption(String(value));
      }
      await click("Save practice");
      await click("See progress");
      assert.match(await page.locator("dl").innerText(), /1 completed/);
    }
    await home();
  }
  await page.locator(".dock button").last().click();
  await click("Save rooms & speech offline");
  await page.getByText(/are ready offline/).waitFor();
  await page.context().setOffline(true);
  await page.reload();
  await page.locator(".tiles button").first().click();
  await page.locator('canvas[data-room="classroom"]').waitFor();
  await home();
  await click("Progress Report");
  await page.getByText("1 completed").first().waitFor();
  console.log("Offline reload + practice OK");
  await page.context().setOffline(false);
  const result = await page.evaluate(async () => {
    const { Panel } = await import("/panel.js");
    const T = await import("/vendor/three.module.min.js");
    const panel = new Panel(new T.Group());
    panel.anchor.visible = true;
    const v = {
      title: "Sign in",
      fields: [{ label: "Email", name: "email", type: "email", max: 80 }],
      form: {},
      field(k, x) {
        this.form[k] = x;
      },
      options: [{ label: "Sign in", run: () => (v.done = true) }],
    };
    const keys = [];
    const draw = panel.button.bind(panel);
    panel.button = (...args) => {
      keys.push(args[4]);
      draw(...args);
    };
    const update = () =>
      panel.update(
        v,
        (a) => a.run(),
        () => {},
        () => {},
        false,
        false,
        false,
      );
    const hit = (label) => {
      const n = keys.slice(-panel.boxes.length).indexOf(label),
        box = panel.boxes[n];
      if (!box) throw Error("No XR key " + label);
      panel.surface.updateWorldMatrix(true, false);
      const target = panel.surface.localToWorld(
        new T.Vector3(
          ((box.x + box.w / 2) / 1440 - 0.5) * 1.66,
          ((0.5 - (box.y + box.h / 2) / 920) * 1.66 * 920) / 1440,
          0,
        ),
      );
      const found = panel.point(new T.Vector3(), target.normalize());
      panel.highlight([found.id]);
      found.id();
    };
    update();
    hit("Email");
    hit("Shift");
    hit("A");
    hit("Shift");
    hit("@");
    hit("b");
    hit(".");
    hit("c");
    hit("o");
    hit("m");
    hit("Done");
    update();
    hit("Email");
    hit("Backspace");
    hit("Cancel");
    hit("Sign in");
    return [v.form.email, v.done];
  });
  assert.deepEqual(result, ["A@b.com", true]);
  console.log("XR panel raycasting + keyboard OK");
  assert.deepEqual(errors, []);
} catch (e) {
  console.log((await main.innerText().catch(() => "")).slice(-650));
  throw e;
} finally {
  await browser.close();
}
