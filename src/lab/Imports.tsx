import { useEffect, useRef, useState } from "react";
import { UploadCloud, FileText, RefreshCw, ArrowRight, Pause, Play, X, LoaderCircle } from "lucide-react";
import { rpc, number, date, type RecordData as Obj } from "./api";
import { defaults, maxSize, limitMessage } from "./parse";
import { save, restore, pending, clear } from "./recovery";
import "./lab.css";
function ask(w: Worker, task: Obj) {
  return new Promise<Obj>((resolve, reject) => {
    w.onmessage = ({ data }) => (data.error ? reject(Error(data.error)) : resolve(data.ok));
    w.onerror = () => reject(Error("Cannot read this file. Split it into smaller parts."));
    w.postMessage(task);
  });
}
export function Imports({
  id,
  user,
  write,
  active,
  onRead,
}: {
  onRead: () => void;
  id: string;
  user: string;
  write: boolean;
  active: boolean;
}) {
  const scope = user + id;
  const [stats, setStats] = useState<Obj>(),
    [file, pick] = useState<File>(),
    [config, options] = useState(defaults);
  const [busy, setBusy] = useState(""),
    [error, fail] = useState(""),
    [notice, say] = useState("");
  const [match, target] = useState<Obj>(),
    [meta, review] = useState<Obj>(),
    [live, progress] = useState<Obj>();
  const input = useRef<HTMLInputElement>(null),
    worker = useRef<Worker | null>(null),
    stop = useRef(""),
    seq = useRef(0),
    checked = useRef(false);
  const call = (op: string, p?: Obj) =>
    rpc("ingest", id, op, p, (n) => setBusy("Retrying batch " + n + " of 3"));
  function reset() {
    seq.current++;
    worker.current?.terminate();
    worker.current = null;
    stop.current = "";
    setBusy("");
    pick(undefined);
    review(undefined);
    target(undefined);
    progress(undefined);
    options(defaults);
  }
  async function refresh() {
    try {
      setStats(await rpc("ingest", id, "list"));
    } catch (e) {
      fail((e as Error).message);
      setStats(undefined);
    }
  }
  useEffect(() => {
    if (active) void refresh();
  }, [id, active]);
  useEffect(
    () => () => {
      seq.current++;
      worker.current?.terminate();
    },
    [],
  );
  useEffect(() => {
    if (!stats || !active || !write || checked.current || file || busy) return;
    checked.current = true;
    const t = pending(scope);
    if (!t) return;
    const j = stats.jobs.find((x: Obj) => x.id === t.job);
    if (j?.status === "running") void resume(j);
    else if (!j || ["cancelled", "done"].includes(j.status)) void clear(scope);
  }, [stats, active, write]);
  async function resume(j: Obj) {
    reset();
    fail("");
    say("");
    target(j);
    options(j.cursor);
    if (pending(scope)?.job === j.id) {
      const epoch = seq.current;
      setBusy("Recovering file");
      try {
        const f = await restore(scope, j.name);
        if (epoch !== seq.current) return;
        pick(f);
        await inspect(f, j);
        return;
      } catch {
        await clear(scope);
        setBusy("");
      }
    }
    say("Choose " + j.name + " to resume from the saved batch.");
  }
  function choose(f?: File) {
    if (!f) return;
    fail("");
    say("");
    if (f.size > maxSize) return fail(limitMessage);
    pick(f);
    if (!match) options({ ...defaults, document: /\.(md|csv|log)$/i.test(f.name) });
  }
  async function inspect(f: File, j?: Obj) {
    const epoch = ++seq.current;
    setBusy("Reading locally");
    fail("");
    say("");
    try {
      worker.current?.terminate();
      const w = (worker.current = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }));
      const m = await ask(w, { file: f, options: j?.cursor || config });
      if (epoch !== seq.current) return;
      if (j && j.sha256 !== m.sha256) throw Error("The file hash differs. Select the original file.");
      review(m);
      setBusy("");
      if (j) await start(f, m, true);
    } catch (e) {
      if (epoch === seq.current) {
        setBusy("");
        fail((e as Error).message);
        worker.current?.terminate();
      }
    }
  }
  async function start(f: File, m: Obj, recovering = false) {
    if (!write || !worker.current) return;
    const w = worker.current,
      epoch = seq.current;
    let j: Obj | undefined;
    setBusy("Checking checkpoint");
    fail("");
    say("");
    try {
      j = (await call("begin", m)) as Obj;
      if (seq.current !== epoch) return;
      if (j.status === "done") {
        say("Already imported. Zero new rows.");
        return;
      }
      if (j.status !== "running") j = (await call("resume", { job: j.id, sha256: m.sha256 })) as Obj;
      progress(j);
      if (!recovering || pending(scope)?.job !== j.id) {
        try {
          await save(scope, j.id, f);
        } catch {
          say("Local recovery unavailable. Select this file again to resume.");
        }
      }
      while (seq.current === epoch && j.status === "running") {
        if (stop.current) {
          j = (await call(stop.current, { job: j.id })) as Obj;
          break;
        }
        const step: string = j.registered < j.chats ? "chats" : "batch",
          offset: number = step === "chats" ? j.registered : j.done;
        setBusy(step === "chats" ? "Registering chats" : "Saving evidence");
        const rows: Obj = await ask(w, { step, offset });
        if (seq.current !== epoch) return;
        if (stop.current) continue;
        j = (await call(step, { job: j.id, offset, rows })) as Obj;
        progress(j);
      }
      if (seq.current !== epoch) return;
      if (["done", "cancelled"].includes(j.status)) await clear(scope);
      say(
        j.status === "done"
          ? "Saved " +
              number(j.added) +
              (j.added === 1 ? " new record. " : " new records. ") +
              number(j.done - j.added) +
              " duplicates skipped."
          : "Import " + j.status + ". Saved records are preserved.",
      );
    } catch (e) {
      if (epoch === seq.current) {
        fail((e as Error).message);
        if (j && navigator.onLine) await rpc("ingest", id, "fail", { job: j.id }).catch(() => {});
      }
    } finally {
      if (epoch === seq.current) {
        reset();
        void refresh();
      }
    }
  }
  return (
    <div className="lab stack">
      <div className="box stats">
        {["accounts", "chats", "messages", "records"].map((k, i) => (
          <div key={k}>
            <span className="eyebrow">{i === 3 ? "Text blocks" : k}</span>
            <b>{stats ? number(stats[k]) : "..."}</b>
          </div>
        ))}
      </div>
      {!!stats?.chats && (
        <div className="row between wrap">
          <small>Open imported conversations in the chat reader.</small>
          <button onClick={onRead}>
            Read chats <ArrowRight />
          </button>
        </div>
      )}
      {error && (
        <p className="fault" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="success" role="status">
          {notice}
        </p>
      )}
      <div className="columns">
        {write ? (
          <section className="box card stack">
            <div className="row between">
              <h2>Import evidence</h2>
              <small>50 MB / file</small>
            </div>
            <input
              type="file"
              hidden
              ref={input}
              accept=".json,.zip,.txt,.csv,.log,.md"
              onChange={(e) => {
                choose(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            {!busy && !file && (
              <button
                className="drop"
                onClick={() => input.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  if (e.dataTransfer.files.length === 1) choose(e.dataTransfer.files[0]);
                  else fail("Import one file at a time.");
                }}
              >
                <UploadCloud />
                <strong>{match ? "Choose original file" : "Choose or drop a file"}</strong>
                <span>Telegram · WhatsApp · Instagram · FIR</span>
                <small>ZIP / TXT / JSON / CSV / MD / LOG</small>
              </button>
            )}
            {!file && match && !busy && (
              <button
                onClick={() => {
                  reset();
                  say("");
                }}
              >
                Cancel selection
              </button>
            )}
            {file && (
              <div className="row">
                <FileText />
                <strong className="grow">{file.name}</strong>
                <small>{(file.size / 1e6).toFixed(2)} MB</small>
                {!live && (
                  <button className="icon" aria-label="Remove file" onClick={reset}>
                    <X />
                  </button>
                )}
              </div>
            )}
            {file && !busy && !meta && (
              <>
                {!match && (
                  <>
                    <label>
                      Source format
                      <select
                        value={config.document ? "doc" : "chat"}
                        onChange={(e) => options({ ...config, document: e.target.value === "doc" })}
                      >
                        <option value="chat">Chat export</option>
                        <option value="doc">Document / FIR / spreadsheet text</option>
                      </select>
                    </label>
                    {!config.document && (
                      <>
                        <label>
                          Account label
                          <input
                            maxLength={80}
                            placeholder="Required if no account ID is present"
                            value={config.account}
                            onChange={(e) => options({ ...config, account: e.target.value })}
                          />
                        </label>
                        <small>
                          For Instagram, choose a JSON export or ZIP with message_1.json and use a consistent
                          account label. Embedded Telegram account IDs take priority.
                        </small>
                        <label>
                          Chat name
                          <input
                            placeholder="Optional if the chat has a name or ID"
                            maxLength={100}
                            value={config.title}
                            onChange={(e) => options({ ...config, title: e.target.value })}
                          />
                        </label>
                        <label>
                          WhatsApp dates · IST
                          <select
                            value={config.order}
                            onChange={(e) => options({ ...config, order: e.target.value })}
                          >
                            <option value="auto">Auto, day first when ambiguous</option>
                            <option value="dmy">DD/MM/YYYY</option>
                            <option value="mdy">MM/DD/YYYY</option>
                          </select>
                        </label>
                      </>
                    )}
                  </>
                )}
                <button className="primary" onClick={() => void inspect(file, match)}>
                  {match ? "Verify and resume" : "Review file"}
                  <ArrowRight />
                </button>
              </>
            )}
            {meta && file && !busy && (
              <>
                <dl>
                  <dt>Source</dt>
                  <dd>{meta.kind.replace("_", " ")}</dd>
                  <dt>Chats</dt>
                  <dd>{number(meta.chats)}</dd>
                  <dt>{meta.chats ? "Messages" : "Text blocks"}</dt>
                  <dd>{number(meta.total)}</dd>
                </dl>
                <code>SHA-256 · {meta.sha256}</code>
                <div className="row between">
                  <button onClick={() => review(undefined)}>Back</button>
                  <button className="primary" onClick={() => void start(file, meta)}>
                    Import to case
                  </button>
                </div>
              </>
            )}
            {busy && (
              <div className="row">
                <LoaderCircle className="spin" />
                {busy}
              </div>
            )}
            {live && (
              <>
                <progress
                  aria-label="Completed rows"
                  value={live.registered + live.done}
                  max={live.chats + live.total}
                />
                <small>
                  {number(live.done)} / {number(live.total)} records · {live.registered} / {live.chats} chats
                </small>
                <div className="row">
                  <button onClick={() => (stop.current = "pause")}>
                    <Pause />
                    Pause
                  </button>
                  <button onClick={() => (stop.current = "cancel")}>Cancel</button>
                </div>
              </>
            )}
            <small>
              Chat text, sender details and attachment references are saved. Media stays on your device. Keep
              the original file for recovery.
            </small>
          </section>
        ) : (
          <p>Imports require an open case and investigator access.</p>
        )}
        <section className="box card stack">
          <div className="row between">
            <h2>Import history</h2>
            <button className="icon" aria-label="Refresh history" onClick={() => void refresh()}>
              <RefreshCw />
            </button>
          </div>
          {stats?.jobs.length === 0 && <p>No files imported yet.</p>}
          {stats?.jobs.map((j: Obj) => (
            <article key={j.id}>
              <div className="row between">
                <strong>{j.name}</strong>
                <span className="badge">
                  {j.status === "running" && live?.id !== j.id ? "incomplete" : j.status}
                </span>
              </div>
              <small>{date(j.updated_at)}</small>
              <p>
                {number(j.done)} / {number(j.total)} records · {number(j.added)} added
              </p>
              <details>
                <summary>Source details</summary>
                <code>
                  {j.kind} · {number(j.byte_size)} bytes
                  <br />
                  SHA-256 {j.sha256}
                  <br />
                  Job {j.id}
                </code>
              </details>
              {j.error && <small>{j.error}</small>}
              {write && j.status !== "done" && !file && !busy && (
                <button onClick={() => void resume(j)}>
                  <Play />
                  Resume
                </button>
              )}
            </article>
          ))}
        </section>
      </div>
    </div>
  );
}
