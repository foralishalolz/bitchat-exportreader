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
import { Inspector } from "./Review";
const tasks: Record<string, string> = {
  question: "Ask a question",
  brief: "Draft a case brief",
  patterns: "Find recurring patterns",
  missing_data: "Identify gaps",
  entity_extraction: "Extract entities and links",
  hypotheses: "Test a hypothesis",
  chat_summaries: "Summarize the selection",
  psychology: "Review observed behavior",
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
  handoff?: { refs: string[]; prompt: string };
}) {
  const [feed, show] = useState<Obj>(),
    [question, type] = useState(""),
    [scope, select] = useState("recent"),
    [query, search] = useState("");
  const [task, choose] = useState("question"),
    [error, fail] = useState(""),
    [settings, configure] = useState(false);
  const [model, switchTo] = useState("gpt-4.1-mini"),
    [parent, reply] = useState<Obj>(),
    [record, inspect] = useState(""),
    [proposal, suggest] = useState<Obj>();
  const [busy, lock] = useState(false),
    [audit, details] = useState<Obj>(),
    [paused, halt] = useState(false),
    [offset, page] = useState(0);
  const latest = useRef(0),
    bottom = useRef<HTMLDivElement>(null),
    field = useRef<HTMLTextAreaElement>(null),
    keyField = useRef<HTMLInputElement>(null);
  const [board, boardData] = useState<Obj[] | null>(null);
  const [notice, say] = useState("");
  const [selected, pick] = useState<string[]>([]);
  function useRecords(refs: string[], text: string, job?: Obj) {
    pick(refs);
    select("selected");
    reply(job);
    type(text);
    choose("question");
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
    if (handoff) useRecords(handoff.refs, handoff.prompt);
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
    void act(async () => {
      if (!feed?.last4) {
        configure(true);
        throw Error("Connect an API key for your account first.");
      }
      if (["search", "ref"].includes(scope) && !query.trim())
        throw Error("Enter a search term or source reference.");
      const answer = await rpc("assist", id, "enqueue", {
        task,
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
                {feed?.last4 ? feed.model + " · ••••" + feed.last4 : "No model connected"} ·{" "}
                {feed?.pending || 0} pending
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
          <form
            className="model-settings stack"
            onSubmit={(e) => {
              e.preventDefault();
              void act(async () => {
                const key = keyField.current!.value.trim();
                keyField.current!.value = "";
                await edge("key", { model, key });
                configure(false);
                await refresh();
                say("Key saved in Vault.");
              });
            }}
          >
            <label>
              OpenAI model
              <select value={model} onChange={(e) => switchTo(e.target.value)}>
                <option>gpt-4.1-mini</option>
                <option>gpt-4.1-nano</option>
              </select>
            </label>
            <label>
              Personal API key
              <input
                type="password"
                ref={keyField}
                required
                autoComplete="off"
                minLength={20}
                maxLength={500}
                placeholder="sk-..."
              />
            </label>
            <small>
              Your model setting applies across your cases. Only selected evidence and your question go to
              OpenAI.
            </small>
            <div className="row wrap">
              <button className="primary" disabled={busy}>
                Save model
              </button>
              {feed?.last4 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void act(async () => {
                      await edge("disconnect", {});
                      configure(false);
                      await refresh();
                    })
                  }
                >
                  Disconnect and cancel pending work
                </button>
              )}
            </div>
          </form>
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
                          type(tasks[k]);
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
                        {j.model} · {number(j.tokens_in + j.tokens_out)} tokens · ~$
                        {Number(j.cost_usd_est).toFixed(5)}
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
            {parent && (
              <div className="row between">
                <small>Follow up · {parent.result?.followup || parent.question.slice(0, 100)}</small>
                <button className="icon" aria-label="Clear follow-up" onClick={() => reply(undefined)}>
                  <X />
                </button>
              </div>
            )}
            <div className="row wrap">
              <select aria-label="Analysis task" value={task} onChange={(e) => choose(e.target.value)}>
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
                  select(e.target.value);
                  search("");
                }}
              >
                {!!selected.length && <option value="selected">{selected.length} selected records</option>}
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
              <div className="row wrap">
                <small>Review selection</small>
                {selected.map((ref) => (
                  <button className="small" key={ref} onClick={() => open(ref)}>
                    {ref}
                  </button>
                ))}
              </div>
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
                disabled={busy || (!question.trim() && task === "question")}
                onClick={send}
              >
                <ArrowUp />
              </button>
            </div>
            <small>
              Sending queues the selected records, up to 1,600 characters each, with their reviews and any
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
