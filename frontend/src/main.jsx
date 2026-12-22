import React, { useSyncExternalStore, useEffect, lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import {
  AudioLines,
  House,
  Mic,
  Brain,
  Gamepad2,
  GraduationCap,
  ChartNoAxesColumnIncreasing,
  Settings,
  Bot,
  UserRound,
  ChevronRight,
  ChevronDown,
  ArrowRight,
  ArrowLeft,
  Menu,
  Volume2,
  MessageCircle,
  Lightbulb,
  TrendingUp,
  Headset,
  WifiOff,
  Check,
  Square,
  TriangleAlert,
} from "lucide-react";
import {
  s,
  subscribe,
  snapshot,
  view,
  boot,
  go,
  field,
  tap,
  home,
  listen,
  scene,
  xr,
  rooms,
  profileForm,
  start,
} from "./session.js";
import "./style.css";
const Trends = lazy(() => import("./Trends.jsx"));
const icons = {
  Home: House,
  Mic,
  Brain,
  Headset: Gamepad2,
  GraduationCap,
  Chart: ChartNoAxesColumnIncreasing,
  Settings,
  Bot,
  User: UserRound,
};
const Icon = ({ name }) => {
  const Item = icons[name] || ChevronRight;
  return <Item aria-hidden />;
};
function Brand() {
  return (
    <button className="brand" onClick={home}>
      <AudioLines /> ConSpee
    </button>
  );
}
function Art({ room }) {
  const p = [3, 0, 1, 2, 4, 5][room];
  return (
    <div
      className="picture"
      aria-hidden
      style={{
        backgroundPosition:
          [0, 50, 100][p % 3] + "% " + (p >= 3 ? 100 : 0) + "%",
      }}
    />
  );
}
const titles = [
  "One-to-One",
  "Classroom",
  "Interview",
  "Public Speaking",
  "Workplace",
  "Online Call",
];
function Card({ a }) {
  const disabled =
    s.busy && !["Cancel", "Use reviewed question"].includes(a.label);
  return (
    <button
      type="button"
      disabled={disabled}
      className={"option " + a.kind + (a.room != null ? " room" : "")}
      onClick={() => tap(a)}
    >
      {a.room != null ? (
        <Art room={a.room} />
      ) : a.icon ? (
        <Icon name={a.icon} />
      ) : null}
      <span>
        {a.label}
        {a.detail && <small>{a.detail}</small>}
      </span>
      {a.kind === "sel" && <Check />}
    </button>
  );
}
function Progress({ report }) {
  return (
    <section className="glass progress">
      <button onClick={() => go("progress")} className="sectionTitle">
        <TrendingUp />
        Your Progress
        <ChevronRight />
      </button>
      <div className="meters">
        <div className="donut" style={{ "--angle": report.n * 60 + "deg" }}>
          <div>
            <strong>{report.n}/6</strong>
            <small>Rooms tried</small>
          </div>
        </div>
        <div className="bars">
          {report.bars.map(([label, value, max], i) => {
            const Symbol = [AudioLines, UserRound, Brain][i];
            return (
              <div key={label}>
                <Symbol />
                <div>
                  <span>
                    {i === 0 ? "Coverage" : label}
                    <b>
                      {value == null
                        ? "—"
                        : i === 0
                          ? Math.round((value / max) * 100) + "%"
                          : value + "/10"}
                    </b>
                  </span>
                  <div className="track">
                    <i style={{ width: ((value || 0) / max) * 100 + "%" }} />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
function Dashboard({ v }) {
  return (
    <div className="dashboard">
      <div className="summary">
        <section className="glass hero">
          <img src="/hero.webp" alt="" fetchPriority="high" />
          <div>
            <h1>
              Speak Confidently
              <br />
              With <em>ConSpee</em>
            </h1>
            <p>
              Assess <i /> Practice <i /> Train <i /> Improve
            </p>
            <button className="peach" onClick={() => go("speech")}>
              Start Assessment <ArrowRight />
            </button>
          </div>
        </section>
        <Progress report={v.report} />
      </div>
      <section className="quick">
        <h2>Quick Actions</h2>
        <div>
          {v.main.map((a, i) => (
            <button key={a.label} onClick={() => tap(a)}>
              <Icon name={a.icon} />
              <span>
                {a.label}
                {i === 2 && <small>WebXR</small>}
              </span>
              <ArrowRight />
            </button>
          ))}
          <button className="mobileBuddy" onClick={() => go("buddy")}>
            <Bot />
            <span>AI Buddy</span>
            <ArrowRight />
          </button>
        </div>
      </section>
      <div className="bottom">
        <section className="glass scenarios">
          <div className="heading">
            <h2>
              <Gamepad2 />
              Practice Scenarios
            </h2>
            <button onClick={() => go("rooms")}>
              View all <ArrowRight />
            </button>
          </div>
          <div className="tiles">
            {[1, 2, 3, 0, 4, 5].map((i) => (
              <button key={i} onClick={() => tap({ run: () => start(i) })}>
                <Art room={i} />
                <span>{titles[i]}</span>
              </button>
            ))}
          </div>
        </section>
        <section className="glass assistant">
          <div>
            <img src="/buddy.webp" alt="" />
            <div>
              <h2>AI Assistant</h2>
              <p>Your speaking guide</p>
            </div>
          </div>
          <p>What would you like to practise today?</p>
          <div className="mini">
            <button onClick={() => go("buddy")}>
              <Mic />
              Practise
            </button>
            <button onClick={() => go("tips")}>
              <Lightbulb />
              Get tips
            </button>
            <button onClick={() => go("ask")}>
              <MessageCircle />
              Ask me
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
function Fields({ fields, submit }) {
  if (!fields?.length) return null;
  return (
    <form
      className="fields"
      onSubmit={(e) => {
        e.preventDefault();
        if (submit && !s.busy) tap(submit);
      }}
    >
      {fields.map(({ name, label, type, max, options }) => {
        const props = {
          name,
          id: name,
          value: s.form[name] ?? "",
          onChange: (e) => field(name, e.target.value),
          maxLength: max,
          required: s.page !== "profile",
        };
        return (
          <label key={name}>
            {label}
            {options ? (
              <select
                {...props}
                onChange={(e) =>
                  field(
                    name,
                    e.target.value === "" ? null : Number(e.target.value),
                  )
                }
              >
                <option value="">Select…</option>
                {options.map((item, i) => (
                  <option key={i} value={i}>
                    {item}
                  </option>
                ))}
              </select>
            ) : type === "textarea" ? (
              <textarea {...props} />
            ) : (
              <input
                {...props}
                type={s.reveal && type === "password" ? "text" : type}
                autoComplete={
                  type === "password"
                    ? s.page === "login"
                      ? "current-password"
                      : "new-password"
                    : name === "email"
                      ? "email"
                      : "off"
                }
              />
            )}
          </label>
        );
      })}
      <button hidden type="submit">
        Submit
      </button>
    </form>
  );
}
function Wave() {
  const levels = [...Array(Math.max(0, 50 - s.wave.length)).fill(0), ...s.wave];
  return (
    <div className="wave">
      {levels.map((x, i) => (
        <i key={i} style={{ height: 4 + x * 54 }} />
      ))}{" "}
      <b>{s.sec.toFixed(1)}s</b>
    </div>
  );
}
function Panel({ v }) {
  const welcome = s.page === "welcome";
  const background = {
    speech: "studio",
    check: "check-in",
    progress: "progress",
    rooms: "practice-rooms",
  }[s.page];
  return (
    <article className={"glass panel " + s.page + (s.active ? " inRoom" : "")}>
      {s.active && !s.paused && !s.simple && (
        <div id="viewport">
          <small id="sceneStatus" role="status">
            Opening room…
          </small>
        </div>
      )}
      {welcome && (
        <div className="intro">
          <Brand />
          <img src="/hero.webp" alt="" />
        </div>
      )}
      {background && s.page === "speech" && !s.recording && (
        <img
          className="studio"
          src={"/images/" + background + ".webp"}
          alt=""
        />
      )}
      {["buddy", "ask", "answer", "models"].includes(s.page) && (
        <img src="/buddy.webp" alt="" className="bot" />
      )}
      <div className="panelHead">
        {v.back ? (
          <button onClick={v.back} aria-label="Back">
            <ArrowLeft />
          </button>
        ) : (
          <span />
        )}
        <b>{v.over}</b>
        {!v.secret && !s.recording && !s.busy ? (
          <button
            onClick={() => listen()}
            aria-label={s.speaking ? "Stop audio" : "Listen"}
          >
            {s.speaking ? <Square /> : <Volume2 />}
          </button>
        ) : (
          <span />
        )}
      </div>
      {v.progress && <progress value={v.progress} max="1" />}
      <h1>{v.title}</h1>
      <p>{v.desc}</p>
      {v.quote && <blockquote>{v.quote}</blockquote>}
      {s.recording && <Wave />}
      {s.page === "progress" && (
        <Suspense fallback={<p>Loading chart…</p>}>
          <Trends v={v} />
        </Suspense>
      )}
      {v.rows && (
        <dl>
          {v.rows.map(([key, value], i) => (
            <div key={i}>
              <dt>{key}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {s.page === "review" && (
        <div className="printList">
          {v.report.records.map((x, i) => (
            <p key={i}>
              {new Date(x.at).toLocaleDateString()} ·{" "}
              {rooms[x.room]?.name || x.kind} · {x.action || ""}{" "}
              {x.stats && x.stats.windows > 0
                ? " · Flagged " + x.stats.flagged + "/" + x.stats.windows
                : ""}
            </p>
          ))}
        </div>
      )}
      <Fields fields={v.fields} submit={v.options[0]} />
      {s.error && (
        <p role="alert">
          <TriangleAlert />
          {s.error}
        </p>
      )}
      <div className={"choices" + (v.scale ? " scale" : "")}>
        {v.options.map((a, i) => (
          <Card key={i} a={a} />
        ))}
      </div>
    </article>
  );
}
function Shell() {
  useSyncExternalStore(subscribe, snapshot);
  const [open, setOpen] = React.useState(false);
  const page = s.page,
    p = s.space.prefs;
  useEffect(() => {
    scene().catch((e) => console.warn(e.message));
    setOpen(false);
  }, [page, s.simple, s.paused, s.active, s.level]);
  useEffect(() => {
    document.documentElement.className = [
      p.large ? "large" : "",
      p.motion ? "still" : "",
      p.contrast ? "contrast" : "",
    ].join(" ");
  }, [p.large, p.motion, p.contrast]);
  if (!s.ready) return <div className="loading">Opening ConSpee…</div>;
  const v = view(),
    dashboard = page === "home",
    welcome = page === "welcome";
  const name = s.space.name.split(" ")[0];
  return (
    <div
      className={
        "shell" + (welcome ? " welcomeShell" : "") + (open ? " open" : "")
      }
    >
      {!welcome && (
        <>
          <aside>
            <Brand />
            <nav>
              {v.nav.map((a, i) => (
                <button
                  key={a.label}
                  className={
                    [
                      "home",
                      "speech",
                      "check",
                      "rooms",
                      "tips",
                      "progress",
                      "buddy",
                      "settings",
                    ][i] === page
                      ? "selected"
                      : ""
                  }
                  onClick={() => {
                    setOpen(false);
                    tap(a);
                  }}
                >
                  <Icon name={a.icon} />
                  {a.label}
                </button>
              ))}
            </nav>
            <button className="vrAd" onClick={xr}>
              <img src="/headset.webp" alt="" />
              <span>
                <Headset />
                {s.xr ? "Enter WebXR" : "WebXR guide"}
              </span>
            </button>
          </aside>
          {open && (
            <button
              className="shade"
              aria-label="Close menu"
              onClick={() => setOpen(false)}
            />
          )}
        </>
      )}
      <main>
        <header className="glass">
          {!welcome && (
            <button
              className="menu"
              aria-label="Open menu"
              onClick={() => setOpen(true)}
            >
              <Menu />
            </button>
          )}
          <div className="greeting">
            <strong>
              {dashboard
                ? s.user
                  ? "Welcome back, " + name + "!"
                  : "Welcome to ConSpee"
                : welcome
                  ? "ConSpee"
                  : "Speaking practice"}
            </strong>
            <small>
              {dashboard
                ? "Personalized speech assessment and practice"
                : s.online
                  ? s.status
                  : "Offline · saved on this device"}
            </small>
          </div>
          <div className="mobile">
            <Brand />
          </div>
          {!s.online && <WifiOff aria-label="Offline" />}
          {s.xr && (
            <button onClick={xr} className="enter">
              <Headset />
              Enter VR
            </button>
          )}
          <button
            className="profile"
            aria-label={s.user ? "Open profile" : "Sign in"}
            onClick={s.user ? profileForm : () => go("login")}
          >
            <UserRound />
            <span>{s.user ? name : "Sign in"}</span>
            <ChevronDown />
          </button>
        </header>
        {s.message && (
          <div className="toast" role="status">
            {s.message}
          </div>
        )}
        {dashboard ? <Dashboard v={v} /> : <Panel v={v} />}
      </main>
      {!welcome && (
        <nav className="dock">
          {[0, 3, 6, 5, 7].map((index, i) => (
            <button
              key={index}
              onClick={() => tap(v.nav[index])}
              className={
                ["home", "rooms", "buddy", "progress", "settings"][i] === page
                  ? "selected"
                  : ""
              }
            >
              <Icon name={v.nav[index].icon} />
              {["Home", "Practice", "AI Buddy", "Progress", "Settings"][i]}
            </button>
          ))}
        </nav>
      )}
    </div>
  );
}
createRoot(document.getElementById("root")).render(<Shell />);
boot();
