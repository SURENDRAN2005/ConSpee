import React from "react";
export default function Trends({ v }) {
  const p = v.plot,
    unit = v.metric === "Flagged clips" ? 100 : 10;
  const max = Math.max(1, p.length - 1);
  return (
    <section className="chart">
      <h2>{v.metric}</h2>
      {!p.length ? (
        <p>No saved ratings yet.</p>
      ) : (
        <>
          <svg
            viewBox="0 0 480 135"
            role="img"
            aria-label={
              v.metric +
              " from oldest to latest: " +
              p.map((o) => o.value).join(", ")
            }
          >
            {[15, 65, 115].map((y) => (
              <path key={y} d={"M10 " + y + " h460"} stroke="#b8c5ea" />
            ))}
            <polyline
              points={p
                .map(
                  (x, i) =>
                    12 + (i * 456) / max + "," + (115 - (x.value / unit) * 100),
                )
                .join(" ")}
              fill="none"
              stroke="currentColor"
              strokeWidth="3"
            />
            {p.map((x, i) => (
              <circle
                key={i}
                cx={12 + (i * 456) / max}
                cy={115 - (x.value / unit) * 100}
                r="5"
                fill="#6455cc"
              >
                <title>
                  {new Date(x.at).toLocaleDateString()} · {x.value}
                </title>
              </circle>
            ))}
          </svg>
          <p>
            {new Date(p[0].at).toLocaleDateString()} –{" "}
            {new Date(p.at(-1).at).toLocaleDateString()} · Latest{" "}
            {p.at(-1).value}
            {unit === 10 ? "/10" : "%"}
          </p>
        </>
      )}
    </section>
  );
}
