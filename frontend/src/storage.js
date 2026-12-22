// Keep account data behind a live session. Offline reloads open the guest space.
const open = new Promise((ok, fail) => {
  const r = indexedDB.open("conspee-studio", 1);
  r.onupgradeneeded = () => r.result.createObjectStore("spaces");
  r.onerror = () => fail(r.error);
  r.onsuccess = () => ok(r.result);
});
export async function local(key, action = "get", data) {
  const db = await open;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(
      "spaces",
      action === "get" ? "readonly" : "readwrite",
    );
    const table = tx.objectStore("spaces");
    const req = action === "put" ? table.put(data, key) : table[action](key);
    tx.oncomplete = () => resolve(req.result);
    tx.onabort = () => reject(tx.error);
  });
}
export const defaults = {
  large: false,
  motion: false,
  contrast: false,
  quality: "Balanced",
  auto: false,
  remember: false,
  sync: false,
  captions: true,
};
export function fresh(name = "Guest") {
  return {
    name,
    items: [],
    pending: [],
    prefs: { ...defaults },
    draft: null,
    dirty: false,
    legacy: null,
  };
}
export async function api(path, method = "GET", data, id) {
  const headers = { "X-ConSpee": "1" };
  if (id) headers["X-Account"] = id;
  if (method === "DELETE") headers["X-Confirm-Delete"] = id;
  if (data) headers["Content-Type"] = "application/json";
  const res = await fetch("/api/" + path, {
    method,
    headers,
    cache: "no-store",
    signal: AbortSignal.timeout(70000),
    body: data ? JSON.stringify(data) : undefined,
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body)
    throw Object.assign(
      Error(
        body?.detail || "Sync unavailable. Your local practice can continue.",
      ),
      { status: res.status },
    );
  return body;
}
const paths = {
  check: "assessments/psychological",
  speech: "assessments/speech",
  practice: "practice/sessions",
  chat: "conversations",
};
export function profile({
  name,
  age,
  role,
  goal,
  level,
  focus,
  aim,
  profession,
  prefs,
}) {
  return { name, age, role, goal, level, focus, aim, profession, prefs };
}
export async function sync(space, id, active) {
  const remote = await api("users/me", "GET", null, id);
  if (!active()) return;
  if (!space.dirty) {
    const old = remote.legacy;
    if (old && !Object.keys(remote.profile).length) {
      for (const key of ["role", "goal", "focus"])
        if (Number.isInteger(old[key])) space[key] = old[key];
    }
    Object.assign(space, remote.profile, {
      name: remote.name || "Member",
      prefs: { ...defaults, ...remote.prefs },
      legacy: old,
    });
  }
  if (space.dirty) {
    const version = space.dirty;
    await api("users/me", "PATCH", profile(space), id);
    if (!active()) return;
    if (version === space.dirty) space.dirty = false;
  }
  if (!space.prefs.remember)
    space.items = space.items.filter((e) => e.kind !== "chat");
  if (!space.prefs.sync) return;
  for (const key of [...space.pending]) {
    if (!active() || !space.prefs.sync) return;
    const item = space.items.find((e) => e.id === key);
    if (item && (item.kind !== "chat" || space.prefs.remember)) {
      const { kind, ...row } = item;
      await api(paths[kind], "POST", row, id);
    }
    space.pending = space.pending.filter((k) => k !== key);
  }
  let skip = 0;
  const saved = [];
  do {
    const page = await api(
      "progress/history?limit=100&skip=" + skip,
      "GET",
      null,
      id,
    );
    if (!active() || !space.prefs.sync) return;
    saved.push(...page);
    if (page.length < 100) break;
    skip += page.length;
  } while (true);
  const unique = new Map([...saved, ...space.items].map((x) => [x.id, x]));
  space.items = [...unique.values()]
    .filter(
      (x) =>
        x.kind !== "chat" ||
        (space.prefs.remember && Date.now() - x.at < 2592e6),
    )
    .sort((a, b) => b.at - a.at);
}
