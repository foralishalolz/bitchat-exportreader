import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  MessageCircle,
  Search,
  ChartNoAxesColumn,
  Pin,
  MessagesSquare,
  Check,
  Layers,
  Paperclip,
  Sparkles,
  X,
  SlidersHorizontal,
  ArrowDown,
  ClipboardCheck,
} from "lucide-react";
import { rpc, sender, number, date, type RecordData as Obj } from "./api";
import { Inspector } from "./Review";
import "./chats.css";

const product = (account: string) =>
  ({ tg: "Telegram", wa: "WhatsApp", ig: "Instagram" })[account?.split(":")[0]] || "Chat";
const dayFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kolkata",
  day: "numeric",
  month: "short",
  year: "numeric",
});
const timeFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kolkata",
  hourCycle: "h23",
  hour: "2-digit",
  minute: "2-digit",
});
const day = (ts: string) => (ts ? dayFmt.format(new Date(ts)) : "");
const nameKey = (m: Obj) => JSON.stringify([m.account, m.sender]);
const colors = ["#85d5fa", "#efb1a1", "#c9aafa", "#eaca87", "#96dbc6", "#e9aace"];
const tone = (s: string) =>
  colors[Array.from(s).reduce((a, b) => (a * 31 + b.charCodeAt(0)) >>> 0, 0) % colors.length];
const blank = { q: "", kind: "", partial: false };
const checks = ["pinned", "media", "verified", "disputed", "needs context", "versions", "unknown"];
const reviewText =
  "Compare these messages in IST. Cite the records for each observation. Separate facts, recurring patterns, contradictions and unanswered questions. Identify exceptions. Ask one specific question that would help resolve the most important uncertainty.";
function clarify(m: Obj, kind: string) {
  if (m.verdict === "disputed") return "Which source contradicts this record, and how can it be checked?";
  if (m.verdict === "needs context") return "What additional source or detail would clarify this message?";
  if (kind === "versions") return "What accounts for the differences between records with this message ID?";
  if (!m.sender) return "Does the export identify a sender, or is this a system event?";
  if (m.media) return "Does the original attachment support the interpretation of this message?";
  if (m.certain === false)
    return "Can the timestamp be verified against the source order or a second record?";
  return "Which independent record can confirm or challenge this message?";
}
function Mark({ body, q }: { body: string; q: string }) {
  const i = q ? body.toLowerCase().indexOf(q.toLowerCase()) : -1;
  return i < 0 ? (
    <>{body}</>
  ) : (
    <>
      {body.slice(0, i)}
      <mark>{body.slice(i, i + q.length)}</mark>
      {body.slice(i + q.length)}
    </>
  );
}
function Initial({ name }: { name: string }) {
  const color = tone(name);
  return (
    <span className="monogram" style={{ backgroundColor: color + "19", color }}>
      {Array.from(name.trim())[0]?.toUpperCase() || "?"}
    </span>
  );
}
function Pages({
  start,
  size,
  count,
  go,
}: {
  start: number;
  size: number;
  count: number;
  go: (n: number) => void;
}) {
  return (
    <div className="row between page-count">
      <small>
        {count
          ? number(start + 1) + " to " + number(Math.min(count, start + size)) + " of " + number(count)
          : "0 results"}
      </small>
      {(start > 0 || count > size) && (
        <div className="row">
          <button
            className="icon"
            aria-label="Previous page"
            disabled={!start}
            onClick={() => go(start - size)}
          >
            <ArrowLeft />
          </button>
          <button
            className="icon"
            aria-label="Next page"
            disabled={start + size >= count}
            onClick={() => go(start + size)}
          >
            <ArrowRight />
          </button>
        </div>
      )}
    </div>
  );
}
type Ask = (refs: string[], prompt: string) => void;
type Input = {
  id: string;
  user: string;
  active: boolean;
  write: boolean;
  revision: number;
  jump?: { ref: string };
  ask: Ask;
  imports: () => void;
};
type Filter = typeof blank & { sender?: string; account?: string; display?: string };
type Point = { folders?: string[]; position: string; ref?: string; day?: string; filter: Filter };
function Patterns({
  id,
  folders,
  filter,
  jump,
  close,
  trace,
}: {
  id: string;
  folders: string[];
  filter: (v: Filter) => void;
  jump: (r: string) => void;
  close: () => void;
  trace: (p: Obj) => void;
}) {
  const [data, set] = useState<Obj>(),
    [offset, page] = useState(0),
    [error, fail] = useState("");
  useEffect(() => {
    let ok = true;
    fail("");
    set(undefined);
    rpc("reader", id, "analysis", { folders, offset })
      .then((x) => {
        if (ok) set(x);
      })
      .catch((e) => {
        if (ok) fail(e.message);
      });
    return () => {
      ok = false;
    };
  }, [id, offset, folders.join()]);
  const hours: number[] = Array(24).fill(0);
  data?.hours.forEach((v: Obj) => (hours[v.hr] = v.qty));
  const peak = hours.indexOf(Math.max(...hours));
  return (
    <section className="pattern-panel stack">
      <div className="row between">
        <h2>Patterns</h2>
        <button className="icon" aria-label="Close patterns" onClick={close}>
          <X />
        </button>
      </div>
      {error ? (
        <p className="fault">{error}</p>
      ) : !data ? (
        <p>Reading the timeline...</p>
      ) : (
        <>
          <small>
            All {number(data.total)} messages · {data.days} active days · {folders.length}{" "}
            {folders.length === 1 ? "chat" : "chats"}
          </small>
          {data.total > 0 && (
            <div className="stack">
              <strong>Activity by hour · IST</strong>
              <div className="histogram" role="img" aria-label={hours.map((n, i) => i + "h " + n).join(", ")}>
                {hours.map((n, i) => (
                  <div
                    key={i}
                    className={peak === i ? "peak" : ""}
                    title={i + ":00 · " + number(n)}
                    style={{ height: Math.max(2, (n * 100) / hours[peak]) + "%" }}
                  />
                ))}
              </div>
              <div className="row between">
                <code>00</code>
                <code>06</code>
                <code>12</code>
                <code>18</code>
                <code>23</code>
              </div>
              <p>
                Peak hour begins at {String(peak).padStart(2, "0")}:00 with {number(hours[peak])} messages.
              </p>
            </div>
          )}
          <span className="eyebrow">Questions to check</span>
          {[
            ["versions", "Why do these message IDs have multiple versions?"],
            ["unknown", "Can a missing sender be identified?"],
            ["media", "Do the missing attachments change the context?"],
          ].map(([k, t]) =>
            data[k] > 0 ? (
              <button className="check-line" key={k} onClick={() => filter({ ...blank, kind: k })}>
                <span>{t}</span>
                <b>{number(data[k])}</b>
              </button>
            ) : null,
          )}
          {data.uncertain > 0 && (
            <p>Check source order for {number(data.uncertain)} messages with non-sequential timestamps.</p>
          )}
          {!data.versions && !data.unknown && !data.media && !data.uncertain && (
            <p>No repeated IDs, missing senders, attachments or inconsistent ordering detected.</p>
          )}
          {data.gaps.length > 0 && (
            <>
              <strong>Longest intervals over a day</strong>
              <p>
                Does another conversation cover any of these periods? A quiet period alone cannot establish
                deletion.
              </p>
              {data.gaps.map((m: Obj) => (
                <button key={m.ref} className="check-line" onClick={() => jump(m.ref)}>
                  <span>
                    {date(m.prior)}
                    <br />
                    {date(m.ts)}
                  </span>
                  <b>{Math.floor((Date.parse(m.ts) - Date.parse(m.prior)) / 3600000)}h</b>
                </button>
              ))}
            </>
          )}
          {data.repeats?.length > 0 && (
            <>
              <strong>Repeated wording</strong>
              <p>
                Matching text across the selection, ignoring case and outer spaces. Tap to include partial
                matches.
              </p>
              {data.repeats.map((x: Obj) => (
                <button
                  key={x.phrase}
                  className="check-line"
                  onClick={() => filter({ ...blank, q: x.phrase, partial: true })}
                >
                  <span>
                    {x.phrase}
                    <small>
                      {x.chats} {x.chats === 1 ? "chat" : "chats"}
                    </small>
                  </span>
                  <b>{x.qty}×</b>
                </button>
              ))}
            </>
          )}
          <strong>Sender activity</strong>
          <small>
            Each entry groups a label or ID within one account. Select a sender to filter, or use Find chats
            to trace the same label.
          </small>
          {data.people.map((m: Obj) => (
            <div className="row" key={nameKey(m)}>
              <button
                className="check-line grow"
                onClick={() => filter({ ...blank, sender: m.sender, display: m.display, account: m.account })}
              >
                <span>
                  {sender(m)}
                  <small>{m.account}</small>
                </span>
                <b>{number(m.qty)}</b>
              </button>
              <button className="small" onClick={() => trace(m)}>
                Find chats
              </button>
            </div>
          ))}
          <Pages count={data.peopleCount} size={40} start={offset} go={page} />
        </>
      )}
    </section>
  );
}

export function Chats({ id, user, active, revision, write, jump, ask, imports }: Input) {
  const storage = "casefile.open.reader." + user + "." + id;
  const [selecting, setSelecting] = useState(false);
  const [catalog, setCatalog] = useState<Obj>(),
    [panel, setPanel] = useState("chats"),
    [shelf, update] = useState<Obj>({ q: "", sort: "recent", offset: 0 }),
    [catalogError, listError] = useState(""),
    [epoch, tick] = useState(0),
    [combining, combine] = useState(false),
    [bundle, choose] = useState<Obj[]>([]);
  const [point, request] = useState<Point | undefined>(() => {
    try {
      const ids = JSON.parse(sessionStorage.getItem(storage) || "null");
      return Array.isArray(ids) && ids.length ? { folders: ids, position: "last", filter: blank } : undefined;
    } catch {
      return undefined;
    }
  });
  const [feed, setFeed] = useState<Obj>(),
    [error, fail] = useState(""),
    [busy, wait] = useState(""),
    [drawer, open] = useState(""),
    [query, setQuery] = useState(""),
    [tools, showTools] = useState(false),
    [highlight, light] = useState(""),
    [selected, pick] = useState<string[]>([]),
    [right, side] = useState(""),
    [editing, edit] = useState<Obj>(),
    [dayValue, setDay] = useState(""),
    [retry, again] = useState(0);
  const dateTag = useRef<HTMLSpanElement>(null);
  const log = useRef<HTMLDivElement>(null),
    serial = useRef(0),
    loading = useRef(false),
    lastJump = useRef<typeof jump>(undefined),
    anchor = useRef<Obj | undefined>(undefined);
  const charts: Obj[] = feed?.chats || [],
    folders: string[] = charts.map((t) => t.id),
    rows: Obj[] = feed?.rows || [],
    filter: Filter = point?.filter || blank;
  const searching = Boolean(filter.kind || filter.q || filter.sender);
  const desk = panel === "desk";
  function list(p: Obj) {
    update((v) => ({ ...v, offset: 0, ...p }));
  }
  function switchList(mode: string) {
    setPanel(mode);
    update({ q: "", kind: mode === "desk" ? "open" : "", sort: "recent", offset: 0 });
    combine(false);
    choose([]);
  }
  useEffect(() => {
    if (!active) return;
    let ok = true;
    listError("");
    setCatalog(undefined);
    const timer = setTimeout(
      () =>
        rpc("reader", id, desk ? "desk" : "catalog", shelf)
          .then((v) => {
            if (ok) setCatalog(v);
          })
          .catch((e) => {
            if (ok) listError(e.message);
          }),
      shelf.q ? 260 : 0,
    );
    return () => {
      ok = false;
      clearTimeout(timer);
    };
  }, [active, id, desk, shelf, revision, epoch]);
  function navigate(p?: Point) {
    serial.current++;
    loading.current = false;
    anchor.current = undefined;
    setFeed(undefined);
    open("");
    edit(undefined);
    fail("");
    request(p);
    light(p?.ref || "");
    setQuery(p?.filter.q || "");
    setDay(p?.day || "");
    if (!p) {
      sessionStorage.removeItem(storage);
      showTools(false);
    }
  }
  function switchChat(ids: string[], ref?: string) {
    side("");
    showTools(false);
    navigate({ folders: ids, position: ref ? "around" : "last", ref, filter: blank });
  }
  function around(ref: string) {
    navigate({ folders, ref, position: "around", filter: blank });
    showTools(false);
  }
  function apply(f: Filter) {
    navigate({ folders, filter: f, position: "first" });
    showTools(true);
  }
  useEffect(() => {
    if (active && jump && jump !== lastJump.current) {
      lastJump.current = jump;
      switchChat([], jump.ref);
    }
  }, [jump, active]);
  async function load(p: Point, more?: "before" | "after") {
    if (more && (!rows.length || loading.current || !feed)) return;
    const n = ++serial.current;
    loading.current = true;
    wait(more || "new");
    fail("");
    const before = more === "before";
    try {
      const next = await rpc("reader", id, "thread", {
        ...p.filter,
        folders: more ? folders : p.folders,
        position: more || p.position,
        ref: more ? (before ? rows[0].ref : rows.at(-1)!.ref) : p.ref,
        day: p.day,
      });
      if (n !== serial.current) return;
      const el = log.current;
      if (more && el) {
        const visible = Array.from(el.querySelectorAll<HTMLElement>("[data-msg]")).find(
          (x) => x.getBoundingClientRect().bottom > el.getBoundingClientRect().top,
        );
        if (visible)
          anchor.current = {
            ref: visible.dataset.msg,
            top: visible.getBoundingClientRect().top - el.getBoundingClientRect().top,
          };
        const seen = new Set(rows.map((m) => m.ref));
        const moreRows = next.rows.filter((m: Obj) => !seen.has(m.ref));
        const all = before ? [...moreRows, ...rows] : [...rows, ...moreRows];
        next.rows = before ? all.slice(0, 200) : all.slice(-200);
        if (before) next.newer = feed?.newer || all.length > 200;
        else next.older = feed?.older || all.length > 200;
      } else {
        anchor.current = { focus: p.ref, end: p.position === "last" };
        sessionStorage.setItem(storage, JSON.stringify(next.chats.map((c: Obj) => c.id)));
        const auto = next.rows.find(
          (m: Obj) =>
            m.sender &&
            m.account.startsWith("tg:") &&
            m.account.slice(3) === String(m.sender).replace(/^user/, ""),
        );
        const first = next.rows.find((m: Obj) => m.sender);
        const other = next.rows.find((m: Obj) => m.sender && first && nameKey(m) !== nameKey(first));
        side((old) => old || (auto ? nameKey(auto) : other ? nameKey(other) : ""));
      }
      setFeed(next);
    } catch (e) {
      if (n === serial.current) fail((e as Error).message);
    } finally {
      if (n === serial.current) {
        wait("");
        loading.current = false;
      }
    }
  }
  useEffect(() => {
    if (!active || !point) return;
    void load(point);
    return () => {
      serial.current++;
      loading.current = false;
    };
  }, [point, revision, retry, active]);
  useLayoutEffect(() => {
    const el = log.current,
      a = anchor.current;
    if (!el || !a) return;
    anchor.current = undefined;
    const item = (ref: string) => el.querySelector<HTMLElement>('[data-msg="' + ref + '"]');
    if (a.ref) {
      const node = item(a.ref);
      if (node) el.scrollTop += node.getBoundingClientRect().top - el.getBoundingClientRect().top - a.top;
    } else if (a.focus && item(a.focus))
      el.scrollTop +=
        item(a.focus)!.getBoundingClientRect().top - el.getBoundingClientRect().top - el.clientHeight * 0.36;
    else el.scrollTop = a.end ? el.scrollHeight : 0;
    stampHeader(el);
  }, [feed]);
  function stampHeader(el: HTMLDivElement) {
    const tag = dateTag.current;
    if (!tag) return;
    const top = el.getBoundingClientRect().top;
    const nodes = el.querySelectorAll<HTMLElement>("[data-stamp]");
    let l = 0,
      r = nodes.length;
    while (l < r) {
      const mid = (l + r) >> 1;
      if (nodes[mid].getBoundingClientRect().bottom <= top) l = mid + 1;
      else r = mid;
    }
    const current = nodes[l]?.dataset.stamp || "";
    if (tag.textContent !== current) tag.textContent = current;
  }
  function scroll() {
    const el = log.current;
    if (el) stampHeader(el);
    if (!el || !point || !feed || loading.current || error || anchor.current) return;
    if (el.scrollTop < 95 && feed.older) void load(point, "before");
    else if (el.scrollHeight - el.scrollTop - el.clientHeight < 95 && feed.newer) void load(point, "after");
  }
  function inspect(m: Obj) {
    edit(m);
    open("review");
  }
  function toggle(ref: string) {
    pick((v) => (v.includes(ref) ? v.filter((r) => r !== ref) : v.length < 16 ? [...v, ref] : v));
  }
  function onSave(latest: Obj) {
    tick((v) => v + 1);
    if (!editing || !feed) return;
    setFeed((prev) =>
      prev
        ? { ...prev, rows: prev.rows.map((m: Obj) => (m.ref === editing.ref ? { ...m, ...latest } : m)) }
        : prev,
    );
    edit({ ...editing, ...latest });
  }
  const chat = charts[0],
    title = charts.length > 1 ? charts.length + " combined chats" : chat?.name || "Conversation";
  return (
    <div className={"lab box reader" + (point ? " reading" : "")}>
      <section className="catalog">
        <div className="catalog-head stack">
          <div className="row between">
            <h2>{desk ? "Review queue" : "Chats"}</h2>
            <button className="small" onClick={() => switchList(desk ? "chats" : "desk")}>
              {desk ? <MessagesSquare /> : <ClipboardCheck />}
              {desk ? "Chats" : "Reviews"}
            </button>
          </div>
          {desk && catalog && (
            <small>
              {catalog.verified} verified · {catalog.disputed} disputed · {catalog.pending} need context
            </small>
          )}
          <div className="reader-search">
            <Search />
            <input
              type="search"
              aria-label={desk ? "Find a review" : "Find a chat"}
              placeholder={desk ? "Search notes or labels" : "Search chats or accounts"}
              value={shelf.q}
              maxLength={240}
              onChange={(e) => list({ q: e.target.value })}
            />
          </div>
          {shelf.sender && (
            <button className="small" onClick={() => list({ sender: undefined, account: undefined })}>
              <span className="clip">
                {shelf.sender} · {shelf.account}
              </span>
              <X />
            </button>
          )}
          <div className="row">
            {desk ? (
              <select
                className="grow"
                aria-label="Review status"
                value={shelf.kind}
                onChange={(e) => list({ kind: e.target.value })}
              >
                <option value="open">Open questions</option>
                {["all", "verified", "needs context", "disputed", "pinned", "unreviewed"].map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
            ) : (
              <>
                <select
                  aria-label="Chat platform"
                  className="grow"
                  value={shelf.platform || ""}
                  onChange={(e) => list({ platform: e.target.value })}
                >
                  <option value="">All apps</option>
                  <option value="wa">WhatsApp</option>
                  <option value="tg">Telegram</option>
                  <option value="ig">Instagram</option>
                </select>
                <select
                  aria-label="Sort chats"
                  className="grow"
                  value={shelf.sort}
                  onChange={(e) => list({ sort: e.target.value })}
                >
                  <option value="recent">Recent</option>
                  <option value="size">Most messages</option>
                  <option value="name">Name</option>
                </select>
              </>
            )}
          </div>
          {!desk && (
            <div className="row between">
              <button
                className="small"
                aria-pressed={combining}
                onClick={() => {
                  combine(!combining);
                  choose([]);
                }}
              >
                <Layers />
                {combining ? "Cancel" : "Combine chats"}
              </button>
              {combining ? (
                <button
                  className="small primary"
                  disabled={bundle.length < 2}
                  onClick={() => {
                    switchChat(bundle.map((t) => t.id));
                    combine(false);
                    choose([]);
                  }}
                >
                  Open {bundle.length}/12
                </button>
              ) : (
                <small>{catalog ? number(catalog.count) + " chats" : ""}</small>
              )}
            </div>
          )}
        </div>
        <div className="directory" key={shelf.offset + panel}>
          {catalogError ? (
            <p className="fault">
              {catalogError} <button onClick={() => tick((v) => v + 1)}>Retry</button>
            </p>
          ) : !catalog ? (
            <p>Loading...</p>
          ) : !catalog.rows.length ? (
            <div className="reader-empty">
              {desk ? (
                <>
                  <ClipboardCheck />
                  <strong>No reviews in this view</strong>
                  <p>Open a message and mark it as disputed or needing context to add a question.</p>
                </>
              ) : (
                <>
                  <MessageCircle />
                  <strong>
                    {shelf.q || shelf.platform || shelf.sender ? "No matching chats" : "No active chats"}
                  </strong>
                  <button onClick={imports}>Open imports</button>
                </>
              )}
            </div>
          ) : (
            catalog.rows.map((t: Obj) => {
              if (desk)
                return (
                  <button className="desk-note" key={t.ref} onClick={() => inspect(t)}>
                    <code>
                      {t.ref} · {t.verdict}
                    </code>
                    <strong>{t.name}</strong>
                    <span>{t.body}</span>
                    <small>
                      {t.label} {t.note}
                    </small>
                  </button>
                );
              const has = bundle.some((x) => x.id === t.id);
              return (
                <button
                  key={t.id}
                  className={"directory-row" + (folders.includes(t.id) && !combining ? " current" : "")}
                  aria-pressed={combining ? has : undefined}
                  disabled={combining && !has && bundle.length >= 12}
                  onClick={() => {
                    if (combining) choose(has ? bundle.filter((x) => x.id !== t.id) : [...bundle, t]);
                    else switchChat([t.id]);
                  }}
                >
                  {combining ? (
                    <span className="select-dot">{has && <Check />}</span>
                  ) : (
                    <Initial name={t.name} />
                  )}
                  <span className="entry grow">
                    <strong>{t.name}</strong>
                    <span>{t.preview || t.category || t.kind}</span>
                    <small>
                      {product(t.account)} · {t.account.slice(3)} {t.category && " · " + t.category}
                    </small>
                  </span>
                  <span className="entry end">
                    <small>{day(t.last_ts).split(" ").slice(0, 2).join(" ")}</small>
                    <b>{number(t.qty)}</b>
                  </span>
                </button>
              );
            })
          )}
        </div>
        {catalog && (
          <Pages
            start={shelf.offset}
            size={desk ? 30 : 50}
            count={catalog.count}
            go={(offset) => list({ offset })}
          />
        )}
      </section>
      <section className="transcript">
        {!point ? (
          <div className="reader-empty">
            <MessagesSquare />
            <h2>Read a conversation</h2>
            <p>Choose a chat, or combine up to 12 conversations to see events in one timeline.</p>
          </div>
        ) : (
          <>
            <div className="thread-top row">
              <button className="icon back-thread" aria-label="Back to chats" onClick={() => navigate()}>
                <ArrowLeft />
              </button>
              <div className="grow entry">
                <strong>{title}</strong>
                <small>
                  {feed
                    ? (charts.length === 1 ? product(chat.account) + " · " : "") +
                      number(feed.total) +
                      " messages · IST"
                    : "Opening..."}
                </small>
              </div>
              {feed && (
                <>
                  <button
                    className="icon"
                    aria-label="Search and filter messages"
                    aria-pressed={tools}
                    onClick={() => showTools(!tools)}
                  >
                    <Search />
                  </button>
                  <button className="pattern-button" onClick={() => open("patterns")}>
                    <ChartNoAxesColumn />
                    Patterns
                  </button>
                  <button className="icon" aria-label="Chat details" onClick={() => open("details")}>
                    <SlidersHorizontal />
                  </button>
                </>
              )}
            </div>
            {tools && (
              <form
                className="thread-tools stack"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (feed) apply({ ...filter, q: query.trim() });
                }}
              >
                <div className="row">
                  <input
                    type="search"
                    className="grow"
                    aria-label="Search this timeline"
                    placeholder="Search this timeline"
                    value={query}
                    maxLength={240}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                  <button disabled={!feed}>Find</button>
                  <button
                    type="button"
                    disabled={!feed}
                    aria-pressed={filter.partial}
                    onClick={() => apply({ ...filter, q: query.trim(), partial: !filter.partial })}
                  >
                    Partial
                  </button>
                </div>
                <div className="row wrap">
                  <select
                    aria-label="Message filter"
                    disabled={!feed}
                    className="grow"
                    value={filter.kind}
                    onChange={(e) => apply({ ...filter, kind: e.target.value })}
                  >
                    <option value="">All messages</option>
                    {checks.map((k) => (
                      <option value={k} key={k}>
                        {k === "versions"
                          ? "Multiple versions"
                          : k === "unknown"
                            ? "Unknown sender"
                            : k.charAt(0).toUpperCase() + k.slice(1)}
                      </option>
                    ))}
                  </select>
                  <input
                    type="date"
                    aria-label="Date in IST"
                    value={dayValue}
                    onChange={(e) => setDay(e.target.value)}
                  />
                  <button
                    disabled={!feed || !dayValue}
                    type="button"
                    onClick={() => navigate({ folders, filter, position: "day", day: dayValue })}
                  >
                    Go
                  </button>
                </div>
              </form>
            )}
            {feed && searching && (
              <div className="reading-status row between">
                <small>
                  {number(feed.count)} matches {filter.sender && " · " + sender(filter)}{" "}
                  {filter.kind && " · " + filter.kind} {filter.q && " · " + filter.q}
                </small>
                <button className="small" onClick={() => switchChat(folders)}>
                  Clear filters
                </button>
              </div>
            )}
            {error && (
              <p className="fault">
                {error} <button onClick={() => again((v) => v + 1)}>Retry</button>{" "}
                <button onClick={() => navigate()}>Chat list</button>
              </p>
            )}
            {!feed && !error && <div className="reader-empty">Loading messages...</div>}
            {feed && !!rows.length && <span className="timeline-day" ref={dateTag} />}
            {feed && (
              <div
                className="chat-scroll"
                ref={log}
                onScroll={scroll}
                role="region"
                aria-label="Chat messages"
                tabIndex={0}
              >
                {feed.older && rows.length > 0 ? (
                  <button className="boundary" disabled={!!busy} onClick={() => void load(point, "before")}>
                    <ChevronUp />
                    {busy === "before" ? "Loading..." : "Earlier messages"}
                  </button>
                ) : (
                  rows.length > 0 && (
                    <div className="boundary">Beginning of {searching ? "results" : "conversation"}</div>
                  )
                )}
                {!rows.length && (
                  <div className="reader-empty">
                    <MessageCircle />
                    <p>
                      {point.day
                        ? "No messages from this date onward."
                        : searching
                          ? "No matches. Try partial matching or clear filters."
                          : "No messages in this conversation."}
                    </p>
                    {point.day && <button onClick={() => switchChat(folders)}>Show latest</button>}
                  </div>
                )}
                {rows.map((m, i) => {
                  const stamp = day(m.ts),
                    prev = rows[i - 1],
                    next = rows[i + 1];
                  const own = nameKey(m) === right;
                  const source = charts.find((t) => t.id === m.folder);
                  const chosen = selected.includes(m.ref);
                  const grouped = (n?: Obj) =>
                    n &&
                    n.folder === m.folder &&
                    nameKey(n) === nameKey(m) &&
                    day(n.ts) === stamp &&
                    Math.abs(Date.parse(m.ts) - Date.parse(n.ts)) < 300000;
                  return (
                    <Fragment key={m.ref}>
                      {(!prev || stamp !== day(prev.ts)) && (
                        <div className="stamp">
                          <span>{stamp}</span>
                        </div>
                      )}
                      <div
                        data-stamp={stamp}
                        data-msg={m.ref}
                        className={
                          "chat-line" +
                          (own ? " right-side" : "") +
                          (chosen ? " marked" : "") +
                          (highlight === m.ref ? " focused" : "") +
                          (grouped(prev) ? " joined" : "")
                        }
                      >
                        <div className="bubble-group">
                          <button
                            className={"bubble" + (!grouped(next) ? " tail" : "")}
                            onClick={() =>
                              write && (selecting || selected.length > 0) ? toggle(m.ref) : inspect(m)
                            }
                            aria-label={"Inspect " + m.ref + " from " + sender(m)}
                          >
                            {!grouped(prev) && (
                              <strong style={{ color: tone(nameKey(m)) }}>
                                {m.alias ? m.alias + " · " + sender(m) : sender(m)}
                              </strong>
                            )}
                            {charts.length > 1 && (
                              <small className="origin">
                                {product(m.account)} · {source?.name} · {m.account.slice(3)}
                              </small>
                            )}
                            {m.media && (
                              <span className="attachment">
                                <Paperclip />
                                {m.filename || m.media} · metadata
                              </span>
                            )}
                            {m.body ? (
                              <span dir="auto" className="line-body">
                                <Mark body={m.body} q={filter.q} />
                                {m.long && <em>... Read full message</em>}
                              </span>
                            ) : (
                              !m.media && <i>Empty message</i>
                            )}
                            {(m.label || m.note || (m.verdict && m.verdict !== "unreviewed")) && (
                              <span className="line-note">
                                {[m.label, m.verdict !== "unreviewed" && m.verdict, m.note]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </span>
                            )}
                            <span className="msg-time">
                              {m.pinned && <Pin />}
                              {m.certain === false && "Check order · "}
                              {highlight === m.ref && m.ref + " · "}
                              {timeFmt.format(new Date(m.ts))}
                            </span>
                          </button>
                          {searching && (
                            <button className="show-context" onClick={() => around(m.ref)}>
                              Show in timeline <ArrowRight />
                            </button>
                          )}
                        </div>
                        {write && (selecting || selected.length > 0) && (
                          <button
                            className="pick"
                            aria-label={"Select " + m.ref}
                            disabled={!chosen && selected.length >= 16}
                            aria-pressed={chosen}
                            onClick={() => toggle(m.ref)}
                          >
                            {chosen ? <Check /> : <span />}
                          </button>
                        )}
                      </div>
                    </Fragment>
                  );
                })}
                {feed.newer && rows.length > 0 && (
                  <button className="boundary" disabled={!!busy} onClick={() => void load(point, "after")}>
                    <ChevronDown />
                    {busy === "after" ? "Loading..." : "Later messages"}
                  </button>
                )}
              </div>
            )}
            {feed && (
              <div className="reading-status row between">
                {write && (selecting || selected.length > 0) ? (
                  <>
                    <button
                      className="small"
                      onClick={() => {
                        setSelecting(false);
                        pick([]);
                      }}
                    >
                      <X />
                      {selected.length}/16 selected
                    </button>
                    <button
                      disabled={!selected.length}
                      className="small primary"
                      onClick={() => {
                        ask(selected, reviewText);
                        pick([]);
                        setSelecting(false);
                      }}
                    >
                      <Sparkles />
                      Review with AI
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      className="small"
                      aria-label="First message"
                      onClick={() => navigate({ folders, position: "first", filter })}
                    >
                      <ChevronUp />
                      First
                    </button>
                    {write ? (
                      <button className="small" onClick={() => setSelecting(true)}>
                        Select messages
                      </button>
                    ) : (
                      <small>Tap for details</small>
                    )}
                    <button
                      className="small"
                      aria-label="Latest message"
                      onClick={() => navigate({ folders, position: "last", filter })}
                    >
                      Latest <ArrowDown />
                    </button>
                  </>
                )}
              </div>
            )}
          </>
        )}
      </section>
      {!!drawer && (
        <div className="reader-overlay">
          <button className="reader-shade" aria-label="Dismiss panel" onClick={() => open("")} />
          <div className="reader-drawer" role="region" aria-label="Chat tools">
            {drawer === "patterns" && (
              <Patterns
                id={id}
                folders={folders}
                filter={apply}
                jump={around}
                close={() => open("")}
                trace={(m) => {
                  navigate();
                  switchList("chats");
                  list({ sender: m.sender, account: m.account });
                }}
              />
            )}
            {drawer === "details" && (
              <div className="stack pattern-panel">
                <div className="row between">
                  <h2>Chat details</h2>
                  <button className="icon" aria-label="Close details" onClick={() => open("")}>
                    <X />
                  </button>
                </div>
                <p>
                  Bubble sides are a reading preference. Names and source accounts identify the senders in the
                  export.
                </p>
                {charts.map((t) => (
                  <ChatDetails
                    key={t.id}
                    t={t}
                    id={id}
                    write={write}
                    single={charts.length === 1}
                    onOpen={() => switchChat([t.id])}
                    done={(category) => {
                      tick((v) => v + 1);
                      setFeed((prev) =>
                        prev
                          ? {
                              ...prev,
                              chats: prev.chats.map((r: Obj) => (r.id === t.id ? { ...r, category } : r)),
                            }
                          : prev,
                      );
                    }}
                  />
                ))}
              </div>
            )}
            {drawer === "review" && editing && (
              <>
                <div className="row wrap actions">
                  {editing.mid && (
                    <button className="small" onClick={() => switchChat([], editing.ref)}>
                      Read in chat
                    </button>
                  )}
                  {editing.mid && editing.sender && editing.account && (
                    <button
                      className="small"
                      onClick={() => {
                        side(nameKey(editing) === right ? "" : nameKey(editing));
                        open("");
                      }}
                    >
                      {nameKey(editing) === right ? "Move sender left" : "Move sender right"}
                    </button>
                  )}
                  {write && (
                    <button
                      className="small"
                      onClick={() =>
                        ask(
                          [editing.ref],
                          "What is directly supported by this record? What else should I verify?",
                        )
                      }
                    >
                      <Sparkles />
                      Ask AI
                    </button>
                  )}
                  <button className="icon" aria-label="Dismiss review" onClick={() => open("")}>
                    <X />
                  </button>
                </div>
                {editing.sender && editing.folder && write && (
                  <Alias
                    id={id}
                    record={editing}
                    saved={(alias) => {
                      edit({ ...editing, alias });
                      setFeed((prev) =>
                        prev
                          ? {
                              ...prev,
                              rows: prev.rows.map((m: Obj) =>
                                m.folder === editing.folder && m.sender === editing.sender
                                  ? { ...m, alias }
                                  : m,
                              ),
                            }
                          : prev,
                      );
                    }}
                  />
                )}
                <Inspector
                  id={id}
                  write={write}
                  key={editing.ref}
                  reference={editing.ref}
                  open={(r) => {
                    if (!r) open("");
                  }}
                  compact
                  onSave={onSave}
                  question={clarify(editing, filter.kind)}
                />
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function ChatDetails({
  id,
  t,
  write,
  single,
  onOpen,
  done,
}: {
  id: string;
  t: Obj;
  write: boolean;
  single: boolean;
  onOpen: () => void;
  done: (c: string) => void;
}) {
  const [value, set] = useState(t.category || ""),
    [notice, say] = useState(""),
    [busy, lock] = useState(false);
  async function save() {
    lock(true);
    try {
      await rpc("review", id, "organize", {
        folder: t.id,
        status: "active",
        category: value.trim(),
        categoryOnly: true,
        previous: t.category,
      });
      done(value.trim());
      say("Category saved");
    } catch (e) {
      say((e as Error).message);
    } finally {
      lock(false);
    }
  }
  return (
    <article>
      <strong>{t.name}</strong>
      <small>
        {product(t.account)} · {t.account} · {t.kind} · {number(t.total)} messages
      </small>
      <code>
        {date(t.first)}
        <br />
        {date(t.last)}
      </code>
      <label>
        Category
        <input
          disabled={!write}
          maxLength={80}
          value={value}
          placeholder="Uncategorized"
          onChange={(e) => {
            set(e.target.value);
            say("");
          }}
        />
      </label>
      <div className="row wrap">
        {write && (
          <button disabled={busy || value.trim() === (t.category || "")} onClick={save}>
            Save category
          </button>
        )}
        {!single && <button onClick={onOpen}>Open separately</button>}
      </div>
      {notice && <small>{notice}</small>}
    </article>
  );
}

function Alias({ id, record, saved }: { id: string; record: Obj; saved: (alias: string) => void }) {
  const [text, set] = useState(record.alias || ""),
    [busy, lock] = useState(false),
    [notice, say] = useState("");
  return (
    <details className="alias-edit">
      <summary>Sender label · {record.alias || sender(record)}</summary>
      <p>Only for this sender in this chat. The original name remains visible.</p>
      <form
        className="row"
        onSubmit={async (e) => {
          e.preventDefault();
          lock(true);
          try {
            const v = await rpc("reader", id, "alias", {
              ref: record.ref,
              alias: text.trim(),
              previous: record.alias,
            });
            saved(v.alias);
            say("Sender label saved");
          } catch (e) {
            say((e as Error).message);
          } finally {
            lock(false);
          }
        }}
      >
        <input
          maxLength={80}
          placeholder="Investigator label"
          aria-label="Sender label"
          value={text}
          onChange={(e) => {
            set(e.target.value);
            say("");
          }}
        />
        <button disabled={busy || text.trim() === (record.alias || "")}>Save label</button>
      </form>
      {notice && <small>{notice}</small>}
    </details>
  );
}
