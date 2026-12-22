import { api, local, fresh, sync, profile } from "./storage.js";
import {
  rooms,
  types,
  roles,
  levels,
  loadPersonal,
  rankRooms,
  initial,
  question,
  guidance,
  decideAdaptation,
} from "../../dist/coach.js";
import { S, Q, compute, domains } from "../../dist/checkin.js";
import * as mic from "./audio.js";
import * as ai from "./assistant.js";
export { rooms, levels };
const s = {
  page: "home",
  space: fresh(),
  user: null,
  form: {},
  online: navigator.onLine,
  status: "Opening local practice…",
  wave: [],
  sec: 0,
  ai: "Off",
  xr: false,
  google: false,
};
export { s };
let revision = 0,
  world,
  engine,
  request = 0,
  write = Promise.resolve(),
  timer,
  syncing,
  again,
  installEvent;
const listeners = new Set();
export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
export const snapshot = () => revision;
export function refresh() {
  revision++;
  listeners.forEach((f) => f());
  if (world?.active()) {
    const v = view();
    world.show(
      {
        ...v,
        desc: s.message || v.desc,
        xrText:
          s.message ||
          v.xrText ||
          (v.quote
            ? "Record for 3–60 seconds. Audio stays here. " + v.quote
            : v.desc),
        form: s.form,
        field,
        reveal: s.reveal,
        prefs: s.space.prefs,
        error: s.error,
        speaking: s.speaking,
        wave: s.wave,
      },
      tap,
      listen,
      home,
      s.recording,
      s.busy,
    );
  }
}
export function note(message) {
  s.message = message;
  clearTimeout(timer);
  timer = setTimeout(() => {
    s.message = "";
    refresh();
  }, 5500);
  refresh();
}
function fail(e) {
  s.error =
    e instanceof TypeError || e.name === "TimeoutError"
      ? "The server is unavailable. Check your connection and retry."
      : e.message;
  refresh();
}
export function tap(a) {
  try {
    if (s.busy && !["Cancel", "Use reviewed question"].includes(a.label))
      return;
    const result = a.run();
    result?.catch(fail);
  } catch (e) {
    fail(e);
  }
}
const act = (label, run, kind = "", detail = "", icon) => ({
  label,
  run,
  kind,
  detail,
  icon,
});
const link = (label, page, kind = "", detail = "", icon) =>
  act(label, () => go(page), kind, detail, icon);
const choice = (label, fn, on) => act(label, fn, on ? "sel" : "");
const key = () => s.user?.id || "guest";
const current = () => s.space;
function persist() {
  const id = key(),
    data = structuredClone(current());
  write = write
    .then(() => local(id, "put", data))
    .catch(() =>
      note("Storage is full or unavailable. Export before leaving."),
    );
}
function changed() {
  const d = current();
  if (s.user) d.dirty = crypto.randomUUID();
  persist();
  refresh();
  synchronize();
}
async function synchronize() {
  const d = current(),
    id = key();
  if (!s.user || !s.online) return;
  if (syncing === d) {
    again = true;
    return;
  }
  syncing = d;
  s.status = "Syncing…";
  refresh();
  try {
    await sync(d, id, () => current() === d);
    if (current() === d) {
      persist();
      s.status = d.prefs.sync
        ? d.pending.length
          ? "Syncing…"
          : "Synced"
        : "Local history";
    }
  } catch (e) {
    if (current() === d) {
      s.status =
        e.status === 401 || e.status === 409 ? "Sign in again" : "Sync pending";
      if (e.status === 401 || e.status === 409) s.expired = true;
      note(e.message);
    }
  } finally {
    if (syncing === d) {
      syncing = null;
      if (again) {
        again = false;
        synchronize();
      }
    }
    refresh();
  }
}
function add(kind, data) {
  const item = { id: crypto.randomUUID(), at: Date.now(), kind, ...data },
    d = current();
  d.items.unshift(item);
  if (s.user && d.prefs.sync) d.pending.push(item.id);
  persist();
  synchronize();
  return item;
}
async function enterAccount(user, manual = false) {
  const id = user?.id || "guest";
  await write;
  const data = await local(id).catch(() => null);
  s.user = user ? { id, email: user.email } : null;
  s.space = data || fresh(user?.name || "Guest");
  if (!data && !user) {
    try {
      s.space.legacy = JSON.parse(localStorage.getItem("conspee.local.v1"));
    } catch {}
  }
  s.space.items = s.space.items.filter(
    (x) => x.kind !== "chat" || Date.now() - x.at < 2592e6,
  );
  s.expired = false;
  s.status = user ? "Connecting…" : "On this device";
  if (manual) {
    s.code = user?.code;
    go(s.code ? "recovery" : "home");
  }
  refresh();
  if (user) await synchronize();
}
export async function boot() {
  await enterAccount(null);
  if (!localStorage.getItem("conspee.welcome")) s.page = "welcome";
  if (location.search.includes("signin=retry"))
    s.error = "Google sign-in failed. Please use email.";
  s.ready = true;
  refresh();
  navigator.xr
    ?.isSessionSupported("immersive-vr")
    .then((supported) => {
      if (supported) {
        s.xr = true;
        prepareWorld().catch(() => {
          s.xr = false;
          refresh();
        });
        refresh();
      }
    })
    .catch(() => {});
  loadPersonal(async () => {
    const r = await fetch("/personal.f16");
    if (!r.ok) throw Error("Model missing");
    return r.arrayBuffer();
  }).then(refresh);
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker
      .register("/sw.js")
      .then((reg) => {
        const check = () => {
          if (reg.waiting) {
            s.update = () => reg.waiting?.postMessage("activate");
            refresh();
          }
        };
        check();
        reg.onupdatefound = () => {
          const next = reg.installing;
          next.onstatechange = check;
        };
        navigator.serviceWorker.oncontrollerchange = () => {
          if (s.updating) location.reload();
        };
      })
      .catch(() => note("Offline setup failed. Check site storage."));
  }
  window.addEventListener("online", () => {
    s.online = true;
    refresh();
    synchronize();
  });
  window.addEventListener("offline", () => {
    s.online = false;
    refresh();
  });
  window.addEventListener("pagehide", stop);
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    installEvent = e;
    refresh();
  });
  window.addEventListener("appinstalled", () => {
    installEvent = null;
    refresh();
  });
  if (s.online) {
    api("health")
      .then((x) => {
        s.google = x.google;
        refresh();
      })
      .catch(() => {});
    if (localStorage.getItem("conspee.account")) {
      const space = current();
      s.status = "Restoring account…";
      refresh();
      try {
        const user = await api("auth/me");
        if (
          space === current() &&
          !s.user &&
          ["home", "welcome"].includes(s.page) &&
          !s.active
        )
          await enterAccount(user, true);
        else if (!s.user)
          note("Sign in from Profile to resume your saved account.");
      } catch (e) {
        if (!s.user) {
          s.status = "On this device";
          refresh();
        }
      }
    }
  }
}
async function prepareWorld() {
  if (!engine)
    engine = import(/* @vite-ignore */ location.origin + "/world.js")
      .then((m) => (world = m.init(note)))
      .catch(() => {
        engine = null;
        throw Error("3D unavailable. You can still practise with prompts.");
      });
  return engine;
}
export async function xr() {
  if (!s.xr) return go("help");
  if (!world) await prepareWorld();
  if (!world.enter) return note("WebGL 2 is required for headset mode.");
  try {
    world.quality?.(current().prefs);
    refresh();
    await world.enter(() => {
      s.immersive = false;
      refresh();
    });
    s.immersive = true;
    refresh();
  } catch {
    note("VR could not start. Check headset permissions and try again.");
  }
}
export async function scene() {
  if (!s.active || s.simple || s.paused) {
    world?.room(null);
    return;
  }
  if (!s.online && !world && !(await window.caches?.match("/world.js"))) {
    s.simple = true;
    note(
      "Room files are not saved yet. Continue with the question or save rooms in Settings when online.",
    );
    return;
  }
  try {
    await prepareWorld();
  } catch (e) {
    s.simple = true;
    note(e.message);
    return;
  }
  if (!s.active || s.simple || s.paused) return;
  world.quality?.(current().prefs);
  const room = rooms[s.room];
  world.room(room, [1, Math.ceil(room.max / 2), room.max][s.level]);
  refresh();
}
let voiceId = 0;
function quiet() {
  voiceId++;
  mic.silence();
  ai.stop();
  window.speechSynthesis?.cancel();
  s.speaking = false;
  world?.voice?.(0);
}
function stop() {
  request++;
  quiet();
  s.take?.stop();
  s.take = null;
  s.recording = s.busy = false;
}
export async function listen(text) {
  if (s.speaking) {
    quiet();
    refresh();
    return;
  }
  if (s.recording || s.busy) return;
  quiet();
  const v = view();
  if (v.secret) return;
  const line =
    typeof text === "string" ? text : v.say || [v.title, v.desc].join(". ");
  const id = voiceId;
  function end() {
    if (id === voiceId) {
      quiet();
      refresh();
    }
  }
  s.speaking = true;
  refresh();
  if (ai.ready()) {
    try {
      await ai.speak(line, (amplitude) => world?.voice?.(amplitude), end);
      return;
    } catch {
      if (id !== voiceId) return;
      note("Local AI voice unavailable. Trying the device voice.");
    }
  }
  const synth = window.speechSynthesis;
  const voice = synth
    ?.getVoices()
    .find((v) => v.localService && v.lang.startsWith("en"));
  if (!voice) {
    end();
    return note(
      "No local English voice found. Use captions or enable local AI in Settings.",
    );
  }
  const u = new SpeechSynthesisUtterance(line);
  u.voice = voice;
  u.rate = 0.9;
  u.onend = u.onerror = end;
  u.onstart = () => world?.voice?.(0.45);
  synth.speak(u);
}
export function go(page, form = {}) {
  if (s.recording && page !== "result") stop();
  quiet();
  request++;
  s.busy = false;
  s.page = page;
  s.form = form;
  s.error = "";
  s.message = "";
  s.reveal = false;
  if (page !== "recovery") s.code = null;
  if (
    ![
      "generating",
      "session",
      "result",
      "feedback",
      "decision",
      "reply",
      "hint",
      "pause",
      "ask",
      "answer",
      "difficulty",
    ].includes(page)
  ) {
    s.active = false;
    s.paused = false;
    s.samples = null;
    s.stats = null;
    s.answer = "";
    s.response = "";
    s.last = null;
    s.entry = page === "detail" ? s.entry : null;
    s.room = null;
    s.level = null;
    s.history = [];
    world?.room(null);
  }
  if (!s.active && page !== "result" && page !== "speech" && s.take) {
    s.take.stop();
    s.take = null;
  }
  if (page === "home") localStorage.setItem("conspee.welcome", "1");
  window.scrollTo(0, 0);
  refresh();
  if (
    (current().prefs.auto ||
      (ai.ready() && ["session", "answer"].includes(page))) &&
    ["check", "session", "feedback", "answer", "hint", "decision"].includes(
      page,
    )
  )
    listen();
}
export function home() {
  go("home");
}
export function field(name, value) {
  s.form[name] = value;
  s.error = "";
  refresh();
}
async function authenticate(mode) {
  const { name, email, password, confirm, code } = s.form;
  if (
    !email?.trim() ||
    !password ||
    (mode === "register" && !name?.trim()) ||
    (mode === "reset" && !code)
  )
    throw Error("Please fill in each field.");
  if (mode !== "login" && (password.length < 10 || password !== confirm))
    throw Error("Use at least 10 characters. Both passwords must match.");
  const token = ++request;
  s.busy = true;
  s.error = "";
  refresh();
  try {
    const user = await api("auth/" + mode, "POST", {
      email: email.trim(),
      password,
      ...(mode === "register"
        ? { name: name.trim() }
        : mode === "reset"
          ? { code }
          : {}),
    });
    localStorage.setItem("conspee.account", "yes");
    if (token === request) await enterAccount(user, true);
  } finally {
    if (token === request) {
      s.busy = false;
      refresh();
    }
  }
}
async function logout(remove = false) {
  const id = key();
  if (s.user)
    await api(
      remove ? "users/me" : "auth/logout",
      remove ? "DELETE" : "POST",
      null,
      id,
    );
  localStorage.removeItem("conspee.account");
  stop();
  ai.cancel();
  s.ai = "Off";
  await enterAccount(null, true);
  if (id !== "guest" || remove) {
    await write;
    await local(id, "delete");
  }
  if (id === "guest" && remove) {
    localStorage.removeItem("conspee.local.v1");
    await enterAccount(null);
  }
  go("welcome");
}
const authField = (name, label, type = "text", max = 128) => ({
  name,
  label,
  type,
  max,
});
const ages = ["Under 18", "18–24", "25–34", "35–49", "50–64", "65+"];
const pick = (name, label, options) => ({ name, label, options });
function profileForm() {
  const d = current();
  go("profile", {
    name: d.name,
    age: d.age,
    role: d.role,
    goal: d.goal,
    level: d.level,
    focus: d.focus,
    profession: d.profession,
    aim: d.aim,
  });
}
export { profileForm };
function questionnaire() {
  const d = current();
  d.draft ??= { index: 0, scenario: d.goal ?? 0, responses: {} };
  go("check");
}
const questions = [
  [
    "scenario",
    "Where would you like to feel more comfortable?",
    rooms.map((r) => r.name),
  ],
  ["anxiety", Q.anxiety],
  ["confidence", Q.confidence],
  ["comfort", Q.comfort],
  ["participation", Q.participation],
  ["avoidance", "Do you sometimes avoid this situation?", ["No", "Yes"]],
  ["stress", "Does this situation feel stressful?", ["No", "Yes"]],
  ["impact", Q.impact],
  ["disruption", Q.disruption],
  ...Object.values(domains)
    .flat()
    .map(([k, v]) => [
      k,
      v,
      ["Never", "Rarely", "Sometimes", "Often", "Very often"],
    ]),
];
function checkin(item) {
  if (!item) return current().legacy?.check;
  const a = item.responses,
    scenario = S[item.scenario];
  const r = compute({
    ...a,
    items: a,
    anxiety: { [scenario]: a.anxiety },
    scenario,
  });
  return {
    ...r,
    avoid: a.avoidance,
    available: true,
    profile64: r.fusion.profile64,
    gentle: !!r.suggestion.level,
    confidence: Math.round(a.confidence / 5),
  };
}
function context() {
  const d = current();
  const log = d.items
    .filter((x) => x.kind === "practice" || x.kind === "speech")
    .concat(d.legacy?.log || []);
  return { ...d, log, check: checkin(d.items.find((x) => x.kind === "check")) };
}
function completeCheck() {
  const d = current();
  const { scenario, responses } = d.draft;
  d.draft = null;
  if (d.goal == null) {
    d.goal = scenario;
    changed();
  }
  add("check", { scenario, responses, version: "m2-v1" });
  go("checked");
}
function checkView() {
  const draft = current().draft;
  const { index, responses } = draft;
  const [name, title, options] = questions[index];
  const selected = index ? responses[name] : draft.scenario;
  const move = (n) => {
    draft.index += n;
    persist();
    go("check");
  };
  return {
    title,
    over: "Check-in · " + (index + 1) + " of " + questions.length,
    progress: (index + 1) / questions.length,
    desc:
      index === 0
        ? "A personal reflection, not a diagnosis. Your draft saves on this device."
        : options
          ? "Think about your recent conversations."
          : "Choose from 0 (not at all) to 10 (very much).",
    back: index ? () => move(-1) : home,
    options: [
      ...(options || Array.from({ length: 11 }, (_, i) => String(i))).map(
        (label, i) =>
          choice(
            label,
            () => {
              if (index) responses[name] = i;
              else draft.scenario = i;
              persist();
              refresh();
            },
            selected === i,
          ),
      ),
      ...(selected != null
        ? [
            act(
              index === questions.length - 1 ? "Save check-in" : "Next",
              index === questions.length - 1 ? completeCheck : () => move(1),
              "primary",
            ),
          ]
        : []),
      act("Save & leave", home),
    ],
    scale: !options,
  };
}

async function record() {
  quiet();
  const id = ++request;
  const take = (s.take = new mic.Take());
  s.wave = [];
  s.sec = 0;
  s.error = "";
  s.recording = true;
  s.samples = null;
  s.stats = null;
  refresh();
  let last = 0;
  try {
    await take.start((time, value) => {
      if (request !== id || !s.recording) return;
      if (time < 0 || time >= 60) {
        finish();
        return;
      }
      if (time - last < 0.085) return;
      last = s.sec = time;
      s.wave = [...s.wave.slice(-49), value];
      world?.time(time.toFixed(1) + "s");
      refresh();
    });
  } catch (e) {
    take.stop();
    if (request !== id) return;
    s.recording = false;
    fail(
      Error(
        "Microphone unavailable. Allow microphone access over HTTPS or practise without a recording.",
      ),
    );
  }
}
async function finish() {
  if (!s.recording) return;
  const take = s.take,
    id = ++request;
  s.recording = false;
  s.busy = true;
  refresh();
  try {
    const result = await take.finish();
    if (id !== request) return;
    s.stats = result;
    s.samples = take.samples;
    s.take = null;
    go("result");
  } catch (e) {
    if (id === request) {
      s.busy = false;
      fail(e);
    }
  }
}
function playback() {
  if (s.speaking) {
    quiet();
    refresh();
    return;
  }
  quiet();
  s.speaking = true;
  mic.play(s.samples, () => {
    s.speaking = false;
    refresh();
  });
  refresh();
}
export function start(room, buddy = false) {
  const d = context();
  Object.assign(s, {
    room,
    buddy,
    active: true,
    paused: false,
    simple: false,
    level: d.level ?? initial(d, room),
    history: [],
    answer: "",
    stats: null,
    elapsed: 0,
  });
  return promptTurn();
}
function aiContext() {
  const d = context();
  return [
    rooms[s.room ?? d.goal ?? 0].name,
    levels[s.level ?? 0],
    d.profession || roles[d.role],
    d.aim || rooms[d.goal]?.name,
    ages[d.age],
    d.check?.gentle ? "One easy idea at a time" : "Keep it short",
    s.history?.slice(-2).join(" "),
    d.items.find((x) => x.kind === "chat")?.answer,
  ]
    .filter(Boolean)
    .join(". ");
}
async function promptTurn() {
  const d = context(),
    fallback = question(d, s.room, s.level, s.history.length, s.history);
  const previous = s.answer;
  Object.assign(s, {
    prompt: fallback.text,
    source: "Reviewed practice bank",
    started: Date.now(),
    elapsed: 0,
    answer: "",
    paused: false,
    stats: null,
    samples: null,
  });
  if (ai.ready()) {
    go("generating");
    s.active = true;
    s.busy = true;
    refresh();
    const token = request;
    const text = await ai.generate(
      "qg",
      aiContext(),
      previous || fallback.text,
    );
    if (token !== request) return;
    if (text && !s.history.includes(text)) {
      s.prompt = text;
      s.source = "SmolLM2 · local AI";
    }
  }
  showTurn();
}
function showTurn() {
  s.history.push(s.prompt);
  s.started = Date.now();
  go("session");
}
function remember(question, answer) {
  if (current().prefs.remember)
    add("chat", { room: s.room ?? current().goal ?? 0, question, answer });
}
async function ask() {
  const text = s.form.text?.trim();
  if (!text) throw Error("Enter a question to continue.");
  s.busy = true;
  refresh();
  const token = request;
  const answer = await ai.generate("qa", aiContext(), text);
  if (token !== request) return;
  s.response = answer || guidance(s.stats, current().focus);
  s.generated = !!answer;
  if (answer) remember(text, answer);
  go("answer");
}
function feedback(completed = true) {
  s.completed = completed;
  s.elapsed += Date.now() - s.started;
  s.started = Date.now();
  go("feedback", { preference: completed ? 1 : 3 });
}
function saveTurn() {
  const d = context(),
    f = s.form;
  const { comfort, avoidance, anxiety, participation } = f;
  const confidence10 = f.confidence;
  if (
    [comfort, confidence10, anxiety, participation, avoidance].some(
      (v) => v == null,
    )
  )
    throw Error("Choose each rating before saving.");
  const confidence = Math.round(confidence10 / 5);
  const preference = ["easier", "same", "more", "pause"][f.preference];
  const input = {
    confidence10,
    anxiety,
    participation,
    avoidance: Boolean(avoidance),
    completed: s.completed,
    preference,
  };
  const prev = d.log.find((x) => x.room === s.room);
  const decision = decideAdaptation(
    s.level,
    comfort,
    confidence,
    s.stats,
    prev?.stats,
    { ...input, prevState: prev?.memory },
  );
  s.last = add("practice", {
    ...input,
    room: s.room,
    level: s.level,
    buddy: s.buddy,
    prompt:
      s.source.startsWith("Smol") && !d.prefs.remember
        ? "Local AI prompt"
        : s.prompt,
    duration: Math.min(86400, Math.round(s.elapsed / 1000)),
    stats: s.stats,
    comfort,
    confidence,
    next: decision.next,
    action: decision.action,
    reason: decision.reason,
    memory: decision.userState,
  });
  if (s.answer) remember(s.prompt, s.answer);
  go("decision");
}
const scale = Array.from({ length: 11 }, (_, i) => String(i));
const returnToTurn = () => go(s.active ? "session" : "speech");
const ratingFields = [
  pick("comfort", "Comfort", ["Low", "Medium", "High"]),
  pick("confidence", "Confidence · 0 to 10", scale),
  pick("anxiety", "Anxiety · 0 to 10", scale),
  pick("participation", "Willingness to participate · 0 to 10", scale),
  pick("avoidance", "Did you hold back?", ["No", "Yes"]),
  pick("preference", "What would you like next?", [
    "Easier",
    "Same level",
    "More challenge",
    "Pause",
  ]),
];
function statsView(stats) {
  const valid = stats.windows && !stats.failed;
  return [
    ["Duration", stats.seconds.toFixed(1) + " s"],
    ["Pauses", String(stats.gaps)],
    ["Time in pauses", stats.quiet.toFixed(1) + " s"],
    ["Estimated syllables / active minute", String(stats.rate)],
    [
      "Windows flagged",
      valid ? stats.flagged + " / " + stats.windows : "Unavailable",
    ],
    ...types.map((label, i) => [
      label,
      valid
        ? stats.counts[i] +
          " clips" +
          (stats.scores ? " · " + (stats.scores[i] * 100).toFixed(1) + "%" : "")
        : "—",
    ]),
  ];
}
function activity() {
  const recording = s.recording;
  const back = s.active ? () => go("rooms") : home;
  if (recording)
    return {
      title: "Listening…",
      over: "On this device",
      desc: "Speak naturally for 3 to 60 seconds.",
      options: [
        act("Stop & analyse", finish, "primary"),
        act("Discard", () => {
          stop();
          returnToTurn();
        }),
      ],
    };
  if (s.busy)
    return {
      title:
        s.page === "generating"
          ? "Preparing a question…"
          : s.page === "ask"
            ? "Thinking…"
            : "Checking speech…",
      desc: "Working on this device.",
      options:
        s.page === "generating"
          ? [act("Use reviewed question", showTurn)]
          : [act("Cancel", returnToTurn)],
    };
  const microphone = act(
    "Record my voice",
    record,
    "primary",
    "Allow microphone · 3–60 seconds",
    "Mic",
  );
  const guidanceText = guidance(s.stats, current().focus);
  switch (s.page) {
    case "speech":
      return {
        title: "Speech assessment",
        over: "Your voice stays on this device",
        desc: "Read the passage or speak freely. By choosing Record my voice you agree to temporary microphone capture and local analysis. Only saved summaries can sync.",
        quote:
          "“This morning I took a walk through the park. There were a few people by the lake, and the air felt cool and fresh.”",
        options: [microphone, link("Practise without recording", "rooms")],
      };
    case "result":
      return {
        title: "Your speech patterns",
        desc:
          (s.stats.failed
            ? "The classifier was unavailable. Try again online. "
            : "") +
          "Counts show flagged 3-second clips and percentages show mean model scores. These estimates cannot diagnose stuttering.",
        rows: statsView(s.stats),
        back: returnToTurn,
        options: [
          s.active
            ? act("Continue to feedback", () => feedback(), "primary")
            : act(
                "Save assessment",
                () => {
                  add("speech", { stats: s.stats });
                  go("progress");
                },
                "primary",
              ),
          act(s.speaking ? "Stop playback" : "Play recording", playback),
          act("Try again", returnToTurn),
          act("Discard & leave", home),
        ],
      };
    case "session":
      return {
        title: s.prompt,
        over: rooms[s.room].name + " · " + levels[s.level],
        desc:
          s.source +
          ". Recording analyses sound only. Type a reply for a follow-up. Audio stays here.",
        back,
        options: [
          microphone,
          link("Type a reply", "reply"),
          act("I spoke without recording", () => feedback()),
          act(s.speaking ? "Stop audio" : "Replay question", () =>
            listen(s.prompt),
          ),
          link("Get a hint", "hint"),
          link("Difficulty", "difficulty"),
          act("Pause", () => {
            s.paused = true;
            s.elapsed += Date.now() - s.started;
            go("pause");
          }),
          act("Skip question", promptTurn),
          link("Ask AI Buddy", "ask"),
          act("End practice", () => feedback(false), "danger"),
          act(s.simple ? "Show room" : "Hide room", () => {
            s.simple = !s.simple;
            refresh();
            scene();
          }),
        ],
        say: s.prompt,
      };
    case "hint":
      return {
        title: "One idea at a time",
        desc: guidanceText,
        options: [act("Back to question", returnToTurn, "primary")],
        back: returnToTurn,
      };
    case "pause":
      return {
        title: "Take your time",
        desc: "Your prompt will be here when you’re ready.",
        options: [
          act(
            "Resume",
            () => {
              s.started = Date.now();
              s.paused = false;
              returnToTurn();
            },
            "primary",
          ),
          act("End practice", () => {
            s.started = Date.now();
            feedback(false);
          }),
        ],
      };
    case "difficulty":
      return {
        title: "Choose a pace",
        desc: "You can change the level whenever you like.",
        back: returnToTurn,
        options: levels.map((l, i) =>
          choice(
            l,
            () => {
              s.level = i;
              promptTurn();
            },
            s.level === i,
          ),
        ),
      };
    case "reply":
      return {
        title: "Your reply",
        desc: s.prompt,
        fields: [authField("text", "Reply", "textarea", 300)],
        back: returnToTurn,
        options: [
          act(
            "Review my turn",
            () => {
              if (!s.form.text?.trim()) throw Error("Enter a reply first.");
              s.answer = s.form.text.trim();
              feedback();
            },
            "primary",
          ),
        ],
      };
    case "ask":
      return {
        title: "Ask AI Buddy",
        desc: ai.ready()
          ? "Ask about speaking practice. Local AI can make mistakes. Avoid sharing personal details."
          : "Enable local AI in Settings for questions and answers. Reviewed tips are available offline.",
        fields: ai.ready()
          ? [authField("text", "Question", "textarea", 300)]
          : [],
        back: s.active ? returnToTurn : () => go("buddy"),
        options: ai.ready()
          ? [act("Ask", ask, "primary")]
          : [
              link("AI settings", "models", "primary"),
              s.active
                ? link("Get a hint", "hint")
                : link("Practice tips", "tips"),
            ],
      };
    case "answer":
      return {
        title: s.generated ? "Local AI response" : "Reviewed practice tip",
        desc: s.response,
        options: [
          link("Ask another question", "ask"),
          s.active
            ? act("Return to practice", returnToTurn)
            : link("AI Buddy", "buddy"),
        ],
      };
    case "feedback":
      return {
        title: "How did that feel?",
        desc: "0 means not at all. 10 means very much. Your preference helps choose the next question.",
        fields: ratingFields,
        back: returnToTurn,
        options: [
          act("Save practice", saveTurn, "primary"),
          act("Leave without saving", home),
        ],
      };
    case "decision":
      return {
        title: s.last.action,
        desc: s.last.reason + " " + guidanceText,
        options: [
          ...(s.last.preference === "pause" || s.last.action.startsWith("Pause")
            ? []
            : [
                act(
                  "Next question · " + levels[s.last.next],
                  () => {
                    s.level = s.last.next;
                    promptTurn();
                  },
                  "primary",
                ),
              ]),
          link("Change difficulty", "difficulty"),
          link("See progress", "progress"),
          act("Finish", home),
        ],
      };
  }
}

const pages = [
  "speech",
  "result",
  "session",
  "generating",
  "hint",
  "pause",
  "difficulty",
  "reply",
  "ask",
  "answer",
  "feedback",
  "decision",
];
const metrics = ["Confidence", "Anxiety", "Participation", "Flagged clips"];
function values(item) {
  const a = item.responses || item;
  return [
    a.confidence10 ??
      (item.responses
        ? a.confidence
        : a.confidence == null
          ? null
          : a.confidence * 5),
    a.anxiety,
    a.participation,
    item.stats?.windows && !item.stats.failed
      ? Math.round((item.stats.flagged / item.stats.windows) * 100)
      : null,
  ];
}
function report(d) {
  const records = d.items
    .filter((x) => x.kind !== "chat")
    .concat(d.legacy?.log || []);
  const turns = records.filter((x) => x.room != null);
  const done = turns.filter((x) => x.completed === true);
  const plots = metrics.map((_, i) =>
    records
      .map((x) => ({ at: x.at, value: values(x)[i] }))
      .filter((x) => x.value != null)
      .slice(0, 12)
      .reverse(),
  );
  const latest = plots.map((p) => p.at(-1)?.value);
  const n = new Set(done.map((x) => x.room)).size;
  return {
    records,
    plots,
    n,
    bars: [
      ["Rooms tried", n, 6],
      ["Confidence", latest[0], 10],
      ["Anxiety", latest[1], 10],
    ],
    rows: [
      ["Completed turns", done.length],
      [
        "Practice time",
        Math.round(
          (turns.reduce(
            (a, r) => a + (r.duration || r.stats?.seconds || 0),
            0,
          ) /
            60) *
            10,
        ) /
          10 +
          " min",
      ],
      ["Goal", d.aim || rooms[d.goal]?.name || "Choose in Profile"],
      ["Participation", latest[2] == null ? "—" : latest[2] + "/10"],
      ...rooms.map((r) => [
        r.name,
        done.filter((x) => x.room === r.i).length + " completed",
      ]),
    ],
  };
}
function download(name, content, type) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = "conspee-" + name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  note("Download requested. Check this browser’s downloads.");
}
function csv(records) {
  const lines = [
    [
      "Date",
      "Activity",
      "Level",
      "Complete",
      "Seconds",
      ...metrics,
      "Pauses",
      "Estimated syllables per active minute",
      ...types,
      "Next step",
    ],
    ...records.map((x) => [
      new Date(x.at).toISOString(),
      rooms[x.room]?.name || x.kind || "Assessment",
      levels[x.level],
      x.completed,
      x.duration || x.stats?.seconds,
      ...values(x),
      x.stats?.gaps,
      x.stats?.rate,
      ...(x.stats?.counts || Array(5).fill(null)),
      x.action,
    ]),
  ];
  download(
    "progress.csv",
    lines
      .map((line) =>
        line
          .map(
            (x) =>
              '"' +
              String(x ?? "")
                .replace(/^[\s]*[=+@-]/, "'$&")
                .replaceAll('"', '""') +
              '"',
          )
          .join(","),
      )
      .join("\r\n"),
    "text/csv",
  );
}
async function pack() {
  if (!navigator.serviceWorker) throw Error("Offline support unavailable.");
  const reg = await navigator.serviceWorker.ready;
  const channel = new MessageChannel();
  channel.port1.onmessage = (e) =>
    note(
      e.data
        ? "All rooms and the speech model are ready offline."
        : "Could not save every file. Check storage and retry.",
    );
  reg.active.postMessage("pack", [channel.port2]);
  note("Saving rooms and speech analysis…");
}
async function models() {
  s.ai = "Preparing…";
  refresh();
  try {
    const result = await ai.load((mb) => {
      s.ai = "Loading · " + mb + " MB";
      refresh();
    }, current().prefs.quality === "Low");
    s.ai =
      "Ready · " +
      result.device +
      " · " +
      (result.bytes / 1e6).toFixed(1) +
      " MB of models";
  } catch (e) {
    if (s.ai !== "Off") {
      ai.cancel();
      s.ai = "Unavailable";
      note(
        "Could not start local AI. Check storage and network or use reviewed questions.",
      );
    }
  }
  refresh();
}
const activityLabels = [
  "Speech Assessment",
  "Psychological Check-in",
  "Practice Scenarios",
  "Guided Training",
  "Progress Report",
];
export function view() {
  const d = context(),
    prefs = d.prefs;
  const ranking = rankRooms(d),
    best = rooms[ranking[0].i];
  const back = home;
  const main = [
    link(activityLabels[0], "speech", "", "", "Mic"),
    act(activityLabels[1], questionnaire, "", "", "Brain"),
    link(activityLabels[2], "rooms", "", "WebXR", "Headset"),
    link(activityLabels[3], "tips", "", "", "GraduationCap"),
    link(activityLabels[4], "progress", "", "", "Chart"),
  ];
  const settings = link("Settings", "settings", "", "", "Settings");
  const account = act("Profile", profileForm, "", "", "User");
  const auth =
    s.user && !s.expired
      ? [link("Sign out", "logout")]
      : [
          link("Sign in", "login", "primary"),
          link("Create account", "register"),
        ];
  const help = link("Help", "help");
  const buddy = link("AI Buddy", "buddy", "", "", "Bot");
  const options = [...main, buddy, account, settings, help, ...auth];
  const base = {
    title: "ConSpee",
    over: "Speaking practice",
    options,
    back,
    nav: [act("Dashboard", home, "", "", "Home"), ...main, buddy, settings],
    account,
  };
  if (s.page === "home")
    return {
      ...base,
      title: "Speak confidently with ConSpee",
      desc: "Practise at your own pace. Choose where you’d like to begin.",
      back: null,
      main,
      report: report(d),
      best,
    };
  if (pages.includes(s.page)) return { ...base, ...activity() };
  if (s.page === "check") return { ...base, ...checkView() };
  if (["register", "login", "reset"].includes(s.page)) {
    const mode = s.page,
      create = mode === "register",
      login = mode === "login",
      reset = mode === "reset",
      label = create ? "Create account" : login ? "Sign in" : "Reset password";
    return {
      ...base,
      title: label,
      secret: true,
      desc: s.busy
        ? "Connecting securely…"
        : reset
          ? "Use the one-time code you saved when creating your account."
          : login
            ? "Return to your saved practice."
            : "Use at least 10 characters. You choose whether to sync your results.",
      fields: [
        ...(create ? [authField("name", "Display name", "text", 48)] : []),
        authField("email", "Email", "email", 254),
        ...(reset ? [authField("code", "Recovery code", "password")] : []),
        authField("password", reset ? "New password" : "Password", "password"),
        ...(!login
          ? [authField("confirm", "Confirm password", "password")]
          : []),
      ],
      options: [
        act(label, () => authenticate(mode), "primary"),
        act(s.reveal ? "Hide password" : "Show password", () => {
          s.reveal = !s.reveal;
          refresh();
        }),
        ...(login
          ? [
              link("Forgot password", "reset"),
              link("Create account", "register"),
            ]
          : [link("Sign in", "login")]),
        ...(s.google && !s.immersive
          ? [
              act("Continue with Google", () => {
                localStorage.setItem("conspee.account", "yes");
                location.href = "/api/auth/google";
              }),
            ]
          : []),
      ],
    };
  }
  if (s.page === "welcome")
    return {
      ...base,
      title: "Speak with confidence",
      desc: "Get to know your voice and practise conversations at your own pace.",
      back: null,
      options: [
        ...auth,
        act("Continue as guest", home),
        link("How it works", "onboard"),
        help,
        settings,
      ],
    };
  if (s.page === "onboard")
    return {
      ...base,
      title: "Start with one small step",
      desc: "Choose a goal, check how you feel, then try speaking in a room. You can type instead, pause or leave at any time. ConSpee offers practice, not a clinical diagnosis.",
      options: [account, main[1], act("Explore dashboard", home)],
    };
  if (s.page === "recovery")
    return {
      ...base,
      title: "Save your recovery code",
      secret: true,
      desc:
        "Keep this one-time code private. It is the only way to reset your password. " +
        s.code,
      back: null,
      options: [act("I saved the code", profileForm, "primary")],
    };
  if (s.page === "checked")
    return {
      ...base,
      title: "Check-in saved",
      desc: [
        ...d.check.suggestion.reasons,
        ranking[0].reason +
          ". Try " +
          best.name +
          " at a " +
          levels[initial(d, best.i)].toLowerCase() +
          " pace.",
      ].join(" "),
      rows: Object.entries(d.check.domains).map(([name, r]) => [
        name,
        r.mean + " / 4",
      ]),
      options: [
        act("Try " + best.name, () => start(best.i), "primary"),
        main[2],
        main[4],
      ],
    };
  if (s.page === "rooms")
    return {
      ...base,
      title: "Practice scenarios",
      desc:
        "Suggested for you · " +
        best.name +
        ". " +
        ranking[0].reason +
        ". Choose any room or change your goals.",
      options: [
        ...ranking.map(({ i, reason }) => ({
          ...act(
            rooms[i].name,
            () => start(i),
            "",
            levels[d.level ?? initial(d, i)] + " · " + reason,
          ),
          room: i,
        })),
        account,
        buddy,
      ],
    };
  if (s.page === "buddy")
    return {
      ...base,
      title: "AI Buddy",
      desc: ai.ready()
        ? "Local AI is ready. Use typed replies for follow-up questions. AI can make mistakes."
        : "Start with reviewed prompts or enable optional local AI for generated questions and voice.",
      options: [
        act(
          "Start conversation",
          () => start(best.i, true),
          "primary",
          best.name,
        ),
        link("Ask a question", "ask"),
        link("AI settings", "models"),
        main[2],
        main[3],
        ...(prefs.remember ? [link("Saved conversations", "chats")] : []),
      ],
    };
  if (s.page === "tips")
    return {
      ...base,
      title: "Guided training",
      desc: guidance(d.log.find((x) => x.stats)?.stats, d.focus),
      options: [
        act("Try a short exchange", () => start(0), "primary"),
        main[0],
        main[1],
        main[2],
      ],
    };
  if (s.page === "progress") {
    const r = report(d),
      i = s.metric || 0;
    return {
      ...base,
      title: "Your progress",
      desc:
        ranking[0].reason +
        " · Try " +
        best.name +
        ". Trends use up to 12 recent entries. Lower anxiety means less worry.",
      report: r,
      plot: r.plots[i],
      metric: metrics[i],
      rows: r.rows,
      options: [
        ...metrics.map((m, n) =>
          choice(
            m,
            () => {
              s.metric = n;
              refresh();
            },
            n === i,
          ),
        ),
        link("Session history", "history"),
        act("Export CSV", () => csv(r.records)),
        link("Print or share", "review"),
        act("Try " + best.name, () => start(best.i), "primary"),
      ],
    };
  }
  if (s.page === "review")
    return {
      ...base,
      title: "Private review",
      desc: "This report contains personal ratings. Print or save a PDF only if you want to share it with someone you trust. No report is sent automatically.",
      rows: report(d).rows,
      report: report(d),
      options: [
        act("Print report", () => window.print(), "primary"),
        act("Download CSV", () => csv(report(d).records)),
        main[4],
      ],
    };
  if (["history", "chats"].includes(s.page)) {
    const chat = s.page === "chats",
      list = chat
        ? d.items.filter((x) => x.kind === "chat")
        : report(d).records;
    return {
      ...base,
      title: chat ? "Saved conversations" : "Session history",
      desc: list.length
        ? "Select an entry for details."
        : "Nothing saved here yet.",
      options: [
        ...list.map((x) =>
          act(
            rooms[x.room]?.name ||
              (x.kind === "check" ? "Check-in" : "Speech assessment"),
            () => {
              s.entry = x;
              go("detail");
            },
            "",
            new Date(x.at).toLocaleString(),
          ),
        ),
        chat ? buddy : main[4],
      ],
    };
  }
  if (s.page === "detail") {
    const x = s.entry;
    return {
      ...base,
      title: rooms[x.room]?.name || "Assessment",
      desc: x.question
        ? x.question + " " + x.answer
        : [x.prompt, x.action, x.reason].filter(Boolean).join(" "),
      rows: [
        ...(x.stats ? statsView(x.stats) : []),
        ...Object.entries(x.responses || {}),
        ...metrics.map((m, i) => [m, values(x)[i] ?? "—"]),
      ],
      options: [
        link("Back to history", x.kind === "chat" ? "chats" : "history"),
        main[4],
      ],
    };
  }
  if (s.page === "profile")
    return {
      ...base,
      title: "Your profile",
      desc: s.user?.email || "Guest preferences stay on this device.",
      fields: [
        authField("name", "Display name", "text", 48),
        pick("age", "Age group", ages),
        pick("role", "Role", roles),
        authField("profession", "Profession", "text", 120),
        pick(
          "goal",
          "Preferred scenario",
          rooms.map((r) => r.name),
        ),
        authField("aim", "Communication goal", "text", 120),
        pick("focus", "Speech focus", types),
        pick("level", "Starting difficulty", levels),
      ],
      options: [
        act(
          "Save profile",
          () => {
            if (!s.form.name?.trim()) throw Error("Enter your display name.");
            Object.assign(current(), s.form);
            changed();
            home();
          },
          "primary",
        ),
        settings,
        ...auth,
      ],
    };
  if (s.page === "settings") {
    const toggle = (key, label) =>
      choice(
        label + " · " + (prefs[key] ? "On" : "Off"),
        () => {
          const space = current();
          if (key === "remember" && !prefs.remember) return go("consent");
          if (key === "sync" && !prefs.sync) return go("sync");
          if (key === "remember")
            space.items = space.items.filter((x) => x.kind !== "chat");
          prefs[key] = !prefs[key];
          changed();
        },
        prefs[key],
      );
    return {
      ...base,
      title: "Settings",
      desc:
        (s.online ? s.status : "Offline · changes stay on this device") +
        " · " +
        d.pending.length +
        " waiting",
      options: [
        account,
        ...auth,
        link("Local AI & voice", "models", "", s.ai),
        toggle("auto", "Read aloud"),
        toggle("large", "Large text"),
        toggle("contrast", "High contrast"),
        toggle("motion", "Reduce motion"),
        act("Rendering · " + prefs.quality, () => {
          const levels = ["Low", "Balanced", "High"];
          prefs.quality = levels[(levels.indexOf(prefs.quality) + 1) % 3];
          world?.quality?.(prefs);
          changed();
        }),
        ...(s.user
          ? [
              toggle("sync", "Sync practice history"),
              act("Sync now", synchronize),
            ]
          : []),
        toggle("remember", "Keep conversations"),
        act("Save rooms & speech offline", pack),
        installEvent
          ? act("Install app", () => installEvent.prompt())
          : link("Install instructions", "help"),
        ...(s.update
          ? [
              act("Apply update", () => {
                s.updating = true;
                s.update();
              }),
            ]
          : []),
        act("Export my data", () =>
          download(
            "data.json",
            JSON.stringify({
              ...profile(d),
              email: s.user?.email,
              items: d.items,
              legacy: d.legacy,
            }),
            "application/json",
          ),
        ),
        link(
          s.user ? "Delete account" : "Clear guest data",
          "delete",
          "danger",
        ),
        help,
      ],
    };
  }
  if (s.page === "sync" || s.page === "consent") {
    const cloud = s.page === "sync";
    return {
      ...base,
      title: cloud ? "Sync practice history?" : "Keep conversations?",
      desc: cloud
        ? "Send saved assessments, ratings and session summaries to your private account on MongoDB Atlas through Render. This includes existing local entries. No voice recordings are sent."
        : "Retain typed exchanges for 30 days on this device and, if sync is enabled, in your account. Turn this off to remove saved conversations.",
      options: [
        act(
          "I agree",
          () => {
            const space = current();
            if (cloud) {
              prefs.sync = true;
              space.pending = d.items.map((x) => x.id);
            } else prefs.remember = true;
            changed();
            go("settings");
          },
          "primary",
        ),
        settings,
      ],
    };
  }
  if (s.page === "models")
    return {
      ...base,
      title: "On-device AI",
      desc:
        "SmolLM2 Q4 and KittenTTS Nano INT8 download from Hugging Face. Allow about 240 MB of storage. Running both models can use several GB of RAM. Low graphics mode uses the CPU. Prompts stay on this device. " +
        s.ai,
      options: [
        ...(s.ai === "Off" || s.ai === "Unavailable"
          ? [act("Enable local AI", models, "primary")]
          : [
              act(ai.ready() ? "Unload AI" : "Cancel download", () => {
                ai.cancel();
                s.ai = "Off";
                refresh();
              }),
            ]),
        act("Remove cached AI files", async () => {
          await ai.clear();
          s.ai = "Off";
          refresh();
        }),
        buddy,
        settings,
      ],
    };
  if (["delete", "logout"].includes(s.page)) {
    const remove = s.page === "delete";
    return {
      ...base,
      title: remove
        ? s.user
          ? "Delete your account?"
          : "Clear guest history?"
        : "Sign out?",
      desc: remove
        ? "This permanently removes this profile and saved history."
        : "This clears your local account history, including any unsynced entries. Export a copy first if needed.",
      options: [
        settings,
        act(
          remove ? "Permanently delete" : "Sign out now",
          () => logout(remove),
          "danger",
        ),
      ],
    };
  }
  return {
    ...base,
    title: "Using ConSpee",
    desc:
      "Install from your browser menu or Share → Add to Home Screen. Use HTTPS for recording and VR. In VR point and select, squeeze to recenter and use sticks to move. " +
      (s.xr
        ? "Your browser reports immersive VR support."
        : "Immersive VR needs a supported headset and browser. Drag rooms or use arrow keys on screen."),
    options: [
      link("How it works", "onboard"),
      settings,
      act("Dashboard", home),
    ],
  };
}
