import { useState, useRef, useEffect } from "react";
import {
  Search,
  ChevronLeft,
  ChevronRight,
  Plus,
  X,
  Layers3,
  RefreshCw,
  Sparkles,
  Pin,
  Save,
} from "lucide-react";
import { date, number, rpc, type RecordData as Obj } from "./api";
import { initialQuestions } from "./intelligence";
import { Inspector } from "./Review";
import { FileCheck, Signals, Network, Outlook } from "./WorkspaceTools";
import { missions, templates, type Mission } from "./prompts";
import "./workspace.css";

const kinds = [
  "question",
  "observation",
  "event",
  "claim",
  "contradiction",
  "gap",
  "note",
  "story",
  "link",
  "watch",
  "entity",
  "forecast",
  "brief",
];
const states = ["open", "review", "supported", "disputed", "answered", "closed"];
const sorts: Record<string, string> = {
  latest: "Newest first",
  oldest: "Oldest first",
  name: "Source A to Z",
  sender: "Sender",
  kind: "Record type",
  status: "Review status",
  category: "Category",
  label: "Label",
};
const views = {
  list: "Records",
  scan: "Identifiers",
  graph: "Connections",
  summary: "Activity outlook",
  inventory: "Source files",
  removed: "Removed entries",
};
type View = keyof typeof views;
function local(ts: string) {
  return ts ? new Date(Date.parse(ts) + 19800000).toISOString().slice(0, 16) : "";
}
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
const empty = {
  q: "",
  kind: "",
  state: "",
  sort: "latest",
  from: "",
  to: "",
  category: "",
  label: "",
  partial: false,
};
export type Ask = (refs: string[], prompt: string, workspace?: Obj) => void;
export function Workspace({
  id,
  active,
  write,
  ask,
  readChat,
  imports,
}: {
  id: string;
  active: boolean;
  write: boolean;
  ask: Ask;
  readChat: (ref: string) => void;
  imports: () => void;
}) {
  const [view, tab] = useState<View>("list"),
    [filters, apply] = useState<Obj>(empty),
    [draft, change] = useState<Obj>(empty);
  const [offset, page] = useState(0),
    [response, show] = useState<Obj>(),
    [stats, metrics] = useState<Obj>(),
    [nonce, refresh] = useState(0);
  const [selected, pick] = useState<string[]>([]),
    [focus, inspect] = useState(""),
    [form, set] = useState<Obj>(),
    [busy, lock] = useState(false);
  const [error, fail] = useState(""),
    [fault, issue] = useState(""),
    [undo, remember] = useState(""),
    [success, notice] = useState("");
  const [mission, choose] = useState<Mission>("brief");
  const dialog = useRef<HTMLDialogElement>(null);
  const recordView = view === "list" || view === "scan";
  const token = JSON.stringify([id, view, offset, filters, nonce, active]);
  const data = response?.token === token ? response?.data : undefined;
  const size = view === "scan" ? 500 : view === "list" ? 40 : 50;
  const reload = () => refresh((v) => v + 1);
  useEffect(() => {
    if (!active) return;
    let live = true;
    metrics(undefined);
    rpc("desk", id, "summary")
      .then((s) => {
        if (live) metrics(s);
      })
      .catch((e) => {
        if (live) fail(e.message);
      });
    return () => {
      live = false;
    };
  }, [id, active, nonce]);
  useEffect(() => {
    if (!active) return;
    let live = true;
    fail("");
    show(undefined);
    if (view !== "summary")
      rpc("desk", id, view, { ...(recordView ? filters : {}), offset })
        .then((result) => {
          if (!live) return;
          if (!result.rows.length && offset > 0) page(0);
          else show({ token, data: result });
        })
        .catch((e) => {
          if (live) fail(e.message);
        });
    return () => {
      live = false;
    };
  }, [id, view, offset, filters, nonce, active]);
  const modal = !!focus || !!form;
  useEffect(() => {
    if (active && modal && !dialog.current?.open) dialog.current?.showModal();
    else if (!modal || !active) dialog.current?.close();
  }, [modal, active]);
  function open(ref: string) {
    inspect(ref);
    set(undefined);
    issue("");
  }
  function edit(values: Obj = {}) {
    inspect("");
    issue("");
    set({
      title: "",
      body: "",
      kind: "note",
      state: "open",
      subject: "",
      object: "",
      refs: selected.length <= 16 ? selected : [],
      ...values,
      originalTs: values.ts,
      ts: local(values.ts),
    });
  }
  const tools = { open, edit, write, filter };
  function switchView(next: View) {
    tab(next);
    page(0);
  }
  function filter(next: Obj, scope: View = "list") {
    const f = { ...empty, ...next };
    apply(f);
    change(f);
    switchView(scope);
  }
  function toggle(ref: string) {
    pick((values) =>
      values.includes(ref)
        ? values.filter((x) => x !== ref)
        : values.length >= 32
          ? values
          : [...values, ref],
    );
  }
  async function writeEntry(op: string, value: Obj) {
    if (busy) return;
    lock(true);
    issue("");
    fail("");
    try {
      const result = await rpc("desk", id, op, value);
      if (op === "remove") remember(result.ref);
      else if (op === "restore") remember("");
      notice(op === "remove" ? "Entry removed." : (op === "restore" ? "Restored " : "Saved ") + result.ref);
      open("");
      pick([]);
      reload();
      if (op === "save") filter({ kind: "register" });
    } catch (e) {
      (modal ? issue : fail)((e as Error).message);
    } finally {
      lock(false);
    }
  }
  const rows: Obj[] = data?.rows || [],
    count = data?.count || 0;
  const pages = data && view !== "graph" && (
    <div className="row between wrap">
      <small>
        {count
          ? number(offset + 1) + " to " + number(offset + rows.length) + " of " + number(count)
          : "0 results"}
      </small>
      {count > size && (
        <div className="row">
          <button aria-label="Previous page" disabled={!offset} onClick={() => page(offset - size)}>
            <ChevronLeft />
          </button>
          <button
            aria-label="Next page"
            disabled={offset + size >= count}
            onClick={() => page(offset + size)}
          >
            <ChevronRight />
          </button>
        </div>
      )}
    </div>
  );
  const selectedCount = selected.length;
  const related = [
    ...new Set<string>(rows.filter((r) => selected.includes(r.ref)).flatMap((r) => r.refs || [])),
  ].filter((r) => !selected.includes(r));
  const pending = JSON.stringify(filters) !== JSON.stringify(draft);
  const quick = (p: Obj) => filter(p, view === "scan" ? "scan" : "list");
  return (
    <div className="lab desk stack">
      <div className="row between wrap">
        <div className="row">
          <span className="tile">
            <Layers3 />
          </span>
          <div>
            <h2>Investigation workspace</h2>
            <small>Case-wide · India Standard Time</small>
          </div>
        </div>
        <div className="row wrap">
          <button aria-label="Refresh workspace" onClick={reload}>
            <RefreshCw />
          </button>
          {write && (
            <button className="primary" onClick={() => edit({ refs: [] })}>
              <Plus />
              New entry
            </button>
          )}
        </div>
      </div>
      <div className="desk-counts box">
        {(
          [
            ["Messages", "messages", () => filter({ kind: "messages" })],
            ["Source files", "sources", () => switchView("inventory")],
            ["Open questions", "questions", () => filter({ kind: "question", state: "pending" })],
            ["Gaps & conflicts", "gaps", () => filter({ kind: "unresolved" })],
          ] as const
        ).map(([label, k, fn]) => (
          <button key={k} onClick={fn}>
            <small>{label}</small>
            <b>{stats ? number(stats[k]) : "…"}</b>
          </button>
        ))}
      </div>
      {stats && (stats.partial > 0 || stats.uncertain > 0) && (
        <div className="row between wrap">
          <small>
            {stats.partial} unfinished imports · {stats.uncertain} chats with uncertain source order
          </small>
          <button onClick={imports}>Review imports</button>
        </div>
      )}
      <div className="desk-views row">
        {(Object.keys(views) as View[]).map((k) => (
          <button key={k} aria-pressed={view === k} onClick={() => switchView(k)}>
            {views[k]}
          </button>
        ))}
      </div>
      {error && (
        <p className="fault" role="alert">
          {error} <button onClick={reload}>Retry</button>
        </p>
      )}
      {(success || undo) && (
        <div className="row wrap" role="status">
          {success}
          {undo && (
            <button disabled={busy} onClick={() => void writeEntry("restore", { ref: undo })}>
              Undo removal
            </button>
          )}
          <button
            aria-label="Dismiss"
            onClick={() => {
              notice("");
              remember("");
            }}
          >
            <X />
          </button>
        </div>
      )}
      <div className={"desk-panels" + (recordView ? " is-search" : "")}>
        {recordView && (
          <div className="desk-rail stack">
            <form
              className="desk-query box stack"
              onSubmit={(e) => {
                e.preventDefault();
                quick(draft);
              }}
            >
              <div className="row wrap">
                <input
                  className="grow"
                  aria-label="Search all case records"
                  placeholder="Search text, senders, labels or notes"
                  maxLength={240}
                  value={draft.q}
                  onChange={(e) => change({ ...draft, q: e.target.value })}
                />
                <button className="primary">
                  <Search />
                  {pending ? "Apply filters" : "Search"}
                </button>
                <button type="button" onClick={() => quick({})}>
                  Reset
                </button>
              </div>
              <div className="desk-trio">
                <select
                  aria-label="Record type"
                  value={draft.kind}
                  onChange={(e) => quick({ ...draft, kind: e.target.value })}
                >
                  <option value="">All records</option>
                  {[
                    "messages",
                    "telegram",
                    "whatsapp",
                    "instagram",
                    "document",
                    "pinned",
                    "reviewed",
                    "register",
                    "unresolved",
                    "board",
                    "hypothesis",
                    ...kinds,
                  ].map((k) => (
                    <option value={k} key={k}>
                      {cap(k)}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Review status"
                  value={draft.state}
                  onChange={(e) => quick({ ...draft, state: e.target.value })}
                >
                  <option value="">Any status</option>
                  {[
                    "unreviewed",
                    "verified",
                    "needs context",
                    "pending",
                    ...states,
                    "refuted",
                    "inconclusive",
                    "saved",
                  ].map((k) => (
                    <option value={k} key={k}>
                      {cap(k)}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Sort by"
                  value={draft.sort}
                  onChange={(e) => quick({ ...draft, sort: e.target.value })}
                >
                  {Object.entries(sorts).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
              <details>
                <summary>
                  Dates, categories and labels
                  {draft.from || draft.to || draft.label || draft.category || draft.partial
                    ? " · Filtered"
                    : ""}
                </summary>
                <div className="desk-pair">
                  {["from", "to", "category", "label"].map((k) => (
                    <label key={k}>
                      {cap(k)}
                      <input
                        type={["from", "to"].includes(k) ? "date" : "text"}
                        maxLength={80}
                        value={draft[k]}
                        onChange={(e) => change({ ...draft, [k]: e.target.value })}
                      />
                    </label>
                  ))}
                </div>
                <label className="row">
                  <input
                    type="checkbox"
                    checked={draft.partial}
                    onChange={(e) => change({ ...draft, partial: e.target.checked })}
                  />
                  Include partial text matches
                </label>
              </details>
              <div className="row wrap">
                {["pinned", "question", "register", "watch", "event", "board"].map((k) => (
                  <button
                    type="button"
                    key={k}
                    aria-pressed={filters.kind === k}
                    onClick={() => quick({ kind: filters.kind === k ? "" : k })}
                  >
                    {k === "watch" ? "Saved views" : cap(k)}
                  </button>
                ))}
                {write && (
                  <button
                    type="button"
                    onClick={() =>
                      edit({
                        kind: "watch",
                        title: draft.q.slice(0, 180),
                        body: "",
                        saved_filter: draft,
                        refs: [],
                      })
                    }
                  >
                    <Save />
                    Save view
                  </button>
                )}
              </div>
            </form>
            {write && (
              <details className="box desk-questions">
                <summary>Suggested investigation questions</summary>
                {initialQuestions.map(([key, q]) => (
                  <button
                    className="suggest-question"
                    key={key}
                    onClick={() => edit({ title: q, kind: "question" })}
                  >
                    <Plus />
                    {q}
                  </button>
                ))}
              </details>
            )}
            {write && view === "list" && (
              <div className="desk-ask box stack">
                <div className="row between wrap">
                  <strong>
                    <Sparkles /> Analyse evidence
                  </strong>
                  <small>
                    {selectedCount
                      ? selectedCount + " of 32 selected across pages"
                      : data
                        ? number(count) + " matching records · Preview up to 32 per request"
                        : "Searching…"}
                  </small>
                </div>
                <div className="row wrap">
                  <select
                    aria-label="Investigation prompt"
                    className="grow"
                    value={mission}
                    onChange={(e) => choose(e.target.value as Mission)}
                  >
                    {templates.map((t) => (
                      <option key={t} value={t}>
                        {missions[t][0]}
                      </option>
                    ))}
                  </select>
                  <button
                    className="primary"
                    disabled={!selectedCount && (!count || pending)}
                    onClick={() => ask(selected, missions[mission][1], selectedCount ? undefined : filters)}
                  >
                    {selectedCount ? "Ask about selection" : "Preview in assistant"}
                    <ChevronRight />
                  </button>
                </div>
                {selectedCount > 0 && (
                  <div className="row wrap">
                    {selected.map((r) => (
                      <button key={r} onClick={() => toggle(r)}>
                        {r}
                        <X />
                      </button>
                    ))}
                    {related.length > 0 && (
                      <button
                        onClick={() => pick([...selected, ...related].slice(0, 32))}
                        disabled={selectedCount >= 32}
                      >
                        Include linked records on this page · {Math.min(32 - selectedCount, related.length)}
                      </button>
                    )}
                    <button onClick={() => pick([])}>Clear selection</button>
                    {selectedCount <= 16 ? (
                      <button onClick={() => edit({ kind: "observation" })}>Add to register</button>
                    ) : (
                      <small>Use up to 16 references for an entry.</small>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
        <section className="box desk-results stack">
          {view === "summary" ? (
            stats && <Outlook {...tools} summary={stats} />
          ) : !data && !error ? (
            <p role="status">Loading {views[view].toLowerCase()}…</p>
          ) : (
            data && (
              <>
                {pages}
                {recordView && count > 0 && (
                  <div className="row wrap">
                    <small>{number(data.sources)} imported files</small>
                    {Object.entries(data.breakdown).map(([k, n]) => (
                      <button className="small" key={k} onClick={() => quick({ ...filters, kind: k })}>
                        {k} · {number(n as number)}
                      </button>
                    ))}
                  </div>
                )}
                {!count && view !== "graph" && (
                  <div className="no-hits">
                    <h2>No {views[view].toLowerCase()} here</h2>
                    {recordView && <button onClick={() => quick({})}>Clear filters</button>}
                    <button onClick={imports}>View imports</button>
                  </div>
                )}
                {view === "list" && (
                  <div>
                    {rows.map((r) => (
                      <div className="desk-line" key={r.ref}>
                        {write && (
                          <input
                            type="checkbox"
                            aria-label={"Select " + r.ref}
                            checked={selected.includes(r.ref)}
                            disabled={!selected.includes(r.ref) && selectedCount >= 32}
                            onChange={() => toggle(r.ref)}
                          />
                        )}
                        <div className="grow">
                          <button className="desk-hit" onClick={() => open(r.ref)}>
                            <span className="row wrap">
                              <b className="kind-badge">{r.kind}</b>
                              <b>{r.source}</b>
                              {r.pinned && <Pin />}
                              <small>{r.ref}</small>
                            </span>
                            <span className="desk-snippet" dir="auto">
                              {r.sender && <strong>{r.investigator_alias || r.sender} · </strong>}
                              {r.text ||
                                r.file ||
                                (r.object ? r.subject + " → " + r.object : r.subject) ||
                                (r.kind === "question" ? "Awaiting an answer" : "Open record")}
                              {r.truncated ? "…" : ""}
                            </span>
                            <small>
                              {date(r.time_utc)} · {r.status}
                              {r.label ? " · " + r.label : ""}
                              {r.category ? " · " + r.category : ""}
                              {r.refs?.length ? " · " + r.refs.length + " linked" : ""}
                            </small>
                          </button>
                          {r.kind === "watch" && (
                            <button
                              onClick={() =>
                                filter(r.saved_filter || { q: (r.text || r.source).slice(0, 240) })
                              }
                            >
                              {r.saved_filter ? "Open saved view" : "Run search"}
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                {view === "scan" && count > 0 && <Signals key={offset} {...tools} rows={rows} />}
                {view === "inventory" && (
                  <div>
                    {rows.map((s) => (
                      <FileCheck key={s.id} source={s} />
                    ))}
                  </div>
                )}
                {view === "removed" &&
                  rows.map((s) => (
                    <div className="row wrap between" key={s.ref}>
                      <button onClick={() => open(s.ref)}>{s.title}</button>
                      <small>{date(s.created_at)}</small>
                      {write && (
                        <button disabled={busy} onClick={() => void writeEntry("restore", { ref: s.ref })}>
                          Restore
                        </button>
                      )}
                    </div>
                  ))}
                {view === "graph" && (
                  <>
                    <small>
                      Showing {rows.length} of {count} saved links and entities · Latest 1,000
                    </small>
                    <Network {...tools} rows={rows} />
                  </>
                )}
                {count > size && pages}
              </>
            )
          )}
        </section>
      </div>
      <dialog
        ref={dialog}
        className="desk-modal"
        onCancel={(e) => {
          e.preventDefault();
          if (!busy) open("");
        }}
      >
        {focus && (
          <Inspector
            key={focus}
            id={id}
            write={write}
            reference={focus}
            open={open}
            readChat={(r) => {
              open("");
              readChat(r);
            }}
            onSave={reload}
            onEdit={edit}
            onRemove={(ref) => void writeEntry("remove", { ref })}
          />
        )}
        {form && (
          <form
            className="card stack"
            onSubmit={(e) => {
              e.preventDefault();
              if (!form.title.trim()) return issue("Add a title first.");
              const { ref, kind, state, title, body, subject, object, ts, refs } = form;
              const when = ts ? new Date(ts + "+05:30") : undefined;
              if (when && isNaN(+when)) return issue("Check the IST date and time.");
              void writeEntry("save", {
                ref,
                kind,
                state,
                title,
                body,
                subject,
                object,
                ts: ts === local(form.originalTs) ? form.originalTs : when?.toISOString(),
                refs,
                saved_filter: kind === "watch" ? form.saved_filter : undefined,
              });
            }}
          >
            <div className="row between">
              <h2>{form.ref ? "Revise " + form.ref : "New register entry"}</h2>
              <button type="button" aria-label="Close editor" disabled={busy} onClick={() => open("")}>
                <X />
              </button>
            </div>
            <div className="desk-pair">
              {["kind", "state"].map((k) => (
                <label key={k}>
                  {k === "kind" ? "Entry type" : "Status"}
                  <select value={form[k]} onChange={(e) => set({ ...form, [k]: e.target.value })}>
                    {(k === "kind" ? kinds : states).map((v) => (
                      <option key={v} value={v}>
                        {cap(v)}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
            <label>
              {form.kind === "question" ? "Question" : form.kind === "link" ? "Relationship" : "Title"}
              <input
                required
                maxLength={180}
                value={form.title}
                onChange={(e) => set({ ...form, title: e.target.value })}
              />
            </label>
            {form.kind === "watch" && form.saved_filter && (
              <div>
                <small>Shared saved view · Includes filters and sort order</small>
                <code>
                  {Object.entries(form.saved_filter)
                    .filter(([, v]) => v)
                    .map(([k, v]) => k + " · " + v)
                    .join(" / ")}
                </code>
              </div>
            )}
            <label>
              {form.kind === "question"
                ? "Answer or context"
                : form.kind === "watch" && !form.saved_filter
                  ? "Search term"
                  : "Notes"}
              <textarea
                rows={5}
                maxLength={form.kind === "watch" && !form.saved_filter ? 240 : 12000}
                value={form.body}
                onChange={(e) => set({ ...form, body: e.target.value })}
              />
            </label>
            <div className="desk-pair">
              {["subject", "object"].map((k) => (
                <label key={k}>
                  {k === "subject" ? "Subject" : "Linked to"}
                  <input
                    maxLength={140}
                    required={form.kind === "link"}
                    value={form[k]}
                    onChange={(e) => set({ ...form, [k]: e.target.value })}
                  />
                </label>
              ))}
            </div>
            <label>
              Event time · IST, optional
              <input
                type="datetime-local"
                value={form.ts}
                onChange={(e) => set({ ...form, ts: e.target.value })}
              />
            </label>
            <label>
              References · up to 16, separated by spaces
              <input
                key={form.ref || "new"}
                defaultValue={form.refs.join(" ")}
                onChange={(e) =>
                  set({ ...form, refs: [...new Set(e.target.value.split(/[,\s]+/).filter(Boolean))] })
                }
              />
            </label>
            <button className="primary" disabled={busy || form.refs.length > 16}>
              <Save />
              {form.ref ? "Save revision" : "Save entry"}
            </button>
          </form>
        )}
        {fault && (
          <p className="fault" role="alert">
            {fault}
          </p>
        )}
      </dialog>
    </div>
  );
}
