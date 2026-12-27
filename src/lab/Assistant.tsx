import { useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  KeyRound,
  Pause,
  Play,
  X,
  RotateCcw,
  ShieldCheck,
  MessageSquareReply,
  Sparkles,
  Paperclip,
  ChevronDown,
} from "lucide-react";
import { need } from "../cloud/client";
import { rpc, date, number, type RecordData as Obj } from "./api";
import { Models, providerName } from "./Models";
import { Inspector } from "./Review";
import { missions, templates, type Mission } from "./prompts";
const tasks: Record<string, string> = {
  question: "Ask a question",
  ...Object.fromEntries(templates.map((k) => [k, missions[k][0]])),
};
export function Assistant({
  id,
  write,
  active,
  readChat,
  handoff,
}: {
  id: string;
  write: boolean;
  active: boolean;
  readChat: (ref: string) => void;
  handoff?: { refs: string[]; prompt: string; workspace?: Obj };
}) {
  const [feed, show] = useState<Obj>(),
    [question, type] = useState(""),
    [scope, select] = useState("workspace"),
    [query, search] = useState("");
  const [task, choose] = useState("question"),
    [error, fail] = useState(""),
    [settings, configure] = useState(false);
  const [parent, reply] = useState<Obj>(),
    [record, inspect] = useState(""),
    [proposal, suggest] = useState<Obj>();
  const [busy, lock] = useState(false),
    [audit, details] = useState<Obj>(),
    [paused, halt] = useState(false),
    [offset, page] = useState(0);
  const latest = useRef(0),
    bottom = useRef<HTMLDivElement>(null),
    field = useRef<HTMLTextAreaElement>(null);
  const [board, boardData] = useState<Obj[] | null>(null);
  const [notice, say] = useState("");
  const [selected, pick] = useState<string[]>([]);
  const [filter, apply] = useState<Obj>({});
  const [packet, preview] = useState<Obj>();
  const [reading, load] = useState(false);
  const request = useRef(0);
  async function readPacket(next: Obj) {
    const call = ++request.current;
    preview(undefined);
    apply(next);
    load(true);
    fail("");
    try {
      const data = await rpc("desk", id, "packet", next);
      if (call === request.current) preview(data);
    } catch (e) {
      if (call === request.current) fail((e as Error).message);
    } finally {
      if (call === request.current) load(false);
    }
  }
  function useRecords(refs: string[], text: string, job?: Obj) {
    pick(refs);
    select("selected");
    if (refs.length) void readPacket({ refs });
    reply(job);
    type(text);
    choose(templates.find((t) => missions[t][1] === text) || "question");
    search("");
    page(0);
    boardData(null);
    open("");
    configure(false);
    fail("");
    say("");
    requestAnimationFrame(() => field.current?.focus());
  }
  useEffect(() => {
    if (handoff) {
      useRecords(handoff.refs, handoff.prompt);
      if (handoff.workspace) {
        select("workspace");
        void readPacket({ ...handoff.workspace, offset: 0 });
      }
    }
  }, [handoff]);
  const jobs: Obj[] = feed?.jobs || [];
  async function refresh(at = offset) {
    const epoch = ++latest.current;
    try {
      const r = await rpc("assist", id, "feed", { offset: at });
      if (epoch === latest.current) show(r);
    } catch (e) {
      if (epoch === latest.current) {
        fail((e as Error).message);
        show(undefined);
      }
    }
  }
  async function edge(op: string, p: Obj) {
    const { error } = await need().functions.invoke("case-assistant", { body: { op, cid: id, ...p } });
    if (error)
      throw Error("Model connection unavailable. Check the deployed function, sign-in and settings.");
  }
  useEffect(() => {
    if (active) void refresh();
    return () => {
      latest.current++;
    };
  }, [id, active, offset]);
  useEffect(() => {
    if (!feed || !write || paused || !feed.pending) return;
    let alive = true;
    const t = setTimeout(
      async () => {
        try {
          if (feed.next) await edge("run", { id: feed.next });
          if (alive) await refresh();
        } catch (e) {
          if (alive) {
            halt(true);
            fail((e as Error).message);
          }
        }
      },
      feed.next ? 1700 : 3500,
    );
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [feed, write, paused, offset]);
  const last = jobs.at(-1);
  useEffect(() => {
    if (active && !offset && bottom.current) bottom.current.scrollTop = bottom.current.scrollHeight;
  }, [last?.id, last?.status, active, offset]);
  async function act(fn: () => Promise<void>) {
    if (busy) return;
    lock(true);
    fail("");
    say("");
    try {
      await fn();
    } catch (e) {
      fail((e as Error).message);
    } finally {
      lock(false);
    }
  }
  async function control(op: string, job: Obj) {
    await act(async () => {
      await rpc("assist", id, op, { id: job.id });
      await refresh();
    });
  }
  function send() {
    const text = question.trim() || (task !== "question" ? tasks[task] : "");
    if (!text || busy) return;
    if (["workspace", "selected"].includes(scope) && !packet?.rows.length) {
      fail("Preview matching evidence before sending.");
      return;
    }
    void act(async () => {
      if (!feed?.last4) {
        configure(true);
        throw Error("Connect an API key for your account first.");
      }
      if (["search", "ref"].includes(scope) && !query.trim())
        throw Error("Enter a search term or source reference.");
      const answer = await rpc("assist", id, "enqueue", {
        task: task === "scenarios" ? "hypotheses" : task,
        workspace: scope === "workspace" ? filter : undefined,
        preview: ["workspace", "selected"].includes(scope) ? packet?.rows : undefined,
        coverage:
          scope === "workspace"
            ? Object.fromEntries(Object.entries(packet!).filter(([k]) => k !== "rows"))
            : undefined,
        provider: feed.provider,
        model: feed.model,
        endpoint: feed.endpoint,
        question: text,
        pins: scope === "pins",
        ref: scope === "ref" ? query.trim() : undefined,
        q: scope === "search" ? query.trim() : "",
        parent: parent?.id,
        refs: scope === "selected" ? selected : undefined,
      });
      type("");
      reply(undefined);
      page(0);
      halt(false);
      await refresh(0);
      if (answer.repeat) {
        say(
          answer.status === "done"
            ? "Reused an existing answer. No new provider request."
            : "This question is already queued.",
        );
        document.getElementById("job-" + answer.id)?.scrollIntoView({ block: "nearest" });
      }
    });
  }
  function open(ref: string, draft?: Obj) {
    inspect(ref);
    suggest(draft);
    details(undefined);
  }
  return (
    <div className={"lab " + (record || audit ? "workbench" : "")}>
      <section className="box conversation">
        <div className="row between chatbar">
          <div className="row">
            <span className="tile">
              <Sparkles />
            </span>
            <div>
              <h2>Case assistant</h2>
              <small>
                {feed?.last4
                  ? providerName(feed.provider) + " · " + feed.model + " · ••••" + feed.last4
                  : "No model connected"}{" "}
                · {feed?.pending || 0} pending
              </small>
            </div>
          </div>
          <div className="row wrap">
            <button
              onClick={() =>
                void act(async () => {
                  boardData(board ? null : await rpc("assist", id, "board"));
                  configure(false);
                })
              }
            >
              {board ? "Chat" : "Board"}
            </button>
            {write && (
              <button onClick={() => configure(!settings)}>
                <KeyRound />
                Model
              </button>
            )}
          </div>
        </div>
        {settings && write && (
          <Models
            feed={feed}
            busy={busy}
            id={id}
            perform={async (op, p) => {
              await act(async () => {
                await edge(op, p);
                configure(false);
                await refresh();
                say(
                  op === "key"
                    ? "Model saved in Vault. Send a question to check its response."
                    : "Provider disconnected.",
                );
              });
            }}
          />
        )}
        {board ? (
          <div className="messages stack">
            <h2>Hypotheses and briefs</h2>
            <p>Saved to this case for all members. Open the references before changing a hypothesis.</p>
            {!board.length && <p>Use a saved answer to add the first hypothesis or brief.</p>}
            {board.map((b) => (
              <article key={b.id + b.kind}>
                <div className="row between">
                  <span className="eyebrow">{b.kind} · AI draft</span>
                  {b.kind === "hypothesis" && (
                    <select
                      disabled={busy || !write}
                      aria-label="Hypothesis status"
                      value={b.status}
                      onChange={(e) => {
                        const status = e.target.value;
                        void act(async () => {
                          await rpc("assist", id, "decide", { id: b.id, status, previous: b.status });
                          boardData(await rpc("assist", id, "board"));
                        });
                      }}
                    >
                      {["open", "supported", "refuted", "inconclusive"].map((x) => (
                        <option key={x}>{x}</option>
                      ))}
                    </select>
                  )}
                </div>
                <strong>{b.title}</strong>
                <p>{b.body}</p>
                <div className="row wrap">
                  {b.refs.map((r: string) => (
                    <button key={r} onClick={() => open(r)}>
                      {r}
                    </button>
                  ))}
                </div>
                <small>{date(b.created_at)}</small>
              </article>
            ))}
          </div>
        ) : (
          <div ref={bottom} className="messages">
            {jobs.length === 30 && <button onClick={() => page(offset + 30)}>Earlier questions</button>}
            {offset > 0 && <button onClick={() => page(Math.max(0, offset - 30))}>Newer questions</button>}
            {!jobs.length && feed && !offset && (
              <div className="intro">
                <Sparkles />
                <h2>What needs to be verified?</h2>
                <p>
                  Compare records, check a timeline or ask for a correction. Open any citation to inspect its
                  source.
                </p>
                {write && (
                  <div className="row wrap">
                    {["patterns", "missing_data", "brief"].map((k) => (
                      <button
                        key={k}
                        onClick={() => {
                          choose(k);
                          type(missions[k as Mission][1]);
                          field.current?.focus();
                        }}
                      >
                        {tasks[k]}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
            {jobs.map((j) => (
              <div className="turn" key={j.id} id={"job-" + j.id}>
                <div className="outgoing">{j.question}</div>
                <small className="sent">{date(j.created_at)}</small>
                <div className="incoming">
                  <div className="row wrap">
                    <Sparkles />
                    <small>
                      {tasks[j.kind]} · {j.status}
                    </small>
                  </div>
                  {j.result ? (
                    <>
                      <p>{j.result.answer}</p>
                      <div className="row wrap">
                        {j.result.citations.map((r: string) => (
                          <button key={r} onClick={() => open(r)}>
                            <Paperclip />
                            {r}
                          </button>
                        ))}
                      </div>
                      {j.result.followup && (
                        <div className="stack">
                          <p className="clarify">{j.result.followup}</p>
                          {write && (
                            <button
                              onClick={() => useRecords(j.refs?.length ? j.refs : j.result.citations, "", j)}
                            >
                              Answer clarification
                            </button>
                          )}
                        </div>
                      )}
                      {write && j.result.proposal && (
                        <button onClick={() => open(j.result.proposal.ref, j.result.proposal)}>
                          <ShieldCheck />
                          Review proposed correction
                        </button>
                      )}
                      <small>
                        {providerName(j.provider)} · {j.model} ·{" "}
                        {j.tokens_in == null || j.tokens_out == null
                          ? "Usage unavailable"
                          : number(j.tokens_in + j.tokens_out) + " tokens"}{" "}
                        · {j.cost_usd_est == null ? "Unpriced" : "~$" + Number(j.cost_usd_est).toFixed(5)}
                      </small>
                      <div className="row wrap">
                        {write && (
                          <button
                            onClick={() => {
                              useRecords(j.refs?.length ? j.refs : j.result.citations, "", j);
                            }}
                          >
                            <MessageSquareReply />
                            Follow up
                          </button>
                        )}
                        {write && (
                          <details>
                            <summary>Save to shared board</summary>
                            <div className="row wrap">
                              {["hypothesis", "brief"].map((kind) => (
                                <button
                                  disabled={busy}
                                  key={kind}
                                  onClick={() =>
                                    void act(async () => {
                                      await rpc("assist", id, "publish", { id: j.run_id, as: kind });
                                      boardData(await rpc("assist", id, "board"));
                                    })
                                  }
                                >
                                  Save as {kind}
                                </button>
                              ))}
                            </div>
                          </details>
                        )}
                        <button
                          onClick={() =>
                            void act(async () => {
                              open("");
                              details(await rpc("assist", id, "audit", { id: j.run_id }));
                            })
                          }
                        >
                          Request audit
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      <small>{j.error || j.refs?.length + " source records"}</small>
                      <div className="row wrap">
                        {write && ["queued", "paused"].includes(j.status) && (
                          <>
                            <button
                              disabled={busy}
                              onClick={() => void control(j.status === "paused" ? "resume" : "pause", j)}
                            >
                              {j.status === "paused" ? (
                                <>
                                  <Play />
                                  Resume
                                </>
                              ) : (
                                <>
                                  <Pause />
                                  Pause
                                </>
                              )}
                            </button>
                            <button disabled={busy} onClick={() => void control("cancel", j)}>
                              <X />
                              Cancel
                            </button>
                          </>
                        )}
                        {write && ["failed", "cancelled"].includes(j.status) && (
                          <button
                            onClick={() => {
                              useRecords(j.refs, j.question);
                              choose(j.kind);
                              field.current?.focus();
                            }}
                          >
                            <RotateCcw />
                            Edit and retry
                          </button>
                        )}
                      </div>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
        {error && (
          <p className="fault">
            {error}{" "}
            <button
              onClick={() => {
                fail("");
                halt(false);
                void refresh();
              }}
            >
              Refresh
            </button>
          </p>
        )}
        {notice && <p className="success">{notice}</p>}
        {write && !board && (
          <div className="compose stack">
            {feed?.provider && (
              <small>
                Send to {providerName(feed.provider)} · {feed.model}
              </small>
            )}
            {parent && (
              <div className="row between">
                <small>Follow up · {parent.result?.followup || parent.question.slice(0, 100)}</small>
                <button className="icon" aria-label="Clear follow-up" onClick={() => reply(undefined)}>
                  <X />
                </button>
              </div>
            )}
            <div className="row wrap">
              <select
                aria-label="Analysis task"
                value={task}
                onChange={(e) => {
                  const k = e.target.value;
                  choose(k);
                  if (!question || templates.some((t) => missions[t][1] === question))
                    type(k === "question" ? "" : missions[k as Mission][1]);
                }}
              >
                {Object.entries(tasks).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
              <select
                aria-label="Evidence scope"
                value={scope}
                onChange={(e) => {
                  const value = e.target.value;
                  select(value);
                  if (value === "workspace" || value === "selected") {
                    request.current++;
                    apply({});
                    preview(undefined);
                    load(false);
                    if (value === "selected") void readPacket({ refs: selected });
                  }
                  search("");
                }}
              >
                {!!selected.length && <option value="selected">{selected.length} selected records</option>}
                <option value="workspace">Workspace search</option>
                <option value="recent">Latest 16 records</option>
                <option value="pins">Latest 16 pins</option>
                <option value="search">Top 16 by date</option>
                <option value="ref">Record + context</option>
              </select>
              <button
                className="icon"
                aria-label="Jump to latest"
                onClick={() => {
                  page(0);
                  if (bottom.current) bottom.current.scrollTop = bottom.current.scrollHeight;
                }}
              >
                <ChevronDown />
              </button>
            </div>
            {task !== "question" && question !== missions[task as Mission]?.[1] && (
              <button
                onClick={() =>
                  type((question.trim() + "\n" + missions[task as Mission][1]).trim().slice(0, 4000))
                }
              >
                Append investigation prompt
              </button>
            )}
            {scope === "workspace" && (
              <>
                <div className="row wrap">
                  <input
                    className="grow"
                    aria-label="Workspace keywords"
                    placeholder="All records or search terms"
                    maxLength={240}
                    value={filter.q || ""}
                    disabled={reading}
                    onChange={(e) => {
                      preview(undefined);
                      apply({ ...filter, q: e.target.value, offset: 0 });
                    }}
                  />
                  <button disabled={reading} onClick={() => void readPacket(filter)}>
                    {reading ? "Reading…" : packet ? "Refresh preview" : "Preview sources"}
                  </button>
                  {Object.entries(filter).some(([k, v]) => v && !(k === "sort" && v === "latest")) && (
                    <button disabled={reading} onClick={() => void readPacket({ offset: 0 })}>
                      All records
                    </button>
                  )}
                </div>
                {Object.entries(filter).filter(([k, v]) => v && k !== "q" && k !== "offset").length > 0 && (
                  <small>
                    {Object.entries(filter)
                      .filter(([k, v]) => v && k !== "q" && k !== "offset")
                      .map(([k, v]) => k + " · " + v)
                      .join(" / ")}
                  </small>
                )}
                {packet && (
                  <>
                    <div className="row wrap between">
                      <small>
                        {packet.rows.length
                          ? number((filter.offset || 0) + 1) +
                            " to " +
                            number((filter.offset || 0) + packet.rows.length) +
                            " of " +
                            number(packet.count) +
                            " matches · " +
                            number(packet.sources) +
                            " files"
                          : "No matches. Widen your search."}
                      </small>
                      {packet.count > 32 && (
                        <div className="row">
                          <button
                            disabled={!filter.offset}
                            onClick={() =>
                              void readPacket({ ...filter, offset: Math.max(0, filter.offset - 32) })
                            }
                          >
                            Previous 32
                          </button>
                          <button
                            disabled={(filter.offset || 0) + 32 >= packet.count}
                            onClick={() => void readPacket({ ...filter, offset: (filter.offset || 0) + 32 })}
                          >
                            Next 32
                          </button>
                        </div>
                      )}
                    </div>
                    {!!packet.rows.length && (
                      <details>
                        <summary>Review excerpts and totals sent to the model</summary>
                        <div className="packet-list">
                          <small>
                            Coverage counts cover all matches. Only this page supplies record text. Totals
                            include the 12 largest matching files and up to 36 recorded months. Source files,
                            varied chats and pinned records get priority.
                          </small>
                          <pre>{JSON.stringify({ ...packet, rows: undefined }, null, 2)}</pre>
                          {packet.rows.map((r: Obj) => (
                            <div key={r.ref}>
                              <button onClick={() => open(r.ref)}>
                                <strong>
                                  {r.ref} · {r.source}
                                </strong>
                                <small>
                                  {date(r.time_utc)} · {r.kind} · {r.status}
                                </small>
                                <span>
                                  {r.text}
                                  {r.truncated ? "…" : ""}
                                </span>
                              </button>
                              <details>
                                <summary>Exact record fields</summary>
                                <pre>{JSON.stringify(r, null, 2)}</pre>
                              </details>
                            </div>
                          ))}
                        </div>
                      </details>
                    )}
                  </>
                )}
              </>
            )}
            {["ref", "search"].includes(scope) && (
              <input
                placeholder={
                  scope === "ref" ? "Evidence reference, e.g. M12 or D1" : "Enter evidence search terms"
                }
                maxLength={240}
                value={query}
                onChange={(e) => search(e.target.value)}
              />
            )}
            {scope === "selected" && (
              <>
                <div className="row wrap">
                  <small>{reading ? "Checking records…" : "Review selection"}</small>
                  <button disabled={reading} onClick={() => void readPacket({ refs: selected })}>
                    Refresh selection
                  </button>
                  {selected.map((ref) => (
                    <button className="small" key={ref} onClick={() => open(ref)}>
                      {ref}
                    </button>
                  ))}
                </div>
                {packet && (
                  <details>
                    <summary>Exact excerpts for this selection</summary>
                    <div className="packet-list">
                      <pre>{JSON.stringify(packet.rows, null, 2)}</pre>
                    </div>
                  </details>
                )}
              </>
            )}
            <div className="compose-line">
              <textarea
                ref={field}
                maxLength={4000}
                rows={2}
                value={question}
                onChange={(e) => type(e.target.value)}
                onKeyDown={(e) => {
                  if (
                    e.key === "Enter" &&
                    !e.shiftKey &&
                    !e.nativeEvent.isComposing &&
                    matchMedia("(pointer:fine)").matches
                  ) {
                    e.preventDefault();
                    send();
                  }
                }}
                placeholder="Ask about this evidence..."
              />
              <button
                className="primary icon"
                aria-label="Send question"
                disabled={
                  busy ||
                  (!question.trim() && task === "question") ||
                  (["workspace", "selected"].includes(scope) && !packet?.rows.length)
                }
                onClick={send}
              >
                <ArrowUp />
              </button>
            </div>
            <small>
              Sending queues these excerpts, up to 1,600 characters each, with their reviews, scope and any
              chosen follow-up. Keep this case open for queued work.
            </small>
          </div>
        )}
      </section>
      {record && (
        <Inspector
          key={record + JSON.stringify(proposal)}
          id={id}
          write={write}
          reference={record}
          open={open}
          proposal={proposal}
          readChat={readChat}
        />
      )}
      {audit && (
        <section className="box card inspector stack">
          <div className="row between">
            <h2>Request audit</h2>
            <button aria-label="Close audit" onClick={() => details(undefined)}>
              <X />
            </button>
          </div>
          <small>
            {audit.provider} · {audit.model} · {audit.prompt_version}
          </small>
          <code>{JSON.stringify(audit, null, 2)}</code>
        </section>
      )}
    </div>
  );
}
