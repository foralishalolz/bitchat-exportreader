import { parse, defaults } from "../lab/parse";
type Row = Record<string, any>;
const norm = (s: string) => (s || "").toLocaleLowerCase();
const compare = (a: Row, b: Row) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : a.idx - b.idx || a.seq - b.seq);
const label = (m: Row) => JSON.stringify([m.sender, m.account]);
const ist = (ts: string) => new Date(Date.parse(ts) + 19800000).toISOString();
export class Archive {
  private files = new Map<string, string>();
  private threads = new Map<string, { info: Row; rows: Row[] }>();
  private messages = new Map<string, Row>();
  private pins = new Set<string>();
  private cached?: { key: string; rows: Row[] };
  async add(file: File, account: string, order: string) {
    const title = file.name
      .replace(/\.(txt|zip|json)$/i, "")
      .replace(/^WhatsApp Chat (with )?/i, "")
      .slice(0, 128);
    const fallbackTitle =
      /^_?chat$/i.test(title) || !title
        ? "WhatsApp chat " + (this.files.size + 1)
        : /\.(json|txt)$/i.test(file.name)
          ? title
          : "";
    const { meta, chats, batch } = await parse(file, {
      ...defaults,
      order,
      account: account || "File " + (this.files.size + 1),
      title: fallbackTitle,
    });
    if (!batch.length || !chats.length) throw Error("No readable messages found.");
    if (this.files.has(meta.sha256)) return { duplicate: true };
    const source = this.files.size + 1;
    const prefix = meta.kind.startsWith("instagram")
      ? "ig:"
      : meta.kind.startsWith("telegram")
        ? "tg:"
        : "wa:";
    const rowKey = (r: Row) => source + ":" + r.a + ":" + r.c;
    const store = new Map<string, { info: Row; rows: Row[] }>();
    for (const t of chats)
      store.set(rowKey(t), {
        info: {
          id: rowKey(t),
          account: prefix + t.a,
          kind: t.kind,
          name: t.name,
          file: file.name,
          sha256: meta.sha256,
        },
        rows: [],
      });
    let seq = this.messages.size;
    for (const m of batch) {
      m.folder = rowKey(m);
      m.seq = ++seq;
      m.ref = "M" + seq;
      m.account = prefix + m.a;
      m.certain = m.certain !== false;
      store.get(m.folder)!.rows.push(m);
    }
    for (const [key, { info, rows }] of store) {
      rows.sort(compare);
      const last = rows.at(-1);
      const seen = new Map<string, Row>();
      for (const m of rows) {
        const old = seen.get(m.mid);
        if (old) {
          old.version = true;
          m.version = true;
        }
        seen.set(m.mid, m);
      }
      Object.assign(info, {
        qty: rows.length,
        total: rows.length,
        first: rows[0]?.ts,
        last: last?.ts,
        last_ts: last?.ts,
        preview: (last?.body || last?.filename || "").slice(0, 100),
      });
      this.threads.set(key, { info, rows });
    }
    for (const m of batch) this.messages.set(m.ref, m);
    this.files.set(meta.sha256, file.name);
    this.cached = undefined;
    const first = [...store.values()].find((t) => t.rows.length)?.rows.at(-1);
    return {
      added: batch.length,
      files: this.files.size,
      total: this.messages.size,
      chats: this.threads.size,
      ref: chats.length === 1 ? first?.ref : null,
    };
  }
  handle(op: string, p: Row): Row {
    const q = norm(p.q?.trim()),
      skip = p.offset || 0;
    if (op === "catalog") {
      const list = [...this.threads.values()]
        .filter(
          ({ info: t, rows }) =>
            (!p.platform || t.account.startsWith(p.platform + ":")) &&
            (!q || norm(t.name + " " + t.account + " " + t.file).includes(q)) &&
            (!p.sender || (p.account === t.account && rows.some((m) => m.sender === p.sender))),
        )
        .map((t) => t.info)
        .sort((a, b) =>
          p.sort === "name"
            ? a.name.localeCompare(b.name)
            : p.sort === "size"
              ? b.qty - a.qty
              : (b.last || "").localeCompare(a.last || ""),
        );
      return { rows: list.slice(skip, skip + 50), count: list.length };
    }
    if (op === "find") {
      const list: Row[] = [];
      for (const m of this.messages.values()) {
        if (p.pins && !this.pins.has(m.ref)) continue;
        if (q && !norm(m.body).includes(q)) continue;
        list.push(m);
      }
      list.sort((a, b) => (p.sort === "recent" ? compare(b, a) : compare(a, b)));
      const rows = list.slice(skip, skip + 40).map((m) => {
        const start = q ? Math.max(0, norm(m.body).indexOf(q) - 65) : 0;
        return {
          ref: m.ref,
          name: this.threads.get(m.folder)!.info.name,
          ts: m.ts,
          mid: m.mid,
          display: m.display,
          sender: m.sender,
          filename: m.filename,
          media: m.media,
          body: (start ? "…" : "") + m.body.slice(start, start + 420),
        };
      });
      return { count: list.length, rows };
    }
    const ref = this.messages.get(p.ref);
    if (op === "pin") {
      if (!ref) throw Error("Message unavailable");
      if (this.pins.has(p.ref)) this.pins.delete(p.ref);
      else this.pins.add(p.ref);
      this.cached = undefined;
      return { pinned: this.pins.has(p.ref) };
    }
    if (op === "item" && ref) {
      const info = this.threads.get(ref.folder)!.info;
      return {
        item: { ...ref, name: info.name },
        origin: ref,
        file: info.file,
        sha256: info.sha256,
        history: [],
      };
    }
    const ids: string[] = p.folders?.length ? p.folders : [ref?.folder];
    if (!ids.length || ids.length > 12 || ids.some((k) => !this.threads.has(k)))
      throw Error("Choose an open conversation.");
    const chats = ids.map((k) => this.threads.get(k)!.info);
    const total = chats.reduce((a, c) => a + c.qty, 0);
    const key = JSON.stringify([ids, q, p.partial, p.sender, p.account, p.kind]);
    if (!this.cached || this.cached.key !== key) {
      const rows = ids
        .flatMap((k) => this.threads.get(k)!.rows)
        .filter((m) => {
          if (p.sender && (m.sender !== p.sender || m.account !== p.account)) return false;
          if (
            (p.kind === "media" && !m.media) ||
            (p.kind === "versions" && !m.version) ||
            (p.kind === "pinned" && !this.pins.has(m.ref)) ||
            (p.kind === "unknown" && m.sender)
          )
            return false;
          if (!q) return true;
          const body = norm(m.body);
          return p.partial ? body.includes(q) : q.split(/\s+/).every((word: string) => body.includes(word));
        });
      if (ids.length > 1) rows.sort(compare);
      this.cached = { key, rows };
    }
    const rows = this.cached.rows;
    if (op === "analysis") return analyze(rows, skip);
    if (op !== "thread") throw Error("Unavailable in local reading mode.");
    let at = ref ? rows.indexOf(ref) : -1;
    if (p.position === "day") {
      at = rows.findIndex((m) => m.ts >= new Date(p.day + "T00:00:00+05:30").toISOString());
      if (at < 0) at = rows.length;
    }
    const start =
      p.position === "last"
        ? Math.max(0, rows.length - 40)
        : p.position === "first"
          ? 0
          : p.position === "around"
            ? Math.max(0, at - 18)
            : p.position === "after"
              ? at + 1
              : p.position === "before"
                ? Math.max(0, at - 40)
                : at;
    const end = p.position === "before" ? at : p.position === "around" ? at + 22 : start + 40;
    return {
      chats,
      total,
      count: rows.length,
      older: start > 0,
      newer: end < rows.length,
      rows: rows.slice(start, end).map((m) => ({
        ref: m.ref,
        mid: m.mid,
        idx: m.idx,
        ts: m.ts,
        sender: m.sender,
        display: m.display,
        folder: m.folder,
        account: m.account,
        media: m.media,
        filename: m.filename,
        certain: m.certain,
        body: m.body.slice(0, 6000),
        long: m.body.length > 6000,
        pinned: this.pins.has(m.ref),
      })),
    };
  }
}
function analyze(rows: Row[], skip: number) {
  const days = new Set<string>(),
    people = new Map<string, Row>(),
    phrases = new Map<string, { phrase: string; qty: number; folders: Set<string> }>();
  const gaps: Row[] = [],
    hours = Array.from({ length: 24 }, (_, hr) => ({ hr, qty: 0 }));
  let prior = "",
    unknown = 0,
    uncertain = 0,
    media = 0,
    versions = 0;
  for (const m of rows) {
    const t = ist(m.ts);
    days.add(t.slice(0, 10));
    hours[Number(t.slice(11, 13))].qty++;
    if (m.media) media++;
    if (!m.certain) uncertain++;
    if (m.version) versions++;
    if (!m.sender) unknown++;
    else {
      const k = label(m),
        person = people.get(k) || { sender: m.sender, account: m.account, display: m.display, qty: 0 };
      person.qty++;
      people.set(k, person);
    }
    const gap = Date.parse(m.ts) - Date.parse(prior);
    if (gap > 86400000) gaps.push({ ref: m.ref, ts: m.ts, prior, gap });
    prior = m.ts;
    if (m.body.length >= 8 && m.body.length <= 160) {
      const phrase = norm(m.body.trim());
      if (phrase.length < 8) continue;
      const seen = phrases.get(phrase) || { phrase, qty: 0, folders: new Set<string>() };
      seen.qty++;
      seen.folders.add(m.folder);
      phrases.set(phrase, seen);
    }
  }
  return {
    total: rows.length,
    days: days.size,
    hours,
    unknown,
    media,
    versions,
    uncertain,
    gaps: gaps.sort((a, b) => b.gap - a.gap).slice(0, 8),
    peopleCount: people.size,
    people: [...people.values()].sort((a, b) => b.qty - a.qty).slice(skip, skip + 40),
    repeats: [...phrases.values()]
      .filter((p) => p.qty > 1)
      .sort((a, b) => b.qty - a.qty)
      .slice(0, 10)
      .map((p) => ({ phrase: p.phrase, qty: p.qty, chats: p.folders.size })),
  };
}
