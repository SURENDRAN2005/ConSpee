import { chromium } from "playwright-core";
import assert from "node:assert/strict";
const browser = await chromium.launch({ channel: "chrome", headless: true });
const base = process.env.BASE || "http://127.0.0.1:8192";
if (!base.startsWith("http://127.0.0.1:"))
  throw Error("Only run account lifecycle tests on local FastAPI");
const email = "conspee-test-" + crypto.randomUUID() + "@example.org",
  password = crypto.randomUUID();
const a = await browser.newPage({ viewport: { width: 390, height: 844 } });
const b = await browser.newPage({ viewport: { width: 390, height: 844 } });
let owner;
const open = async (p) => {
  p.setDefaultTimeout(15000);
  p.on("pageerror", (e) => console.log(e.message));
  p.on("response", (r) => {
    if (r.status() >= 400) console.log(r.status(), r.url().split("?")[0]);
  });
  await p.goto(base);
  await p.evaluate(() => navigator.serviceWorker.ready);
};
const click = (name, p = a) =>
  p
    .locator("main")
    .getByRole("button", { name, exact: typeof name === "string" })
    .last()
    .click();
const settings = () => a.locator(".dock button").last().click();
const id = async (page) =>
  page.evaluate(async () => (await (await fetch("/api/users/me")).json()).id);
try {
  await open(a);
  await click("Create account");
  await a.locator("#name").fill("ConSpee test");
  for (const [name, value] of Object.entries({
    email,
    password,
    confirm: password,
  }))
    await a.locator("#" + name).fill(value);
  await click("Create account");
  await click("I saved the code");
  owner = await id(a);
  assert.ok(owner);
  await a.locator("#goal").selectOption("2");
  await a.locator("#aim").fill("Start a conversation");
  await click("Save profile");
  await settings();
  await click(/Sync practice history/);
  await click("I agree");
  await a
    .getByText(/Synced · 0 waiting/)
    .first()
    .waitFor();
  await a.context().setOffline(true);
  await a.locator(".dock button").first().click();
  await a.locator(".tiles button").first().click();
  await click("Type a reply");
  await a.locator("textarea").fill("An example reply");
  await click("Review my turn");
  for (const [name, value] of [
    ["comfort", 2],
    ["confidence", 9],
    ["anxiety", 2],
    ["participation", 8],
    ["avoidance", 0],
    ["preference", 2],
  ])
    await a.locator("#" + name).selectOption(String(value));
  await click("Save practice");
  await settings();
  await a.getByText(/1 waiting/).waitFor();
  await a.context().setOffline(false);
  await a
    .getByText(/Synced · 0 waiting/)
    .first()
    .waitFor();
  await open(b);
  await click("Sign in", b);
  await b.locator("#email").fill(email);
  await b.locator("#password").fill(password);
  await click("Sign in", b);
  await click("Progress Report", b);
  await b.getByText("1 completed").first().waitFor();
  assert.equal(owner, await id(b));
  await b.reload();
  await b
    .locator("header .profile")
    .getByText("ConSpee")
    .waitFor({ state: "attached" });
  await click("Sign out");
  await click("Sign out now");
  await click("Continue as guest");
  await click("Progress Report");
  assert.ok(!(await a.locator("dl").innerText()).includes("1 completed"));
  console.log(
    "Registration, offline queue, second browser, session restore and guest isolation OK",
  );
} finally {
  await a.context().setOffline(false);
  for (const p of [b, a]) {
    if (!p.url().startsWith(base)) continue;
    const uid = await id(p).catch(() => null);
    if (!uid || (owner && uid !== owner)) continue;
    const deleted = await p.request.delete(base + "/api/users/me", {
      headers: { "X-ConSpee": "1", "X-Confirm-Delete": uid },
    });
    console.log("Test account removal", deleted.status());
    if (deleted.ok()) break;
  }
  await browser.close();
}
