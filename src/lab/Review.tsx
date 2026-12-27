import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Search,
  ArrowLeft,
  ArrowRight,
  Pin,
  Trash2,
  Undo2,
  Folder,
  Network,
  Check,
  FileText,
} from "lucide-react";
import { rpc, date, sender, number, type RecordData as Obj } from "./api";

function Windowed({
  rows,
  render,
  height,
}: {
  rows: Obj[];
  render: (row: Obj) => ReactNode;
  height: number;
}) {
  const [y, set] = useState(0);
  const first = Math.max(0, Math.floor(y / height) - 3);
  return (
    <div
      className="window"
      onScroll={(e) => set(e.currentTarget.scrollTop)}
      style={{ height: "min(60dvh," + Math.min(800, rows.length * height) + "px)" }}
    >
      <div style={{ height: rows.length * height, paddingTop: first * height }}>
        {rows.slice(first, first + Math.ceil(800 / height) + 7).map((row) => (
          <div key={row.ref || row.id} style={{ height }}>
            {render(row)}
          </div>
        ))}
      </div>
    </div>
  );
}
export function Inspector({
  readOnlyFile,
  onEdit,
  onRemove,
  id,
  reference,
  write,
  open,
  onSave,
  proposal,
  readChat,
  compact,
  question,
}: {
  id: string;
  reference: string;
  readOnlyFile?: boolean;
  onEdit?: (draft: Obj) => void;
  onRemove?: (ref: string) => void;
  write: boolean;
  open: (r: string) => void;
  onSave?: (latest: Obj) => void;
  proposal?: Obj;
  readChat?: (ref: string) => void;
  compact?: boolean;
  question?: string;
}) {
  const [info, load] = useState<Obj>(),
    [form, set] = useState<Obj>({}),
    [error, fail] = useState(""),
    [busy, lock] = useState(false),
    [saved, confirm] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  function display(result: Obj) {
    load(result);
    set(result.history[0] || { label: "", note: "", pinned: false, verdict: "unreviewed" });
  }
  useEffect(() => {
    let current = true;
    load(undefined);
    fail("");
    confirm(false);
    const original = /^[MD]/.test(reference);
    rpc(
      original ? "review" : "desk",
      id,
      original ? "item" : reference.startsWith("R") ? "entry" : "detail",
      { ref: reference },
    )
      .then((r) => {
        if (current) {
          if (!original) load(r);
          else display(r);
          if (proposal?.ref === reference)
            set((f) => ({
              ...f,
              label: proposal.label || f.label,
              note: [f.note, proposal.note].filter(Boolean).join("\n").slice(0, 6000),
            }));
          if (!compact && innerWidth < 910) panel.current?.scrollIntoView({ block: "start" });
        }
      })
      .catch((e) => {
        if (current) fail(e.message);
      });
    return () => {
      current = false;
    };
  }, [reference, id]);
  async function save() {
    lock(true);
    fail("");
    try {
      const result = await rpc("review", id, "annotate", {
        ref: reference,
        previous: form.id,
        verdict: form.verdict,
        label: form.label,
        note: form.note,
        pinned: form.pinned,
      });
      display(result);
      confirm(true);
      onSave?.(result.history[0]);
    } catch (e) {
      fail((e as Error).message);
    } finally {
      lock(false);
    }
  }
  const item = info?.item;
  if (!/^[MD]/.test(reference)) {
    const r = item || info,
      latest = info?.history?.[0]?.ref === reference;
    return (
      <div ref={panel} className="box card stack inspector">
        <div className="row between">
          <span className="eyebrow">Record / {reference}</span>
          <button onClick={() => open("")} aria-label="Close record">
            <ArrowLeft />
          </button>
        </div>
        {error ? (
          <p className="fault">{error}</p>
        ) : r ? (
          <>
            <h2>{r.title || r.source}</h2>
            <small>
              {r.kind} · {r.state || r.status} · {date(r.ts || r.created_at || r.time_utc)}
              {r.removed ? " · Removed" : ""}
            </small>
            {r.subject && (
              <strong>
                {r.subject}
                {r.object ? " → " + r.object : ""}
              </strong>
            )}
            <div dir="auto" className="original">
              {r.body || r.text || "No notes yet"}
              {r.truncated ? "…" : ""}
            </div>
            {r.actor && (
              <small>
                Recorded {date(r.created_at)} · {r.actor}
              </small>
            )}
            <div className="row wrap">
              {r.refs?.map((ref: string) => (
                <button key={ref} onClick={() => open(ref)}>
                  {ref}
                </button>
              ))}
            </div>
            {write && latest && !r.removed && (
              <div className="row wrap">
                {onEdit && <button onClick={() => onEdit(r)}>Edit entry</button>}
                {onRemove && <button onClick={() => onRemove(r.ref)}>Remove entry</button>}
              </div>
            )}
            {info?.history && (
              <details>
                <summary>Revision history · {info.history.length}</summary>
                {info.history.map((v: Obj) => (
                  <article key={v.ref}>
                    <button disabled={reference === v.ref} onClick={() => open(v.ref)}>
                      {v.ref} · {v.removed ? "Removed" : v.state}
                    </button>
                    <small>
                      {date(v.created_at)} · {v.title}
                    </small>
                  </article>
                ))}
              </details>
            )}
          </>
        ) : (
          <p>Opening record…</p>
        )}
      </div>
    );
  }
  return (
    <div ref={panel} className="box card stack inspector">
      <div className="row between">
        <span className="eyebrow">Source / {reference}</span>
        <button className="icon" aria-label="Close record" onClick={() => open("")}>
          <ArrowLeft />
        </button>
      </div>
      {error && <p className="fault">{error}</p>}
      {!item && !error && <p>Opening record...</p>}
      {item && (
        <>
          {item.mid && readChat && (
            <button onClick={() => readChat(item.ref)}>
              Read in chat <ArrowRight />
            </button>
          )}
          <h2>{item.name}</h2>
          {write && onEdit && (
            <button onClick={() => onEdit({ kind: "observation", refs: [reference] })}>
              Add to register
            </button>
          )}
          <div>
            <strong>{item.mid ? sender(item) : info.file}</strong>
            <p>{date(item.ts)}</p>
            <code>
              {item.mid ? "Message " + item.mid + " · " : ""}Source index {item.idx}
            </code>
          </div>
          <div dir="auto" className="original">
            {item.body || item.filename || item.media || "Empty message"}
          </div>
          {item.media && (
            <small>
              {item.media} · {item.filename || "Filename unavailable"}
            </small>
          )}
          {!item.certain && (
            <small>Source timestamps are inconsistent. Original indices are preserved.</small>
          )}
          <details>
            <summary>Provenance</summary>
            <code>
              {info.file}
              <br />
              {item.account}
              <br />
              SHA-256 {info.sha256}
              {info.origin?.part && (
                <>
                  <br />
                  {info.origin.part} · Part index {info.origin.part_index}
                </>
              )}
              {info.origin?.original_name != null && (
                <>
                  <br />
                  Original sender {info.origin.original_name}
                </>
              )}
              {info.origin?.original_text != null && (
                <>
                  <br />
                  Original text {info.origin.original_text}
                </>
              )}
            </code>
          </details>
          {!compact && (
            <div className="context">
              <span className="eyebrow">Surrounding records</span>
              {info.context.map((m: Obj) => (
                <button
                  key={m.ref}
                  disabled={m.ref === reference}
                  className={m.ref === reference ? "chosen" : ""}
                  onClick={() => open(m.ref)}
                >
                  <code>
                    {m.mid ? date(m.ts) : "Block " + m.idx} · {m.ref}
                  </code>
                  <span>
                    {m.mid ? sender(m) + " · " : ""}
                    {m.body || "Attachment"}
                  </span>
                </button>
              ))}
            </div>
          )}
          {!readOnlyFile && (
            <>
              <h2>Investigator review</h2>
              {question && (
                <div className="clarifier">
                  <strong>{question}</strong>
                  {write && (
                    <button
                      onClick={() => {
                        set({
                          ...form,
                          verdict: "needs context",
                          note: [form.note, question].filter(Boolean).join("\n").slice(0, 6000),
                        });
                        confirm(false);
                      }}
                      disabled={
                        busy || form.note?.includes(question) || form.note?.length + question.length >= 6000
                      }
                    >
                      Add question to review
                    </button>
                  )}
                </div>
              )}
              {proposal && !saved && (
                <p className="success">Model draft. Verify the label and note before saving.</p>
              )}
              <fieldset disabled={!write || busy} className="stack" onChange={() => confirm(false)}>
                <label>
                  Verification
                  <select
                    aria-label="Verification"
                    value={form.verdict}
                    onChange={(e) => set({ ...form, verdict: e.target.value })}
                  >
                    {["unreviewed", "verified", "disputed", "needs context"].map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Label
                  <input
                    maxLength={80}
                    value={form.label}
                    placeholder="Payment, meeting, alibi..."
                    onChange={(e) => set({ ...form, label: e.target.value })}
                  />
                </label>
                <label>
                  Correction or note
                  <textarea
                    rows={3}
                    maxLength={6000}
                    value={form.note}
                    onChange={(e) => set({ ...form, note: e.target.value })}
                  />
                </label>
                {write && (
                  <div className="row between wrap">
                    <button
                      aria-pressed={form.pinned}
                      onClick={() => {
                        set({ ...form, pinned: !form.pinned });
                        confirm(false);
                      }}
                    >
                      <Pin />
                      {form.pinned ? "Pinned" : "Pin"}
                    </button>
                    <button className="primary" onClick={() => void save()}>
                      {saved ? (
                        <>
                          <Check />
                          Saved
                        </>
                      ) : (
                        "Save review"
                      )}
                    </button>
                  </div>
                )}
              </fieldset>
            </>
          )}
          {info.history.length > 0 && (
            <details>
              <summary>Review history</summary>
              {info.history.map((v: Obj) => (
                <article key={v.id}>
                  <strong>{v.email}</strong>
                  <small>
                    {date(v.created_at)} · {v.verdict} · {v.label}
                  </small>
                  <p>{v.note}</p>
                </article>
              ))}
            </details>
          )}
        </>
      )}
    </div>
  );
}
function Links({ rows, open }: { rows: Obj[]; open: (ref: string) => void }) {
  const [index, set] = useState(0);
  const row = rows[index] || rows[0];
  if (!row) return <p>No sender appears in multiple chats within one account.</p>;
  return (
    <div className="stack">
      <label>
        Shared sender
        <select value={index} onChange={(e) => set(+e.target.value)}>
          {rows.map((r, i) => (
            <option key={i} value={i}>
              {sender(r)} · {r.account} · {r.chats} chats
            </option>
          ))}
        </select>
      </label>
      <small>
        Matching sender identifiers within one account. Shared names alone do not establish identity.
      </small>
      <div className="edges">
        <strong>{sender(row)}</strong>
        <div>
          {row.edges.map((x: Obj) => (
            <button key={x.ref} onClick={() => open(x.ref)}>
              <span>{x.name}</span>
              <code>{number(x.qty)}</code>
            </button>
          ))}
        </div>
      </div>
      <small>
        Up to 30 shared senders and 12 conversations per sender. Select an edge to open its source.
      </small>
    </div>
  );
}
export function Review({
  id,
  write,
  readChat,
}: {
  id: string;
  write: boolean;
  readChat: (ref: string) => void;
}) {
  const [mode, choose] = useState("find"),
    [folder, focus] = useState<Obj>(),
    [reference, open] = useState("");
  const [filter, change] = useState({
    q: "",
    offset: 0,
    sort: "recent",
    label: "",
    pins: false,
    status: "active",
    partial: false,
  });
  const [info, show] = useState<Obj>(),
    [error, fail] = useState(""),
    [version, reload] = useState(0),
    [undo, remember] = useState<Obj>();
  const [category, label] = useState(""),
    [busy, lock] = useState(false);
  const page = mode === "find" ? 40 : 60;
  function patch(data: Obj) {
    change((f) => ({ ...f, offset: 0, ...data }));
  }
  function reset(m: string) {
    choose(m);
    open("");
    focus(undefined);
    patch({ q: "", label: "", sort: "recent", status: "active", pins: false, partial: false });
    show(undefined);
  }
  useEffect(() => {
    let current = true;
    fail("");
    show(undefined);
    const timer = setTimeout(
      () =>
        rpc("review", id, mode, { ...filter, folder: folder?.id })
          .then((r) => {
            if (current) show(r);
          })
          .catch((e) => {
            if (current) fail(e.message);
          }),
      filter.q || filter.label ? 300 : 0,
    );
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [id, mode, filter, folder, version]);
  async function organize(f: Obj, status: string, value: string) {
    lock(true);
    fail("");
    try {
      await rpc("review", id, "organize", { folder: f.id, status, category: value });
      if (status !== f.status) {
        remember({ ...f, next: status });
        reset("folders");
        patch({ status: f.status });
      } else focus({ ...f, category: value });
      reload((v) => v + 1);
    } catch (e) {
      fail((e as Error).message);
    } finally {
      lock(false);
    }
  }
  return (
    <div className="lab workbench">
      <div className="box card stack">
        <div className="row wrap switch">
          {[
            ["find", "Search", Search],
            ["folders", "Sources", Folder],
            ["links", "Connections", Network],
          ].map(([m, t, I]: any) => (
            <button key={m} aria-pressed={mode === m && !folder} onClick={() => reset(m)}>
              <I />
              {t}
            </button>
          ))}
        </div>
        {folder && (
          <>
            <button className="back-folder" onClick={() => reset("folders")}>
              <ArrowLeft />
              {folder.name}
            </button>
            {write && (
              <div className="row wrap">
                <input
                  className="grow"
                  aria-label="Source category"
                  placeholder="Category"
                  maxLength={80}
                  value={category}
                  onChange={(e) => label(e.target.value)}
                />
                <button disabled={busy} onClick={() => void organize(folder, "active", category)}>
                  Apply
                </button>
                <button disabled={busy} onClick={() => void organize(folder, "trash", folder.category)}>
                  <Trash2 />
                  Trash
                </button>
              </div>
            )}
          </>
        )}
        {undo && (
          <div className="row between">
            <small>
              {undo.next === "trash" ? "Moved to trash" : "Restored"} · {undo.name}
            </small>
            <button
              disabled={busy}
              onClick={() => {
                void organize({ ...undo, status: undo.next }, undo.status, undo.category);
                remember(undefined);
              }}
            >
              <Undo2 />
              Undo
            </button>
          </div>
        )}
        {mode !== "links" && (
          <>
            <input
              type="search"
              maxLength={240}
              aria-label="Search evidence"
              placeholder={
                mode === "folders"
                  ? "Find a name, category or account"
                  : "Search original messages and documents"
              }
              value={filter.q}
              onChange={(e) => patch({ q: e.target.value })}
            />
            <div className="row wrap">
              <select aria-label="Sort" value={filter.sort} onChange={(e) => patch({ sort: e.target.value })}>
                <option value="recent">Most recent</option>
                {mode === "find" ? (
                  <option value="oldest">Oldest first</option>
                ) : (
                  <>
                    <option value="size">Most records</option>
                    <option value="name">Name</option>
                  </>
                )}
              </select>
              {mode === "folders" ? (
                <select
                  aria-label="Source status"
                  value={filter.status}
                  onChange={(e) => patch({ status: e.target.value })}
                >
                  <option value="active">Active</option>
                  <option value="trash">Trash</option>
                </select>
              ) : (
                <>
                  <button aria-pressed={filter.partial} onClick={() => patch({ partial: !filter.partial })}>
                    Partial match
                  </button>
                  <button aria-pressed={filter.pins} onClick={() => patch({ pins: !filter.pins })}>
                    <Pin />
                    Pins
                  </button>
                  <input
                    aria-label="Label filter"
                    style={{ width: 120 }}
                    placeholder="Exact label"
                    maxLength={80}
                    value={filter.label}
                    onChange={(e) => patch({ label: e.target.value })}
                  />
                </>
              )}
            </div>
          </>
        )}
        {error && <p className="fault">{error}</p>}
        {!info && !error && <p>Loading evidence...</p>}
        {info && mode === "links" ? (
          <Links rows={info as Obj[]} open={open} />
        ) : (
          info && (
            <>
              <div className="row between">
                <small>
                  {number(info.count)}{" "}
                  {mode === "folders"
                    ? info.count === 1
                      ? "source"
                      : "sources"
                    : info.count === 1
                      ? "match"
                      : "matches"}
                  {info.count > page
                    ? " · " + (filter.offset + 1) + " to " + (filter.offset + info.rows.length)
                    : ""}
                </small>
                {info.count > page && (
                  <div className="row">
                    <button
                      aria-label="Previous page"
                      className="icon"
                      disabled={!filter.offset}
                      onClick={() => patch({ offset: filter.offset - page })}
                    >
                      <ArrowLeft />
                    </button>
                    <button
                      aria-label="Next page"
                      className="icon"
                      disabled={filter.offset + page >= info.count}
                      onClick={() => patch({ offset: filter.offset + page })}
                    >
                      <ArrowRight />
                    </button>
                  </div>
                )}
              </div>
              {!info.rows.length ? (
                <p>{filter.q || filter.label ? "No matching records." : "No records in this view."}</p>
              ) : (
                <Windowed
                  rows={info.rows}
                  height={mode === "folders" ? 94 : 135}
                  render={(r) =>
                    mode === "folders" ? (
                      <div className="row">
                        <button
                          className="hit grow"
                          disabled={r.status === "trash"}
                          onClick={() => {
                            reset("find");
                            focus(r);
                            label(r.category || "");
                            patch({ sort: "oldest" });
                          }}
                        >
                          <strong>{r.name}</strong>
                          <small>
                            {r.category || r.kind} · {r.account}
                          </small>
                          <code>
                            {number(r.qty)} records · {date(r.last_ts)}
                          </code>
                        </button>
                        {write && (
                          <button
                            disabled={busy}
                            aria-label={r.status === "trash" ? "Restore " + r.name : "Trash " + r.name}
                            className="icon"
                            onClick={() =>
                              void organize(r, r.status === "trash" ? "active" : "trash", r.category)
                            }
                          >
                            {r.status === "trash" ? <Undo2 /> : <Trash2 />}
                          </button>
                        )}
                      </div>
                    ) : (
                      <button
                        className={"hit " + (r.ref === reference ? "chosen" : "")}
                        onClick={() => open(r.ref)}
                      >
                        <code>
                          {r.ref} · {date(r.ts)} · {r.name}
                        </code>
                        <strong>
                          {r.pinned && <Pin />}
                          {r.mid ? sender(r) : "Document"}{" "}
                          {r.label || r.category ? " / " + (r.label || r.category) : ""}
                        </strong>
                        <span>{r.body || r.filename || r.media || "Empty message"}</span>
                        <small>
                          {r.mid ? "Message " + r.mid + " · " : ""}Index {r.idx} · {r.verdict || "unreviewed"}
                        </small>
                      </button>
                    )
                  }
                />
              )}
            </>
          )
        )}
      </div>
      {reference ? (
        <Inspector
          key={reference}
          readChat={readChat}
          id={id}
          reference={reference}
          open={open}
          write={write}
          onSave={() => reload((v) => v + 1)}
        />
      ) : (
        <div className="box card hint">
          <FileText />
          <h2>Source inspector</h2>
          <p>Select a record to see its original text, surrounding entries and verification history.</p>
        </div>
      )}
    </div>
  );
}
