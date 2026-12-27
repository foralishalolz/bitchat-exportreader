import { useMemo, useState } from "react";
import { ArrowRight, FileCheck2, Plus, Route, ScanSearch } from "lucide-react";
import { type RecordData as Obj, date, number } from "./api";
import { extractEntitiesFromText, shortestCasePath } from "./intelligence";
import { activityOutlook } from "./forecast";

export type Tools = {
  write: boolean;
  open: (ref: string) => void;
  edit: (draft: Obj) => void;
  filter: (p: Obj) => void;
};
export function FileCheck({ source: s }: { source: Obj }) {
  const [result, show] = useState("");
  return (
    <article>
      <div className="row between wrap">
        <strong>{s.name}</strong>
        <small>
          {s.kind.replaceAll("_", " ")} · {s.status}
        </small>
      </div>
      <small>
        {date(s.created_at)} · {number(s.byte_size)} bytes · {number(s.done || 0)} processed ·{" "}
        {number(s.added || 0)} added
      </small>
      <code>SHA-256 · {s.sha256}</code>
      <details>
        <summary>
          <FileCheck2 /> Verify original file
        </summary>
        <label>
          Compare locally without uploading
          <input
            type="file"
            onChange={async (e) => {
              const el = e.currentTarget,
                file = el.files?.[0];
              if (!file) return;
              el.value = "";
              if (file.size !== s.byte_size || file.size > 50000000)
                return show("Size differs from the import.");
              show("Checking…");
              try {
                const hash = Array.from(
                  new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer())),
                  (b) => b.toString(16).padStart(2, "0"),
                ).join("");
                show(
                  hash === s.sha256 ? "Match · File bytes verified" : "Mismatch · Check the selected export",
                );
              } catch {
                show("Could not read the selected file.");
              }
            }}
          />
        </label>
        <p role="status">{result}</p>
      </details>
    </article>
  );
}
export function Signals({ rows, write, edit, open, filter }: Tools & { rows: Obj[] }) {
  const [kind, by] = useState(""),
    [q, query] = useState(""),
    [limit, more] = useState(40);
  const all = useMemo(() => {
    const groups = new Map<
      string,
      { key: string; value: string; kind: string; refs: string[]; folders: Set<string> }
    >();
    for (const r of rows)
      for (const e of extractEntitiesFromText(r.text || "")) {
        const group = groups.get(e.key) || { ...e, refs: [] as string[], folders: new Set<string>() };
        group.refs.push(r.ref);
        group.folders.add(r.folder);
        groups.set(e.key, group);
      }
    return [...groups.values()].sort(
      (a, b) =>
        b.folders.size - a.folders.size || b.refs.length - a.refs.length || a.value.localeCompare(b.value),
    );
  }, [rows]);
  const hits = all.filter(
    (x) => (!kind || kind === x.kind) && x.value.toLowerCase().includes(q.toLowerCase()),
  );
  return (
    <div className="stack">
      <div className="row wrap">
        <ScanSearch />
        <strong>{number(all.length)} candidate identifiers</strong>
        <small>Scanned up to 4,096 characters of each record on this page. Verify each match.</small>
      </div>
      <div className="row wrap">
        <input
          className="grow"
          placeholder="Filter candidates"
          aria-label="Filter candidates"
          value={q}
          onChange={(e) => query(e.target.value)}
        />
        <select aria-label="Identifier type" value={kind} onChange={(e) => by(e.target.value)}>
          <option value="">All types</option>
          {Array.from(new Set(all.map((e) => e.kind)))
            .sort()
            .map((k) => (
              <option key={k}>{k}</option>
            ))}
        </select>
      </div>
      <div>
        {hits.slice(0, limit).map((x) => (
          <article key={x.key}>
            <span className="eyebrow">
              {x.kind.replace("_", " / ")} · {x.refs.length} records · {x.folders.size} groups
            </span>
            <strong dir="auto">{x.value}</strong>
            <div className="row wrap">
              {x.refs.slice(0, 5).map((r) => (
                <button key={r} onClick={() => open(r)}>
                  {r}
                </button>
              ))}
              <button onClick={() => filter({ q: x.value.slice(0, 240), partial: true })}>
                Find in case
              </button>
              {write && (
                <button
                  onClick={() =>
                    edit({
                      kind: "entity",
                      state: "review",
                      subject: x.value.slice(0, 140),
                      title: x.value.slice(0, 180),
                      body: "Candidate " + x.kind + " · " + x.value,
                      refs: x.refs.slice(0, 16),
                    })
                  }
                >
                  <Plus />
                  Review & save
                </button>
              )}
            </div>
          </article>
        ))}
        {hits.length > limit && <button onClick={() => more(limit + 40)}>More candidates</button>}
      </div>
    </div>
  );
}

export function Network({ rows, write, open, edit }: Tools & { rows: Obj[] }) {
  const [start, from] = useState(""),
    [end, to] = useState(""),
    [verified, check] = useState(false),
    [limit, more] = useState(30);
  const links = rows.filter((r) => r.kind === "link" && (!verified || r.state === "supported"));
  const nodes = Array.from(
    new Set([
      ...links.flatMap((l) => [l.subject, l.object]),
      ...rows.filter((r) => r.kind === "entity" && r.subject).map((r) => r.subject),
    ]),
  ).sort();
  const path = shortestCasePath(
    links.map((l) => ({
      id: l.ref,
      source: l.subject,
      target: l.object,
      label: l.title,
      origin: "register",
    })),
    start,
    end,
  );
  const shown =
    start && end
      ? path?.edges.map((id) => links.find((l) => l.ref === id)!) || []
      : links.filter((l) => (!start && !end) || [l.subject, l.object].includes(start || end));
  return (
    <div className="stack">
      <div className="row between wrap">
        <h2>Connection paths</h2>
        {write && (
          <button onClick={() => edit({ kind: "link", subject: start, object: end })}>
            <Plus />
            Add link
          </button>
        )}
      </div>
      <p>
        {nodes.length} named endpoints · {links.length} links. Matches use exact names. Path search follows
        links in either direction. Arrows below show the recorded direction.
      </p>
      <div className="desk-pair">
        {["From", "To"].map((label, i) => (
          <label key={label}>
            {label}
            <select
              aria-label={label}
              value={i ? end : start}
              onChange={(e) => (i ? to : from)(e.target.value)}
            >
              <option value="">Any endpoint</option>
              {nodes.map((n) => (
                <option key={n} disabled={n === (i ? start : end)}>
                  {n}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <label className="row">
        <input
          type="checkbox"
          checked={verified}
          onChange={(e) => {
            check(e.target.checked);
            from("");
            to("");
          }}
        />
        Supported links only
      </label>
      {path && (
        <div className="route-row">
          <Route />
          {path.nodes.map((n, i) => (
            <span key={n}>
              {i > 0 && <button onClick={() => open(path.edges[i - 1])}>{path.edges[i - 1]}</button>}
              <b>{n}</b>
            </span>
          ))}
        </div>
      )}
      {!shown.length && (
        <p>
          {start && end
            ? "No path across these links."
            : "Save links with their supporting references to trace a path."}
        </p>
      )}
      <div>
        {shown.slice(0, limit).map((l) => (
          <article key={l.ref}>
            <div className="edge-line">
              <button
                onClick={() => {
                  from(l.subject);
                  to("");
                }}
              >
                {l.subject}
              </button>
              <span>
                <ArrowRight />
                {l.title}
              </span>
              <button
                onClick={() => {
                  from(l.object);
                  to("");
                }}
              >
                {l.object}
              </button>
            </div>
            <div className="row wrap">
              <button onClick={() => open(l.ref)}>
                {l.ref} · {l.state}
              </button>
              {l.refs.map((r: string) => (
                <button key={r} onClick={() => open(r)}>
                  {r}
                </button>
              ))}
            </div>
          </article>
        ))}
        {shown.length > limit && <button onClick={() => more(limit + 30)}>Show more links</button>}
      </div>
    </div>
  );
}

export function Outlook({ summary, filter, write, edit }: Tools & { summary: Obj }) {
  const { history, reason, outlook, mae, baseline, method, total } = activityOutlook({
    days: summary.days,
    first: summary.first,
    last: summary.last,
    partial: summary.partial,
  });
  const peak = Math.max(1, ...history.map((h) => h.qty));
  const [selected, set] = useState("");
  const current = history.find((h) => h.d === selected) || history.at(-1);
  const report =
    outlook && mae != null && baseline != null
      ? "Seven-day message volume estimate · " +
        number(total!) +
        " messages. " +
        method +
        ". Held-out mean absolute error " +
        mae.toFixed(1) +
        " messages/day versus " +
        baseline.toFixed(1) +
        " for the trailing average. Based on " +
        history.length +
        " interior days through " +
        history.at(-1)?.d +
        " IST. Missing days counted as zero. Incomplete coverage can distort this estimate.\n" +
        outlook.map((x) => x.d + " · " + number(x.qty)).join("\n")
      : "";
  return (
    <div className="stack">
      <h2>Message activity</h2>
      {current && (
        <>
          <small>
            {history[0].d} to {history.at(-1)?.d} IST · Active chats · Up to 84 complete days between export
            boundaries
          </small>
          <div className="day-bars">
            {history.map((d) => (
              <button
                key={d.d}
                title={d.d + " · " + d.qty}
                aria-label={d.d + " · " + d.qty}
                aria-pressed={current.d === d.d}
                style={{ height: Math.max(3, (100 * d.qty) / peak) + "%" }}
                onClick={() => set(d.d)}
              />
            ))}
          </div>
          <div className="row between wrap">
            <strong>
              {current.d} · {number(current.qty)} messages
            </strong>
            <button
              onClick={() => filter({ kind: "messages", from: current.d, to: current.d, sort: "oldest" })}
            >
              View day <ArrowRight />
            </button>
          </div>
          <p>Days with no recorded messages count as zero. Missing exports can look like inactivity.</p>
        </>
      )}
      {reason ? (
        <p>{reason}</p>
      ) : (
        outlook && (
          <>
            <h2>Seven days after {summary.last}</h2>
            <p>
              {method} · {number(total!)} messages projected from the export cutoff. These dates may already
              have passed.
            </p>
            <div className="forecast-row">
              {outlook.map((d) => (
                <div key={d.d}>
                  <small>{d.d.slice(5)}</small>
                  <b>{number(d.qty)}</b>
                </div>
              ))}
            </div>
            <small>
              Method chosen on two earlier weeks. Average absolute error on the last 14 held-out days was{" "}
              {mae!.toFixed(1)} messages per day. A trailing average scored {baseline!.toFixed(1)}.
            </small>
            {write && (
              <button
                onClick={() =>
                  edit({
                    kind: "forecast",
                    title: "Activity outlook · " + outlook[0].d + " to " + outlook[6].d,
                    state: "review",
                    body: report,
                  })
                }
              >
                Save forecast for review
              </button>
            )}
          </>
        )
      )}
    </div>
  );
}
