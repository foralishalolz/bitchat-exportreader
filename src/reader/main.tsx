import { createRoot } from "react-dom/client";
import { useRef, useState } from "react";
import { Files, FolderOpen, MessageCircle, Plus, ShieldCheck, Trash2, X } from "lucide-react";
import "../index.css";
import "../lab/lab.css";
import { Chats } from "../lab/Chats";
import { run } from "./local-client";
import "./reader.css";
type Totals = { files: number; chats: number; total: number };
function LocalReader() {
  const [stats, set] = useState<Totals>(),
    [msg, say] = useState(""),
    [loading, wait] = useState(""),
    [warning, issue] = useState("");
  const [jump, go] = useState<{ ref: string; latest?: boolean }>(),
    [picker, show] = useState(false),
    [order, choose] = useState("auto"),
    [account, label] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const [session] = useState(() => "session-" + Date.now());
  async function open(files: File[]) {
    if (!files.length || loading) return;
    issue("");
    say("");
    const errors: string[] = [];
    let opened = 0,
      skipped = 0;
    for (const file of files) {
      wait(file.name);
      try {
        const result = await run("add", { file, order, account: account.trim() });
        if (result.duplicate) {
          skipped++;
          continue;
        }
        set(result);
        opened++;
        if (files.length === 1 && result.ref) go({ ref: result.ref, latest: true });
      } catch (e) {
        const problem = (e as Error).message;
        const help = /Document|document|^No chats found/.test(problem)
          ? "Choose an exported WhatsApp text chat, Telegram JSON or Instagram messages. Use ZIP for multiple chats from one app."
          : problem;
        errors.push(file.name + " · " + help);
      }
    }
    wait("");
    issue(errors.join("\n"));
    if (skipped) say(skipped + (skipped === 1 ? " duplicate file skipped." : " duplicate files skipped."));
    if (!errors.length && opened) {
      show(false);
      label("");
    }
  }
  const input = (
    <div className="local-card stack">
      <div className="row between">
        <span className="eyebrow">On-device reader</span>
        {stats && (
          <button className="icon" aria-label="Close file picker" onClick={() => show(false)}>
            <X />
          </button>
        )}
      </div>
      <h1>{stats ? "Add conversations" : "Read your chats"}</h1>
      <p>
        Open Telegram, WhatsApp or Instagram exports. Read one chat or combine conversations on a single
        timeline.
      </p>
      <label
        className="files-drop"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          void open([...e.dataTransfer.files]);
        }}
      >
        <input
          type="file"
          aria-label="Open chat exports"
          multiple
          disabled={!!loading}
          accept=".json,.txt,.zip"
          onChange={(e) => {
            void open([...(e.target.files || [])]);
            e.target.value = "";
          }}
        />
        <FolderOpen />
        <strong>{loading ? "Opening " + loading : "Choose chat files"}</strong>
        <small>ZIP, TXT or JSON · Up to 50 MB per file</small>
      </label>
      <details>
        <summary>Import options</summary>
        <label>
          WhatsApp dates
          <select value={order} onChange={(e) => choose(e.target.value)}>
            <option value="auto">Auto · day first if ambiguous</option>
            <option value="dmy">Day first</option>
            <option value="mdy">Month first</option>
          </select>
        </label>
        <label>
          Account label, optional
          <input
            value={account}
            maxLength={100}
            placeholder="Used if the export has no account ID"
            onChange={(e) => label(e.target.value)}
          />
        </label>
      </details>
      {warning && <p role="alert">{warning}</p>}
      {msg && <small>{msg}</small>}
      {location.protocol.startsWith("http") && (
        <a className="save-reader" download href="./Casefile-Reader.html">
          Download the offline reader
        </a>
      )}
      <div className="row local-privacy">
        <ShieldCheck />
        <small>
          Files and bookmarks stay in memory on this device. Closing or reloading clears them. No sign-in or
          uploads.
        </small>
      </div>
    </div>
  );
  return (
    <main className="local">
      <div className="local-bar row between">
        <div className="row">
          <MessageCircle />
          <strong>
            Casefile <span>Reader</span>
          </strong>
        </div>
        {stats ? (
          <div className="row">
            <small>
              {stats.chats.toLocaleString()} {stats.chats === 1 ? "chat" : "chats"} ·{" "}
              {stats.total.toLocaleString()} {stats.total === 1 ? "message" : "messages"}
            </small>
            <button
              onClick={() => {
                show(true);
                issue("");
                say("");
              }}
            >
              <Plus />
              Files
            </button>
            <button
              aria-label="Close all files"
              title="Close all files"
              onClick={() => dialog.current?.showModal()}
            >
              <Trash2 />
            </button>
          </div>
        ) : (
          <small>
            <Files /> Local session
          </small>
        )}
      </div>
      {stats ? (
        <>
          <Chats
            id={session}
            user="local"
            local
            active
            revision={stats.files}
            write={false}
            jump={jump}
            ask={() => {}}
            imports={() => show(true)}
          />
          {(picker || loading) && <div className="picker-layer">{input}</div>}
          <dialog ref={dialog}>
            <div className="stack">
              <h2>Close all files?</h2>
              <p>
                This clears all chats and bookmarks from this reader. The original files stay on your device.
              </p>
              <div className="row">
                <button onClick={() => dialog.current?.close()}>Keep reading</button>
                <button className="primary" onClick={() => location.reload()}>
                  Clear session
                </button>
              </div>
            </div>
          </dialog>
        </>
      ) : (
        <section className="local-open">{input}</section>
      )}
    </main>
  );
}
createRoot(document.getElementById("reader")!).render(<LocalReader />);
