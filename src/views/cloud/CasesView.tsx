import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { User } from "@supabase/supabase-js";
import {
  MessagesSquare,
  Layers3,
  Archive,
  ArchiveRestore,
  ArrowLeft,
  ArrowUpRight,
  Check,
  ChevronRight,
  CircleCheck,
  Clock3,
  FileText,
  Folder,
  FolderClosed,
  FolderOpen,
  History,
  LayoutGrid,
  LoaderCircle,
  LogOut,
  Sparkles,
  FolderInput,
  Menu,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Trash2,
  UserMinus,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import {
  CASE_TYPES,
  typeInfo,
  listCases,
  getCase,
  auditLog,
  change,
  type Change,
  type CaseRow,
  type Details,
  type Entry,
  type Role,
  type Values,
} from "../../cloud/cases";
import { errorText, need } from "../../cloud/client";
import { Workspace } from "../../lab/Workspace";
import { Chats } from "../../lab/Chats";
import { Assistant } from "../../lab/Assistant";
import { Review } from "../../lab/Review";
import { Imports } from "../../lab/Imports";
import { Brand } from "../../ui/Brand";

const date = new Intl.DateTimeFormat("en-IN", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  timeZone: "Asia/Kolkata",
});
const time = new Intl.DateTimeFormat("en-IN", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
  timeZone: "Asia/Kolkata",
});
const day = (s: string) => date.format(new Date(s));
const code = (id: string) => "CF-" + id.slice(0, 8).toUpperCase();
const caps = (s: string) => s[0].toUpperCase() + s.slice(1);
const groups = ["All cases", "Open", "Closed", "Archived", "Trash"] as const;
type Group = (typeof groups)[number];
const tabs = [
  "Overview",
  "Workspace",
  "Chats",
  "Imports",
  "Evidence",
  "Assistant",
  "Members",
  "Activity",
] as const;
type Tab = (typeof tabs)[number];
const icons = [LayoutGrid, FolderOpen, CircleCheck, Archive, Trash2];
const subicons = [LayoutGrid, Layers3, MessagesSquare, FolderInput, Search, Sparkles, Users, History];
const actions: Record<string, string> = {
  desk_list: "Viewed unified records",
  desk_scan: "Scanned identifiers",
  desk_graph: "Reviewed connections",
  desk_summary: "Checked activity",
  desk_entry: "Inspected revision",
  desk_detail: "Opened workspace citation",
  desk_packet: "Previewed AI evidence",
  desk_inventory: "Viewed file inventory",
  desk_save: "Saved case entry",
  desk_remove: "Removed case entry",
  desk_restore: "Restored entry",
  desk_removed: "Opened removed entries",
  reader_copy: "Requested a copy of a message",
  reader_alias: "Updated sender label",
  reader_thread: "Read messages",
  reader_analysis: "Reviewed chat patterns",
  reader_catalog: "Viewed chat list",
  reader_desk: "Reviewed outstanding questions",
  folders: "Viewed sources",
  find: "Searched evidence",
  item: "Viewed source record",
  links: "Viewed connections",
  annotate: "Saved review",
  organize: "Organized source",
  assistant_feed: "Viewed assistant history",
  assistant_board: "Viewed case board",
  assistant_decide: "Updated hypothesis",
  assistant_publish: "Shared an analysis",
  assistant_enqueue: "Queued a question",
  assistant_pause: "Paused a question",
  assistant_cancel: "Cancelled a question",
  assistant_resume: "Resumed a question",
  assistant_audit: "Viewed AI request",
  model_key: "Changed model settings",
  model_disconnect: "Disconnected model",
  model_claim: "Started AI analysis",
  model_finish: "Saved AI answer",
  model_fail: "AI processing failed",
  imports: "Viewed imports",
  import_begin: "Checked import",
  import_chats: "Registered chats",
  import_batch: "Saved evidence batch",
  import_pause: "Paused import",
  import_resume: "Resumed import",
  import_fail: "Import interrupted",
  import_cancel: "Cancelled import",
  create: "Created case",
  edit: "Edited case details",
  delete: "Moved case to trash",
  restore: "Restored case",
  status: "Changed case status",
  invite: "Granted invitation",
  join: "Joined case",
  remove: "Removed member",
  reinstate: "Restored member",
  role: "Changed member role",
  revoke: "Revoked invitation",
};
const inGroup = (c: CaseRow, g: Group) =>
  g === "Trash" ? !!c.deleted_at : !c.deleted_at && (g === "All cases" || caps(c.status) === g);

function Badge({ status }: { status: string }) {
  return (
    <span className={"badge " + status}>
      <i />
      {caps(status)}
    </span>
  );
}
function Avatar({ email }: { email: string }) {
  return <span className="avatar">{email.slice(0, 1).toUpperCase()}</span>;
}
function Roles({
  value,
  onChange,
  disabled = false,
}: {
  value: Role;
  onChange?: (r: Role) => void;
  disabled?: boolean;
}) {
  return (
    <select
      aria-label="Case role"
      name="role"
      defaultValue={value}
      key={value}
      disabled={disabled}
      onChange={(e) => onChange?.(e.target.value as Role)}
    >
      <option value="viewer">Viewer</option>
      <option value="investigator">Investigator</option>
      <option value="admin">Admin</option>
    </select>
  );
}
function Modal({ close, children, title }: { close: () => void; children: ReactNode; title: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = dialog.current!;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      aria-label={title}
    >
      <div className="between row">
        <h2>{title}</h2>
        <button className="icon" aria-label="Close" onClick={close}>
          <X />
        </button>
      </div>
      {children}
    </dialog>
  );
}
type Popup = { op: Change; title: string; info?: string; values?: Values; caseId?: string };
export function CasesView({ user }: { user: User }) {
  const [rows, setRows] = useState<CaseRow[]>([]);
  const [group, setGroup] = useState<Group>("All cases");
  const navigationKey = "casefile.open." + user.id;
  const [id, setId] = useState(() => sessionStorage.getItem(navigationKey)?.split("/")[0] || "");
  const [tab, setTab] = useState<Tab>(
    id
      ? sessionStorage.getItem(navigationKey)?.endsWith("/Assistant")
        ? "Assistant"
        : sessionStorage.getItem(navigationKey)?.endsWith("/Chats")
          ? "Chats"
          : sessionStorage.getItem(navigationKey)?.endsWith("/Workspace")
            ? "Workspace"
            : "Imports"
      : "Overview",
  );
  useEffect(() => {
    if ((tab === "Workspace" || tab === "Imports" || tab === "Assistant" || tab === "Chats") && id)
      sessionStorage.setItem(navigationKey, id + "/" + tab);
    else sessionStorage.removeItem(navigationKey);
  }, [id, tab, navigationKey]);
  useEffect(() => {
    const selected = document.querySelector<HTMLElement>(".tabs button.active");
    if (selected && selected.parentElement)
      selected.parentElement.scrollLeft = selected.offsetLeft - selected.parentElement.offsetLeft - 15;
  }, [tab, id]);
  const [jump, setJump] = useState<{ caseId: string; ref: string }>();
  const [handoff, hand] = useState<{
    caseId: string;
    refs: string[];
    prompt: string;
    workspace?: Record<string, unknown>;
  }>();
  const readChat = (ref: string) => {
    setJump({ caseId: id, ref });
    setTab("Chats");
  };
  const askAbout = (refs: string[], prompt: string, workspace?: Record<string, unknown>) => {
    hand({ caseId: id, refs, prompt, workspace });
    setTab("Assistant");
  };
  const [data, setData] = useState<Details | null>(null);
  const [log, setLog] = useState<Entry[]>([]);
  const [more, setMore] = useState(false);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [fetching, setFetching] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [popup, setPopup] = useState<Popup | null>(null);
  const [drawer, setDrawer] = useState(false);
  const [revision, refresh] = useState(0);
  const [sort, setSort] = useState("updated");
  const search = useRef<HTMLInputElement>(null);
  const c = data?.case;
  const admin = c?.role === "admin";
  const people = data?.people.filter((p) => !p.removed_at) ?? [];
  const removed = data?.people.filter((p) => p.removed_at) ?? [];
  const go = useCallback((g: Group) => {
    setDrawer(false);
    setJump(undefined);
    hand(undefined);
    setId("");
    setData(null);
    setLog([]);
    setGroup(g);
    setQuery("");
    setTab("Overview");
    setError("");
  }, []);
  const open = (i: string) => {
    setDrawer(false);
    setJump(undefined);
    hand(undefined);
    setId(i);
    setData(null);
    setLog([]);
    setTab("Overview");
    setError("");
    setFetching(true);
  };
  useEffect(() => {
    let current = true;
    setFetching(true);
    setError("");
    (async () => {
      if (!id) {
        const list = await listCases();
        if (current) setRows(list);
      } else {
        const details = await getCase(id);
        if (current) setData(details);
        if (tab === "Activity") {
          const entries = await auditLog(id);
          if (current) {
            setLog(entries);
            setMore(entries.length === 50);
          }
        }
      }
    })()
      .catch((e) => {
        if (current) {
          setError(errorText(e));
          setData(null);
          setRows([]);
          setLog([]);
        }
      })
      .finally(() => {
        if (current) setFetching(false);
      });
    return () => {
      current = false;
    };
  }, [id, tab, revision]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 4500);
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (popup) return;
      if (e.key === "Escape") setDrawer(false);
      if (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        go("All cases");
        requestAnimationFrame(() => search.current?.focus());
      }
    };
    const resume = () => {
      if (document.visibilityState === "visible" && !popup) refresh((x) => x + 1);
    };
    window.addEventListener("keydown", key);
    document.addEventListener("visibilitychange", resume);
    return () => {
      window.removeEventListener("keydown", key);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [go, popup]);

  async function act(op: Change, values: Values = {}, target = id) {
    if (busy) return;
    setBusy(true);
    setNotice("");
    setError("");
    try {
      const result = await change(op, target || undefined, values);
      setPopup(null);
      if (op === "create") {
        setGroup("All cases");
        setQuery("");
        open(result.id);
      } else if (op === "delete") go("Trash");
      else if (op === "restore") {
        go("All cases");
        refresh((v) => v + 1);
      } else refresh((v) => v + 1);
      setNotice(
        (
          {
            invite: "Invitation saved. Share the workspace link with your teammate.",
            delete: "Case moved to Trash. Restore it at any time.",
            restore: "Case restored.",
            remove: "Access removed.",
            reinstate: "Access restored.",
          } as Record<string, string>
        )[op] ?? "Changes saved.",
      );
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  function prompt(p: Popup) {
    setError("");
    setPopup(p);
    setDrawer(false);
  }
  function close() {
    if (!busy) {
      setPopup(null);
      setError("");
    }
  }
  const create = () => prompt({ op: "create", title: "New case" });
  const invite = () => prompt({ op: "invite", title: "Invite member" });
  async function signOut() {
    try {
      const { error } = await need().auth.signOut({ scope: "local" });
      if (error) throw error;
    } catch (e) {
      setError(errorText(e));
      setDrawer(false);
    }
  }
  const visible = rows
    .filter(
      (r) =>
        inGroup(r, group) &&
        [r.title, code(r.id), typeInfo(r.case_type).label, r.role]
          .join(" ")
          .toLowerCase()
          .includes(query.trim().toLowerCase()),
    )
    .sort((a, b) =>
      sort === "title"
        ? a.title.localeCompare(b.title)
        : sort === "created"
          ? b.created_at.localeCompare(a.created_at)
          : b.updated_at.localeCompare(a.updated_at),
    );
  const counts = groups.map((g) => rows.filter((r) => inGroup(r, g)).length);
  const newButton = (
    <button className="primary" onClick={create}>
      <Plus />
      New case
    </button>
  );
  const memberList = (short = false) => (
    <div className="people">
      {people.map((p) => (
        <div className="person row" key={p.id}>
          <Avatar email={p.email} />
          <div className="grow">
            <strong>{p.email}</strong>
            {p.id === user.id && <small> (you)</small>}
            {!short && <small className="block">Joined {day(p.created_at)}</small>}
          </div>
          {admin && !short && p.id !== user.id ? (
            <>
              <Roles
                value={p.role}
                disabled={busy}
                onChange={(role) => {
                  prompt({
                    op: "role",
                    title: "Change access",
                    info:
                      "Give " +
                      p.email +
                      " the " +
                      role +
                      " role?" +
                      (role === "admin"
                        ? " Admins can remove other members and move this case to Trash."
                        : ""),
                    values: { user_id: p.id, role },
                  });
                }}
                key={p.role + String(!!popup)}
              />
              <button
                className="icon danger"
                aria-label={"Remove " + p.email}
                onClick={() =>
                  prompt({
                    op: "remove",
                    title: "Remove member",
                    info: "Remove " + p.email + " from this case? You can restore access later.",
                    values: { user_id: p.id },
                  })
                }
              >
                <UserMinus />
              </button>
            </>
          ) : (
            <span className="role">{caps(p.role)}</span>
          )}
        </div>
      ))}
    </div>
  );
  return (
    <div className={"shell" + (drawer ? " show" : "")}>
      {drawer && <button aria-label="Dismiss menu" className="shade" onClick={() => setDrawer(false)} />}
      <aside>
        <div className="mast">
          <Brand />
          <button className="mobile icon" onClick={() => setDrawer(false)} aria-label="Close menu">
            <X />
          </button>
        </div>
        <nav>
          {id ? (
            <>
              <button className="back" onClick={() => go(group)}>
                <ArrowLeft />
                Cases
              </button>
              <div className="current">
                <FileText />
                <div>
                  <span className="eyebrow">{code(id)}</span>
                  <strong>{c?.title || "Case file"}</strong>
                </div>
              </div>
              <h3>Case file</h3>
              {tabs.map((label, i) => {
                const Icon = subicons[i];
                return (
                  <button
                    key={label}
                    className={tab === label ? "active" : ""}
                    onClick={() => {
                      setTab(label);
                      setDrawer(false);
                    }}
                  >
                    <Icon />
                    {label}
                  </button>
                );
              })}
            </>
          ) : (
            <>
              <h3>Workspace</h3>
              {groups.map((label, i) => {
                const Icon = icons[i];
                return (
                  <button key={label} className={group === label ? "active" : ""} onClick={() => go(label)}>
                    <Icon />
                    {label}
                    <small>{counts[i]}</small>
                  </button>
                );
              })}
              {counts[0] > 0 && (
                <>
                  <h3>Recently updated</h3>
                  {rows
                    .filter((r) => !r.deleted_at)
                    .slice(0, 4)
                    .map((r) => (
                      <button key={r.id} onClick={() => open(r.id)}>
                        <FileText />
                        <span className="clip">{r.title}</span>
                      </button>
                    ))}
                </>
              )}
            </>
          )}
        </nav>
        <div className="user row">
          <Avatar email={user.email || "U"} />
          <div className="grow clip" title={user.email}>
            {user.email}
          </div>
          <button className="icon" aria-label="Sign out" title="Sign out" onClick={signOut}>
            <LogOut />
          </button>
        </div>
      </aside>
      <div className="desk">
        <header>
          <button className="mobile icon" aria-label="Open menu" onClick={() => setDrawer(true)}>
            <Menu />
          </button>
          <button className="crumb" onClick={() => go("All cases")}>
            {id ? "Cases" : "Workspace"}
          </button>
          <ChevronRight />
          <span className="clip">{id ? code(id) : group}</span>
          <div className="grow" />
          <button
            className="icon"
            disabled={busy || fetching}
            aria-label="Refresh"
            title="Refresh"
            onClick={() => refresh((x) => x + 1)}
          >
            <RefreshCw className={fetching ? "spin" : ""} />
          </button>
          <span className="divider" />
          <ShieldCheck />
          <span className="desktop">{id && c ? caps(c.role) : "Private workspace"}</span>
        </header>
        <main className={"workspace" + (tab === "Chats" ? " reader-page" : "")}>
          {error && !popup && <div role="alert">{error}</div>}
          {!id ? (
            <>
              <div className="pagehead">
                <div>
                  <span className="eyebrow">
                    <i /> CASE MANAGEMENT
                  </span>
                  <h1>
                    {group}
                    <span className="period">.</span>
                  </h1>
                </div>
                {newButton}
              </div>
              <div className="metrics">
                {groups.slice(0, 4).map((g, i) => {
                  const Icon = i === 0 ? FolderClosed : icons[i];
                  return (
                    <button key={g} onClick={() => go(g)} className={g === group ? "selected" : ""}>
                      <span className="tile">
                        <Icon />
                      </span>
                      <div>
                        <small>{g}</small>
                        <b>{counts[i]}</b>
                      </div>
                    </button>
                  );
                })}
              </div>
              <section className="box table">
                <div className="toolbar row">
                  <div className="field">
                    <Search />
                    <input
                      type="search"
                      ref={search}
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="Search cases…"
                      aria-label="Search cases"
                    />
                    {!query && <kbd>Ctrl K</kbd>}
                  </div>
                  <select
                    className="sort"
                    value={sort}
                    aria-label="Sort cases"
                    onChange={(e) => setSort(e.target.value)}
                  >
                    <option value="updated">Last updated</option>
                    <option value="created">Newest first</option>
                    <option value="title">Title A to Z</option>
                  </select>
                </div>
                <div className="casegrid thead">
                  <span>Case name</span>
                  <span>Status</span>
                  <span>Access</span>
                  <span>Members</span>
                  <span>Updated</span>
                  <span />
                </div>
                {fetching && !rows.length ? (
                  <div className="loading">
                    <LoaderCircle className="spin" />
                  </div>
                ) : visible.length === 0 ? (
                  <div className="empty">
                    <div className="folder">
                      <Folder />
                    </div>
                    <h2>
                      {query
                        ? "No matching cases"
                        : error
                          ? "Cases unavailable"
                          : group === "All cases"
                            ? "No cases yet"
                            : group === "Trash"
                              ? "Trash is empty"
                              : "No " + group.toLowerCase() + " cases"}
                    </h2>
                    {error ? (
                      <button onClick={() => refresh((v) => v + 1)}>Try again</button>
                    ) : query ? (
                      <button onClick={() => setQuery("")}>Clear search</button>
                    ) : group === "All cases" ? (
                      <>
                        <p>Create a case to set its scope and add your team.</p>
                        <button onClick={create}>
                          <Plus />
                          Create your first case
                        </button>
                      </>
                    ) : (
                      <button onClick={() => go("All cases")}>View all cases</button>
                    )}
                  </div>
                ) : (
                  visible.map((r) => (
                    <button
                      className="casegrid item"
                      key={r.id}
                      onClick={() =>
                        r.deleted_at
                          ? prompt({
                              op: "restore",
                              title: "Restore case",
                              info: "Restore " + r.title + " and its previous team access?",
                              caseId: r.id,
                            })
                          : open(r.id)
                      }
                    >
                      <div className="row">
                        <span className="tile">
                          <FileText />
                        </span>
                        <div className="clip">
                          <strong>{r.title}</strong>
                          <small className="block">
                            {code(r.id)} · {typeInfo(r.case_type).label}
                          </small>
                        </div>
                      </div>
                      <Badge status={r.deleted_at ? "trash" : r.status} />
                      <span>{caps(r.role)}</span>
                      <span className="row">
                        <Users />
                        {r.members}
                      </span>
                      <span>{day(r.updated_at)}</span>
                      {r.deleted_at ? (
                        <span className="row">
                          <RotateCcw />
                          Restore
                        </span>
                      ) : (
                        <ChevronRight />
                      )}
                    </button>
                  ))
                )}
              </section>
            </>
          ) : c && data ? (
            <>
              <div className="pagehead">
                <div>
                  <span className="eyebrow">
                    <i /> {code(c.id)} &nbsp; / &nbsp; {typeInfo(c.case_type).label.toUpperCase()}
                  </span>
                  <h1>
                    {c.title}
                    <span className="period">.</span>
                  </h1>
                </div>
                {admin && tab === "Overview" && (
                  <button onClick={() => prompt({ op: "edit", title: "Edit case" })}>
                    <Pencil />
                    Edit case
                  </button>
                )}
                {admin && tab === "Members" && (
                  <button className="primary" onClick={invite}>
                    <UserPlus />
                    Invite member
                  </button>
                )}
              </div>
              <div className="tabs row">
                {tabs.map((t) => (
                  <button key={t} className={tab === t ? "active" : ""} onClick={() => setTab(t)}>
                    {t}
                  </button>
                ))}
              </div>
              <div hidden={tab !== "Workspace"}>
                <Workspace
                  key={id}
                  id={id}
                  active={tab === "Workspace"}
                  write={c.role !== "viewer" && c.status === "open"}
                  ask={askAbout}
                  readChat={readChat}
                  imports={() => setTab("Imports")}
                />
              </div>
              <div hidden={tab !== "Chats"}>
                <Chats
                  key={id}
                  id={id}
                  user={user.id}
                  revision={revision}
                  active={tab === "Chats"}
                  write={c.role !== "viewer" && c.status === "open"}
                  jump={jump?.caseId === id ? jump : undefined}
                  ask={askAbout}
                  imports={() => setTab("Imports")}
                />
              </div>
              <div hidden={tab !== "Imports"}>
                <Imports
                  onRead={() => setTab("Chats")}
                  key={id}
                  id={id}
                  user={user.id}
                  write={c.status === "open" && c.role !== "viewer"}
                  active={tab === "Imports"}
                />
              </div>
              <div hidden={tab !== "Assistant"}>
                <Assistant
                  readChat={readChat}
                  handoff={handoff?.caseId === id ? handoff : undefined}
                  key={id}
                  id={id}
                  write={c.role !== "viewer" && c.status === "open"}
                  active={tab === "Assistant"}
                />
              </div>
              {tab === "Workspace" || tab === "Assistant" || tab === "Chats" ? null : tab === "Evidence" ? (
                <Review
                  readChat={readChat}
                  key={id}
                  id={id}
                  write={c.role !== "viewer" && c.status === "open"}
                />
              ) : tab === "Imports" ? null : tab === "Overview" ? (
                <div className="columns">
                  <section className="box card">
                    <div className="row between">
                      <h2>Case details</h2>
                      <Badge status={c.status} />
                    </div>
                    <p className="description">{c.description || "No description added."}</p>
                    <button
                      className="primary"
                      style={{ marginBottom: 20 }}
                      onClick={() => setTab("Imports")}
                    >
                      <FolderInput />
                      {c.role === "viewer" || c.status !== "open" ? "View imports" : "Import evidence"}
                    </button>
                    <button style={{ marginLeft: 8, marginBottom: 20 }} onClick={() => setTab("Chats")}>
                      <MessagesSquare />
                      Read chats
                    </button>
                    <button style={{ marginLeft: 8, marginBottom: 20 }} onClick={() => setTab("Workspace")}>
                      <Layers3 />
                      Open workspace
                    </button>
                    <dl>
                      <dt>Case type</dt>
                      <dd>{typeInfo(c.case_type).label}</dd>
                      <dt>Created</dt>
                      <dd>{day(c.created_at)}</dd>
                      <dt>Last updated</dt>
                      <dd>
                        {day(c.updated_at)} · {time.format(new Date(c.updated_at))} IST
                      </dd>
                      <dt>My role</dt>
                      <dd>{caps(c.role)}</dd>
                    </dl>
                    {admin && (
                      <div className="row wrap border">
                        {c.status !== "archived" && (
                          <button
                            disabled={busy}
                            onClick={() => act("status", { status: c.status === "open" ? "closed" : "open" })}
                          >
                            {c.status === "open" ? <CircleCheck /> : <FolderOpen />}
                            {c.status === "open" ? "Close case" : "Reopen"}
                          </button>
                        )}
                        <button
                          disabled={busy}
                          onClick={() =>
                            act("status", { status: c.status === "archived" ? "open" : "archived" })
                          }
                        >
                          {c.status === "archived" ? <ArchiveRestore /> : <Archive />}
                          {c.status === "archived" ? "Reopen case" : "Archive"}
                        </button>
                        <button
                          className="danger"
                          onClick={() =>
                            prompt({
                              op: "delete",
                              title: "Move to Trash",
                              info: "This case will be hidden from the team. An admin can restore it from Trash.",
                            })
                          }
                        >
                          <Trash2 />
                          Trash
                        </button>
                      </div>
                    )}
                  </section>
                  <section className="box card">
                    <div className="between row">
                      <h2>Members ({people.length})</h2>
                      <button className="link" onClick={() => setTab("Members")}>
                        View team <ArrowUpRight />
                      </button>
                    </div>
                    {memberList(true)}
                  </section>
                </div>
              ) : tab === "Members" ? (
                <div className="stack">
                  <section className="box card">
                    <h2>Case members ({people.length})</h2>
                    {memberList()}
                  </section>
                  {admin && (
                    <section className="box card">
                      <h2>Invitations</h2>
                      <p className="sub">
                        Share the app link separately. Access starts on verified sign-in within 7 days.
                      </p>
                      {data.invitations.length === 0 ? (
                        <small>No pending invitations.</small>
                      ) : (
                        data.invitations.map((p) => {
                          const expired = Date.parse(p.expires_at) < Date.now();
                          return (
                            <div className="row person" key={p.email}>
                              <Clock3 />
                              <div className="grow">
                                {p.email}
                                <small className="block">
                                  {caps(p.role)} ·{" "}
                                  {p.revoked_at
                                    ? "Revoked"
                                    : expired
                                      ? "Expired"
                                      : "Expires " + day(p.expires_at)}
                                </small>
                              </div>
                              {p.revoked_at || expired ? (
                                <button
                                  disabled={busy}
                                  onClick={() => act("invite", { email: p.email, role: p.role })}
                                >
                                  <RotateCcw />
                                  {expired ? "Renew" : "Restore"}
                                </button>
                              ) : (
                                <button disabled={busy} onClick={() => act("revoke", { email: p.email })}>
                                  Revoke
                                </button>
                              )}
                            </div>
                          );
                        })
                      )}
                    </section>
                  )}
                  {admin && removed.length > 0 && (
                    <section className="box card">
                      <h2>Removed members</h2>
                      {removed.map((p) => (
                        <div className="person row" key={p.id}>
                          <div className="grow">
                            {p.email} · {caps(p.role)}
                          </div>
                          <button disabled={busy} onClick={() => act("reinstate", { user_id: p.id })}>
                            <RotateCcw />
                            Restore
                          </button>
                        </div>
                      ))}
                    </section>
                  )}
                </div>
              ) : (
                <section className="box card">
                  <h2>Case activity</h2>
                  {log.map((a) => (
                    <div className="person row" key={a.id}>
                      <History />
                      <div className="grow">
                        <strong>
                          {a.action === "view"
                            ? (
                                {
                                  index: "Viewed case list",
                                  audit: "Viewed activity",
                                  case: "Viewed case",
                                } as Record<string, string>
                              )[a.entity]
                            : actions[a.action] || a.action}
                        </strong>
                        {a.entity === "invitation"
                          ? " · " + a.entity_id
                          : a.detail.email
                            ? " · " + a.detail.email
                            : ""}
                        {a.detail.role
                          ? " · " + caps(a.detail.role)
                          : a.detail.to
                            ? " · " + caps(a.detail.to)
                            : ""}
                        <small className="block">{a.email}</small>
                      </div>
                      <small className="stamp">
                        {day(a.created_at)}
                        <br />
                        {time.format(new Date(a.created_at))} IST
                      </small>
                    </div>
                  ))}
                  {more && (
                    <button
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          const older = await auditLog(id, log[log.length - 1].id);
                          setLog([...log, ...older]);
                          setMore(older.length === 50);
                        } catch (e) {
                          setError(errorText(e));
                        } finally {
                          setBusy(false);
                        }
                      }}
                    >
                      Load older entries
                    </button>
                  )}
                </section>
              )}
            </>
          ) : fetching ? (
            <div className="loading">
              <LoaderCircle className="spin" />
            </div>
          ) : (
            <button onClick={() => go(group)}>
              <ArrowLeft />
              Back to cases
            </button>
          )}
        </main>
      </div>
      {notice && (
        <div role="status" className="toast">
          <Check />
          {notice}
        </div>
      )}
      {popup && (
        <Modal title={popup.title} close={close}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const v = Object.fromEntries(new FormData(e.currentTarget)) as Values;
              void act(popup.op, popup.values ?? v, popup.caseId ?? id);
            }}
          >
            {popup.op === "create" || popup.op === "edit" ? (
              <>
                <label>
                  Case title
                  <input
                    name="title"
                    required
                    pattern=".*\S.*"
                    maxLength={160}
                    defaultValue={c?.title}
                    placeholder="Enter case title"
                  />
                </label>
                <label>
                  Case type
                  <select name="case_type" defaultValue={c?.case_type || "general"}>
                    {CASE_TYPES.map((t) => (
                      <option key={t.v} value={t.v}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Description <small>(optional)</small>
                  <textarea
                    name="description"
                    rows={4}
                    defaultValue={c?.description}
                    maxLength={5000}
                    placeholder="What are you investigating?"
                  />
                </label>
              </>
            ) : popup.op === "invite" ? (
              <>
                <label>
                  Email address
                  <input required type="email" name="email" placeholder="name@example.com" />
                </label>
                <label>
                  Role
                  <Roles value="viewer" />
                </label>
                <small>
                  Viewers can read the case. Investigators can contribute evidence once imports are enabled.
                  Admins also manage access and case settings.
                </small>
                <p>No email is sent. Share the app link separately. Invitations expire after 7 days.</p>
              </>
            ) : (
              <p>{popup.info}</p>
            )}
            {error && <div role="alert">{error}</div>}
            <div className="row end">
              <button disabled={busy} type="button" onClick={close}>
                Cancel
              </button>
              <button
                className={["delete", "remove"].includes(popup.op) ? "destructive" : "primary"}
                disabled={busy}
              >
                {busy ? (
                  <LoaderCircle className="spin" />
                ) : popup.op === "create" ? (
                  "Create case"
                ) : popup.op === "invite" ? (
                  "Save invitation"
                ) : popup.op === "edit" ? (
                  "Save changes"
                ) : (
                  popup.title
                )}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
