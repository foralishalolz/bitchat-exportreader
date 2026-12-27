import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  CalendarDays,
  Copy,
  Maximize2,
  Minimize2,
  Bookmark,
  Type,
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
import { TimelineRail, istDay } from "./TimelineRail";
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
const soloEmoji = (text: string) =>
  text.length <= 32 &&
  /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(text) &&
  !text.replace(/[\p{Extended_Pictographic}\p{Regional_Indicator}\p{Emoji_Modifier}\u200d\ufe0f\s]/gu, "");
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
  if (!q) return <>{body}</>;
  const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const words = q.split(/\s+/).filter(Boolean).slice(0, 24);
  if (!words.length) return <>{body}</>;
  const re = new RegExp("(" + [q, ...words].map(escape).join("|") + ")", "giu");
  return <>{body.split(re).map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part))}</>;
}
const memory = new Map<string, string>();
function remember(k: string, v: string, temporary = false) {
  if (temporary) {
    memory.set(k, v);
    return;
  }
  try {
    if (v) sessionStorage.setItem(k, v);
    else sessionStorage.removeItem(k);
  } catch {
    memory.set(k, v);
  }
}
function recall(k: string, temporary = false) {
  if (temporary) return memory.get(k);
  try {
    return sessionStorage.getItem(k) || memory.get(k);
  } catch {
    return memory.get(k);
  }
}
type Found = { params: Filter; rows: Obj[]; at: number; base: number; count: number };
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
  local?: boolean;
  id: string;
  user: string;
  active: boolean;
  write: boolean;
  revision: number;
  jump?: { ref: string; latest?: boolean };
  ask: Ask;
  imports: () => void;
};
type Filter = typeof blank & { sender?: string; account?: string; display?: string };
type Point = {
  folders?: string[];
  position: string;
  ref?: string;
  day?: string;
  restore?: number;
  filter: Filter;
};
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

export function Chats({ id, user, active, revision, write, jump, ask, imports, local = false }: Input) {
  const storage = "casefile.open.reader." + user + "." + id;
  const positionKey = (ids: string[]) => storage + ".position." + JSON.stringify(ids);
  const sides = useRef(new Map<string, string>());
  const offsets = useRef(new Map<string, number>());
  function resume(ids: string[], ref?: string): Point {
    const saved = ref || recall(positionKey(ids), local);
    return {
      folders: ids,
      position: saved ? "around" : "last",
      ref: saved || undefined,
      restore: !ref && saved ? (offsets.current.get(positionKey(ids)) ?? 0) : undefined,
      filter: blank,
    };
  }
  const [found, matches] = useState<Found>(),
    [finding, check] = useState(false),
    [findError, explain] = useState("");
  const [font, resize] = useState(() => Number(recall("casefile.text", local)) || 16);
  const [wide, expand] = useState(false),
    [shownDay, displayDay] = useState(""),
    [copied, copiedText] = useState("");
  const findId = useRef(0),
    topRef = useRef(""),
    lastOpen = useRef<string[]>([]),
    searchBox = useRef<HTMLInputElement>(null);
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
      const ids = JSON.parse(recall(storage, local) || "null");
      return Array.isArray(ids) && ids.length ? resume(ids) : undefined;
    } catch {
      return undefined;
    }
  });
  // The import revision and a jump to a new file can arrive together. Ignore reads for the
  // previous conversation until React has committed the requested destination.
  const destination = useRef(point);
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
  const desk = panel === "desk",
    globalSearch = panel === "find";
  const [hitText, markHit] = useState("");
  const catalogInput = useRef<HTMLInputElement>(null);
  function list(p: Obj) {
    update((v) => ({ ...v, offset: 0, ...p }));
  }
  function switchList(mode: string) {
    setPanel(mode);
    update({ q: "", kind: mode === "desk" ? "open" : "", sort: "recent", offset: 0, partial: local });
    if (mode === "find") requestAnimationFrame(() => catalogInput.current?.focus());
    combine(false);
    choose([]);
  }
  useEffect(() => {
    if (!active) return;
    let ok = true;
    listError("");
    setCatalog(undefined);
    if (globalSearch && !shelf.q.trim() && !shelf.pins) return;
    const timer = setTimeout(
      () =>
        rpc(globalSearch ? "review" : "reader", id, globalSearch ? "find" : desk ? "desk" : "catalog", shelf)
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
  }, [active, id, desk, globalSearch, shelf, revision, epoch]);
  function navigate(p?: Point, preserveFind = false) {
    if (!preserveFind) {
      findId.current++;
      matches(undefined);
      check(false);
      explain("");
    }
    if (!p) expand(false);
    topRef.current = "";
    lastOpen.current = [];
    markHit("");
    copiedText("");
    serial.current++;
    loading.current = false;
    anchor.current = undefined;
    setFeed(undefined);
    open("");
    edit(undefined);
    fail("");
    destination.current = p;
    request(p);
    light(p?.position === "around" && p.restore == null ? p.ref || "" : "");
    setQuery(p?.filter.q || "");
    setDay(p?.day || "");
    if (!p) {
      remember(storage, "", local);
      showTools(false);
    }
  }
  function switchChat(ids: string[], ref?: string) {
    side("");
    showTools(false);
    navigate(resume(ids, ref));
  }
  function around(ref: string) {
    navigate({ folders, ref, position: "around", filter: blank });
    showTools(false);
  }
  function jumpDate(d: string) {
    if (!d) return;
    showTools(false);
    navigate({ folders, position: "day", day: d, filter: blank });
  }
  async function find(step = 0) {
    if (!feed || finding || !point) return;
    const params =
      step && found ? found.params : { ...filter, q: query.trim(), partial: local ? true : filter.partial };
    if (!params.q) {
      apply(params);
      return;
    }
    const seq = ++findId.current;
    check(true);
    explain("");
    try {
      let index = step && found ? found.at + step : -1;
      let hit = found;
      if (!step || !found || index < 0 || index >= found.rows.length) {
        const result = await rpc("reader", id, "thread", {
          ...params,
          folders,
          position: !step ? "last" : step < 0 ? "before" : "after",
          ref: step && found ? (step < 0 ? found.rows[0] : found.rows.at(-1))?.ref : undefined,
        });
        if (seq !== findId.current) return;
        if (!result.rows.length) {
          explain("No matching messages.");
          matches(undefined);
          return;
        }
        const base = !step
          ? result.count - result.rows.length
          : step < 0
            ? found!.base - result.rows.length
            : found!.base + found!.rows.length;
        index = step > 0 ? 0 : result.rows.length - 1;
        hit = { params, at: index, rows: result.rows, base, count: result.count };
      }
      if (!hit) return;
      matches({ ...hit, at: index });
      navigate({ folders, position: "around", ref: hit.rows[index].ref, filter: blank }, true);
      setQuery(params.q);
      showTools(true);
    } catch (e) {
      if (seq === findId.current) explain((e as Error).message);
    } finally {
      if (seq === findId.current) check(false);
    }
  }
  function apply(f: Filter) {
    navigate({ folders, filter: f, position: "first" });
    showTools(true);
  }
  useEffect(() => {
    if (active && jump && jump !== lastJump.current) {
      lastJump.current = jump;
      if (jump.latest) {
        side("");
        showTools(false);
        navigate({ folders: [], ref: jump.ref, position: "last", filter: blank });
      } else switchChat([], jump.ref);
    }
  }, [jump, active]);
  async function load(p: Point, more?: "before" | "after") {
    if (point !== destination.current || (more && (!rows.length || loading.current || !feed))) return;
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
        anchor.current =
          p.restore != null && p.ref
            ? { ref: p.ref, top: p.restore }
            : { focus: p.position === "around" ? p.ref : undefined, end: p.position === "last" };
        remember(storage, JSON.stringify(next.chats.map((c: Obj) => c.id)), local);
        lastOpen.current = next.chats.map((c: Obj) => c.id);
        const auto = next.rows.find(
          (m: Obj) =>
            m.sender &&
            m.account.startsWith("tg:") &&
            m.account.slice(3) === String(m.sender).replace(/^user/, ""),
        );
        const first = next.rows.find((m: Obj) => m.sender);
        const other = next.rows.find((m: Obj) => m.sender && first && nameKey(m) !== nameKey(first));
        const k = positionKey(lastOpen.current);
        const preferred = sides.current.get(k) ?? (auto ? nameKey(auto) : other ? nameKey(other) : "");
        if (preferred) sides.current.set(k, preferred);
        side(preferred);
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
    if (!active || !point || point !== destination.current) return;
    const previous = lastOpen.current.length && topRef.current && !searching && !found;
    void load(
      previous
        ? {
            ...point,
            folders: lastOpen.current,
            position: "around",
            ref: topRef.current,
            restore: offsets.current.get(positionKey(lastOpen.current)),
            day: undefined,
          }
        : point,
    );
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
  }, [feed, font, wide]);
  function preservePlace() {
    const el = log.current;
    if (!el) return;
    const top = el.getBoundingClientRect().top;
    const node = Array.from(el.querySelectorAll<HTMLElement>("[data-msg]")).find(
      (e) => e.getBoundingClientRect().bottom > top,
    );
    if (!node) return;
    if (el.scrollHeight - el.clientHeight - el.scrollTop < 12) anchor.current = { end: true };
    else anchor.current = { ref: node.dataset.msg, top: node.getBoundingClientRect().top - top };
  }
  function toggleFocus() {
    preservePlace();
    expand(!wide);
  }
  function changeFont(v: number) {
    if (v === font) return;
    preservePlace();
    resize(v);
    remember("casefile.text", String(v), local);
  }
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
    const node = nodes[l];
    if (node?.dataset.date) displayDay(node.dataset.date);
    if (node?.dataset.msg && folders.length && !searching && !found) {
      const end = !feed?.newer && el.scrollHeight - el.clientHeight - el.scrollTop < 12;
      const ref = end ? "" : node.dataset.msg;
      if (!end) offsets.current.set(positionKey(folders), node.getBoundingClientRect().top - top);
      if (topRef.current !== ref || end || !recall(positionKey(folders), local)) {
        topRef.current = ref;
        remember(positionKey(folders), ref, local);
      }
    }
  }
  function scroll() {
    const el = log.current;
    if (el) stampHeader(el);
    if (!el || !point || !feed || loading.current || error || anchor.current) return;
    if (el.scrollTop < 95 && feed.older) void load(point, "before");
    else if (el.scrollHeight - el.scrollTop - el.clientHeight < 95 && feed.newer) void load(point, "after");
  }
  useEffect(() => {
    if (!active) return;
    function key(e: KeyboardEvent) {
      if (e.key === "Escape") {
        if (drawer) open("");
        else if (tools) {
          showTools(false);
          matches(undefined);
          explain("");
        } else if (wide) toggleFocus();
        else if (selecting) {
          setSelecting(false);
          pick([]);
        }
      }
      if ((e.ctrlKey || e.metaKey) && e.key === "f" && !drawer) {
        e.preventDefault();
        if (!point) {
          switchList("find");
          return;
        }
        showTools(true);
        requestAnimationFrame(() => searchBox.current?.focus());
      }
    }
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [active, point, drawer, tools, wide, selecting]);
  async function copyMessage(m: Obj) {
    try {
      const read = async (): Promise<string> =>
        local
          ? m.long
            ? (await rpc("review", id, "item", { ref: m.ref })).item.body
            : m.body
          : (await rpc("copy", id, "message", { ref: m.ref })).text;
      if (typeof ClipboardItem !== "undefined" && navigator.clipboard.write)
        await navigator.clipboard.write([
          new ClipboardItem({
            "text/plain": read().then((text) => new Blob([text], { type: "text/plain" })),
          }),
        ]);
      else await navigator.clipboard.writeText(await read());
      copiedText("Copied");
    } catch {
      copiedText("Select the text below to copy it manually.");
    }
  }
  function inspect(m: Obj) {
    copiedText("");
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
  const starts = charts
      .map((t) => t.first)
      .filter(Boolean)
      .sort(),
    ends = charts
      .map((t) => t.last)
      .filter(Boolean)
      .sort();
  const firstDate = istDay(starts[0]),
    lastDate = istDay(ends.at(-1));
  const chat = charts[0],
    title = charts.length > 1 ? charts.length + " combined chats" : chat?.name || "Conversation";
  return (
    <div
      style={{ "--chat-font": font + "px" } as React.CSSProperties}
      className={"lab box reader" + (point ? " reading" : "") + (wide ? " focus-mode" : "")}
    >
      <section className="catalog">
        <div className="catalog-head stack">
          <div className="row between">
            <h2>{desk ? "Reviews" : globalSearch ? "Search" : "Chats"}</h2>
            <div className="row">
              {!desk && (
                <button className="small" onClick={() => switchList(globalSearch ? "chats" : "find")}>
                  {globalSearch ? (
                    <>
                      <ArrowLeft />
                      Chats
                    </>
                  ) : (
                    <>
                      <Search />
                      Search all
                    </>
                  )}
                </button>
              )}
              {!globalSearch && (
                <>
                  {local ? (
                    <button className="small" onClick={imports}>
                      Open files
                    </button>
                  ) : (
                    <button className="small" onClick={() => switchList(desk ? "chats" : "desk")}>
                      {desk ? <MessagesSquare /> : <ClipboardCheck />}
                      {desk ? "Chats" : "Reviews"}
                    </button>
                  )}
                </>
              )}
            </div>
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
              ref={catalogInput}
              aria-label={globalSearch ? "Search all messages" : desk ? "Find a review" : "Find a chat"}
              placeholder={
                globalSearch
                  ? local
                    ? "Search all messages"
                    : "Search messages or documents"
                  : desk
                    ? "Search notes or labels"
                    : "Search chats or accounts"
              }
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
            {globalSearch ? (
              <>
                <select
                  className="grow"
                  aria-label="Sort results"
                  value={shelf.sort}
                  onChange={(e) => list({ sort: e.target.value })}
                >
                  <option value="recent">Newest first</option>
                  <option value="oldest">Oldest first</option>
                </select>
                {!local && (
                  <button
                    className="small"
                    aria-pressed={!!shelf.partial}
                    onClick={() => list({ partial: !shelf.partial })}
                  >
                    Partial
                  </button>
                )}
                <button
                  className="small"
                  aria-pressed={!!shelf.pins}
                  onClick={() => list({ pins: !shelf.pins })}
                >
                  <Bookmark />
                  {local ? "Bookmarks" : "Pins"}
                </button>
              </>
            ) : desk ? (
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
          {!desk && !globalSearch && (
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
                <small>
                  {catalog ? number(catalog.count) + (catalog.count === 1 ? " chat" : " chats") : ""}
                </small>
              )}
            </div>
          )}
        </div>
        <div className="directory" key={shelf.offset + panel}>
          {globalSearch && !shelf.q.trim() && !shelf.pins ? (
            <div className="reader-empty">
              <Search />
              <p>
                {local
                  ? "Search across all open files or choose Bookmarks."
                  : "Search messages and documents across this case, or choose Pins."}
              </p>
            </div>
          ) : catalogError ? (
            <p className="fault">
              {catalogError} <button onClick={() => tick((v) => v + 1)}>Retry</button>
            </p>
          ) : !catalog ? (
            <p>Loading...</p>
          ) : !catalog.rows.length ? (
            <div className="reader-empty">
              {globalSearch ? (
                <>
                  <Search />
                  <strong>No results</strong>
                  <p>Try a different search or clear your filters.</p>
                </>
              ) : desk ? (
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
                  <button onClick={imports}>{local ? "Open files" : "Open imports"}</button>
                  {!local && (
                    <a className="reader-link" href="/reader/index.html" target="_blank" rel="noopener">
                      Read a file on this device
                    </a>
                  )}
                </>
              )}
            </div>
          ) : (
            catalog.rows.map((t: Obj) => {
              if (globalSearch)
                return (
                  <button
                    key={t.ref}
                    className="desk-note search-result"
                    onClick={() => {
                      if (t.mid) {
                        switchChat([], t.ref);
                        markHit(shelf.q.trim());
                      } else inspect(t);
                    }}
                  >
                    <strong>{t.name}</strong>
                    <small>
                      {t.mid ? sender(t) : "Document"} · {date(t.ts)}
                    </small>
                    <span dir="auto">
                      <Mark body={t.body || t.filename || t.media || "Empty message"} q={shelf.q.trim()} />
                    </span>
                  </button>
                );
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
            size={desk ? 30 : globalSearch ? 40 : 50}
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
              {feed && <Initial name={title} />}
              <div className="grow entry">
                <strong>{title}</strong>
                <small>
                  {feed
                    ? (charts.length === 1 ? product(chat.account) + " · " : "") +
                      number(feed.total) +
                      (feed.total === 1 ? " message · IST" : " messages · IST")
                    : "Opening..."}
                </small>
              </div>
              {feed && (
                <>
                  <button
                    className="icon"
                    aria-label="Search and filter messages"
                    aria-pressed={tools}
                    title="Find in this chat"
                    onClick={() => {
                      showTools(!tools);
                      if (!tools) requestAnimationFrame(() => searchBox.current?.focus());
                      else {
                        matches(undefined);
                        explain("");
                      }
                    }}
                  >
                    <Search />
                  </button>
                  <button
                    className="icon zoom-mode"
                    title={wide ? "Exit focus mode" : "Focus mode"}
                    aria-label={wide ? "Exit focus mode" : "Focus mode"}
                    onClick={toggleFocus}
                  >
                    {wide ? <Minimize2 /> : <Maximize2 />}
                  </button>
                  <button className="pattern-button" aria-label="Patterns" onClick={() => open("patterns")}>
                    <ChartNoAxesColumn />
                    <span>Patterns</span>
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
                  if (feed) void find();
                }}
              >
                <div className="row">
                  <input
                    type="search"
                    className="grow"
                    ref={searchBox}
                    aria-label="Search this timeline"
                    placeholder="Search this timeline"
                    value={query}
                    maxLength={240}
                    onChange={(e) => {
                      findId.current++;
                      check(false);
                      setQuery(e.target.value);
                      matches(undefined);
                      explain("");
                    }}
                  />
                  <button disabled={!feed || finding}>Find</button>
                  {!local && (
                    <>
                      <button
                        type="button"
                        disabled={!feed}
                        aria-pressed={filter.partial}
                        onClick={() => apply({ ...filter, q: query.trim(), partial: !filter.partial })}
                      >
                        Partial
                      </button>
                    </>
                  )}
                </div>
                {findError && <small role="status">{findError}</small>}
                {found ? (
                  <div className="row between match-bar">
                    <small>
                      {number(found.base + found.at + 1)} of {number(found.count)}
                    </small>
                    <button
                      type="button"
                      className="small"
                      disabled={!feed || finding}
                      onClick={() => apply(found.params)}
                    >
                      All results
                    </button>
                    <button
                      type="button"
                      className="icon"
                      aria-label="Older match"
                      disabled={!feed || finding || found.base + found.at <= 0}
                      onClick={() => void find(-1)}
                    >
                      <ChevronUp />
                    </button>
                    <button
                      type="button"
                      className="icon"
                      aria-label="Newer match"
                      disabled={!feed || finding || found.base + found.at + 1 >= found.count}
                      onClick={() => void find(1)}
                    >
                      <ChevronDown />
                    </button>
                  </div>
                ) : (
                  <div className="row wrap">
                    <select
                      aria-label="Message filter"
                      disabled={!feed}
                      className="grow"
                      value={filter.kind}
                      onChange={(e) => apply({ ...filter, kind: e.target.value })}
                    >
                      <option value="">All messages</option>
                      {checks
                        .filter((k) => !local || ["media", "versions", "unknown", "pinned"].includes(k))
                        .map((k) => (
                          <option value={k} key={k}>
                            {k === "pinned" && local
                              ? "Bookmarks"
                              : k === "versions"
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
                    <button disabled={!feed || !dayValue} type="button" onClick={() => jumpDate(dayValue)}>
                      Go
                    </button>
                  </div>
                )}
              </form>
            )}
            {feed && searching && (
              <div className="reading-status row between">
                <small>
                  {number(feed.count)} {feed.count === 1 ? "match" : "matches"}{" "}
                  {filter.sender && " · " + sender(filter)}{" "}
                  {filter.kind && " · " + (local && filter.kind === "pinned" ? "Bookmarks" : filter.kind)}{" "}
                  {filter.q && " · " + filter.q}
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
            {feed && !!rows.length && (
              <button
                className="timeline-day"
                title="Jump to date"
                onClick={() => {
                  setDay(shownDay);
                  showTools(true);
                  matches(undefined);
                }}
              >
                <CalendarDays />
                <span ref={dateTag} />
              </button>
            )}
            <div className="scroll-frame">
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
                      {point.day && (
                        <button onClick={() => navigate({ folders, position: "last", filter: blank })}>
                          Show latest
                        </button>
                      )}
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
                          data-date={istDay(m.ts)}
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
                              onClick={() => {
                                const selection = window.getSelection();
                                if (selection && !selection.isCollapsed && selection.toString()) return;
                                write && (selecting || selected.length > 0) ? toggle(m.ref) : inspect(m);
                              }}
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
                                <span
                                  dir="auto"
                                  className={"line-body" + (soloEmoji(m.body) ? " emoji-only" : "")}
                                >
                                  <Mark body={m.body} q={found?.params.q || filter.q || hitText} />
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
              {feed && rows.length > 0 && !searching && (
                <TimelineRail start={firstDate} end={lastDate} now={shownDay} seek={jumpDate} />
              )}
            </div>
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
                      <button
                        className="small"
                        aria-label={"Change text size, now " + font + " pixels"}
                        onClick={() => changeFont(font >= 20 ? 14 : font + 2)}
                      >
                        <Type /> {font}px
                      </button>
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
                <div className="row wrap">
                  <strong>Text size</strong>
                  {[14, 16, 18, 20].map((v) => (
                    <button key={v} aria-pressed={font === v} onClick={() => changeFont(v)}>
                      {v}
                    </button>
                  ))}
                </div>
                <button
                  onClick={() => {
                    open("");
                    toggleFocus();
                  }}
                >
                  {wide ? "Exit focus mode" : "Focus mode"}
                </button>
                <button onClick={() => apply({ ...blank, kind: "pinned" })}>
                  <Bookmark />
                  View bookmarks
                </button>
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
                    local={local}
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
                  {editing.body && editing.mid && (
                    <button className="small" onClick={() => void copyMessage(editing)}>
                      <Copy />
                      Copy
                    </button>
                  )}
                  {local && (
                    <button
                      className="small"
                      onClick={async () => {
                        try {
                          const v = await rpc("reader", id, "pin", { ref: editing.ref });
                          onSave(v);
                          open("");
                        } catch {
                          copiedText("Could not update bookmark.");
                        }
                      }}
                    >
                      <Bookmark />
                      {editing.pinned ? "Unbookmark" : "Bookmark"}
                    </button>
                  )}
                  {editing.sender && folders.includes(editing.folder) && (
                    <button
                      className="small"
                      onClick={() =>
                        apply({
                          ...blank,
                          sender: editing.sender,
                          display: editing.display,
                          account: editing.account,
                        })
                      }
                    >
                      From this sender
                    </button>
                  )}
                  {editing.mid && (
                    <button className="small" onClick={() => switchChat([], editing.ref)}>
                      Read in chat
                    </button>
                  )}
                  {editing.mid && editing.sender && editing.account && folders.includes(editing.folder) && (
                    <button
                      className="small"
                      onClick={() => {
                        const nextSide = nameKey(editing) === right ? "" : nameKey(editing);
                        sides.current.set(positionKey(folders), nextSide);
                        side(nextSide);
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
                {copied && (
                  <p role="status" className="copy-note">
                    {copied}
                  </p>
                )}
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
                  question={local ? undefined : clarify(editing, filter.kind)}
                  readOnlyFile={local}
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
  local,
  id,
  t,
  write,
  single,
  onOpen,
  done,
}: {
  id: string;
  t: Obj;
  local?: boolean;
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
      {local ? (
        <small>{t.file}</small>
      ) : (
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
      )}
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
