import { unzipSync } from "fflate";
type Obj = Record<string, any>;
export type Options = { version: 1; account: string; title: string; order: string; document: boolean };
export const defaults: Options = { version: 1, account: "", title: "", order: "auto", document: false };
export const maxSize = 50000000;
export const limitMessage = "Over 50 MB. Split the export by chat or account and import each file separately.";
const utf = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const clean = (v: unknown) => String(v ?? "").trim();
const base = (path: string) => path.split(/[\\/]/).pop() || "";
const dateLine =
  /^[\u200e\u200f\ufeff]*\[?(\d{1,4})[./-](\d\d?)[./-](\d{1,4}),?\s+(\d\d?)[:.](\d\d)(?::(\d\d))?\s*([AP])?\.?\s*M?\.?(?:\]\s?|\s*[-\u2013]\s)(.*)$/i;
const tgLine = /^\[(\d{4}-\d\d-\d\d[^\]]*)\]\s*(-?\d+|None|null|unknown)?\s*:\s?(.*)$/i;
// Stable IDs for exports lacking message IDs. The database independently hashes content.
function hash(s: string) {
  let a = 0xdeadbeef,
    b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return String(4294967296 * (2097151 & b) + (a >>> 0));
}
function tgDate(m: Obj) {
  const value = m.date_unixtime || m.date;
  if (typeof value === "number" || /^\d+$/.test(value)) return +value * (+value > 1e11 ? 1 : 1000);
  if (!/^\d{4}-\d\d-\d\d/.test(value)) return NaN;
  return Date.parse(value + (/(?:Z|[+-]\d\d:?\d\d)$/i.test(value) ? "" : "Z"));
}
function textRows(s: string, tg: boolean, order: string) {
  const raw: Obj[] = [];
  const lines = s.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n");
  const monthFirst =
    order === "mdy" || (order === "auto" && lines.some((l) => Number(dateLine.exec(l)?.[2]) > 12));
  for (const l of lines) {
    const m = tg ? tgLine.exec(l) : dateLine.exec(l);
    if (!m) {
      if (raw.length) raw[raw.length - 1].text += "\n" + l;
      else if (l.trim())
        throw Error("Unrecognized first line. Choose a document to preserve unstructured text.");
      continue;
    }
    if (tg) {
      raw.push({ date: m[1], sender_id: /^-?\d+$/.test(m[2]) ? m[2] : null, text: m[3] });
      continue;
    }
    const year = m[1].length === 4;
    let y = year ? +m[1] : +m[3];
    if (y < 100) y += 2000;
    const d = year ? +m[3] : monthFirst ? +m[2] : +m[1],
      mo = year || !monthFirst ? +m[2] : +m[1];
    const h = m[7] ? (+m[4] % 12) + (m[7].toLowerCase() === "p" ? 12 : 0) : +m[4];
    const wall = Date.UTC(y, mo - 1, d, h, +m[5], +(m[6] || 0));
    if (
      mo < 1 ||
      mo > 12 ||
      new Date(wall).getUTCDate() !== d ||
      h > 23 ||
      +m[5] > 59 ||
      +(m[6] || 0) > 59 ||
      (m[7] && (+m[4] < 1 || +m[4] > 12))
    )
      throw Error("Invalid WhatsApp date. Check the date format.");
    const from = /^([^:\n]{1,100}):(?: |$)(.*)$/.exec(m[8]);
    raw.push({ date: new Date(wall - 19800000).toISOString(), from: from?.[1], text: from ? from[2] : m[8] });
  }
  return raw;
}
function documents(text: string) {
  const records: Obj[] = [];
  // Preserve the exact raw text, including line endings, headers and CSV quoting.
  for (let start = 0; start < text.length;) {
    let end = Math.min(text.length, start + 4096);
    if (end < text.length) {
      const line = text.lastIndexOf("\n", end - 1);
      if (line > start + 1024) end = line + 1;
      if (/[\uD800-\uDBFF]/.test(text[end - 1])) end--;
    }
    records.push({ body: text.slice(start, end) });
    start = end;
  }
  return records;
}
export async function parse(file: File, options: Options) {
  if (!file.size) throw Error("This file is empty.");
  if (file.size > maxSize) throw Error(limitMessage);
  const bytes = await file.arrayBuffer();
  const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  const data: Obj[] = [],
    chats = new Map<string, Obj>(),
    seen = new Set<string>();
  let kind = "";
  const result = () => ({
    meta: { kind, name: file.name, size: file.size, sha256, options, total: data.length, chats: chats.size },
    chats: [...chats.values()],
    batch: data,
  });
  function read(b: Uint8Array) {
    try {
      const text = utf.decode(b);
      if (text.includes("\0")) throw Error();
      return text;
    } catch {
      throw Error("Expected UTF-8 text without null characters.");
    }
  }
  if (options.document || /\.csv$/i.test(file.name)) {
    if (!/\.(txt|md|json|csv|log)$/i.test(file.name))
      throw Error("For a report or FIR, select a text, CSV or JSON file.");
    kind = /\.csv$/i.test(file.name) ? "csv" : /\.json$/i.test(file.name) ? "json" : "document";
    data.push(...documents(read(new Uint8Array(bytes))));
    return result();
  }
  let expanded = 0,
    entries = 0;
  const paths = new Set<string>();
  const files = /\.zip$/i.test(file.name)
    ? unzipSync(new Uint8Array(bytes), {
        filter: (f) => {
          if (++entries > 60000) throw Error("Too many ZIP entries. Split this export.");
          if (
            !/\.(txt|json)$/i.test(f.name) ||
            /(^|\/)(__MACOSX|\.|photos\/|media\/|files\/|video_files\/|stickers\/)/i.test(f.name)
          )
            return false;
          if (paths.has(f.name) || f.name.includes("\\"))
            throw Error("Ambiguous ZIP paths. Re-export chats separately.");
          paths.add(f.name);
          if ((expanded += f.originalSize) > 150000000)
            throw Error("Expanded text exceeds 150 MB. Split the ZIP.");
          return true;
        },
      })
    : { [file.name]: new Uint8Array(bytes) };
  const keys = Object.keys(files).sort();
  const names = new Set(keys.map((k) => k.toLowerCase()));
  function add(tg: boolean, a: string, c: string, name: string, type: string, rows?: Obj[]) {
    const platform = tg ? "telegram_export" : "whatsapp_export";
    if (kind && kind !== platform) throw Error("Import Telegram and WhatsApp separately.");
    kind = platform;
    if (!a || a.includes(":") || a.length > 100)
      throw Error("Enter a stable account label without a colon. Use the same label for later exports.");
    if (!c || c.length > 140) throw Error("Enter a unique chat name for this file.");
    const key = a + ":" + c;
    if (rows && seen.has(key)) throw Error("Duplicate chat folders. Split overlapping exports.");
    if (!chats.has(key) || rows)
      chats.set(key, {
        a,
        c,
        name: name || "Chat " + c,
        kind: /channel/i.test(type) ? "channel" : /group|^chat$/i.test(type) ? "group" : "personal",
      });
    if (!rows) return;
    seen.add(key);
    const occurrences = new Map<string, number>();
    const start = data.length;
    let asc = true,
      desc = true;
    rows.forEach((m, idx) => {
      const ms = tgDate(m);
      if (!Number.isFinite(new Date(ms).getTime()))
        throw Error("Invalid timestamp at source index " + idx + ". No rows skipped.");
      const ts = new Date(ms).toISOString();
      const display = clean(m.from ?? m.actor) || null;
      const sender = clean(m.sender_id ?? m.from_id ?? m.actor_id) || display;
      const body = Array.isArray(m.text)
        ? m.text.map((v: any) => (typeof v === "string" ? v : (v?.text ?? ""))).join("")
        : String(m.text ?? m.action ?? "");
      if (body.includes("\0")) throw Error("Text contains a null character at index " + idx);
      const path = clean(m.file_name ?? m.filename ?? m.file ?? m.photo);
      const filename = tg
        ? path && !path.startsWith("(")
          ? base(path)
          : null
        : /^\u200e?([^\n/\\]+\.\w{2,8}) \(file attached\)/i.exec(body)?.[1] ||
          /<attached:\s*([^>\n]+)>/i.exec(body)?.[1] ||
          null;
      const media =
        m.media_type ||
        (m.photo
          ? "photo"
          : filename
            ? /\.(png|jpe?g|heic)$/i.test(filename)
              ? "photo"
              : /\.mp4$/i.test(filename)
                ? "video"
                : /\.(mp3|opus)$/i.test(filename)
                  ? "audio"
                  : "document"
            : m.has_media || m.file || /media omitted|image omitted|video omitted/i.test(body)
              ? "media"
              : null);
      let mid = clean(m.id);
      if (!mid) {
        const k = hash(JSON.stringify([ts, sender, body, filename]));
        const n = occurrences.get(k) || 0;
        occurrences.set(k, n + 1);
        mid = hash(k + "|" + n);
      }
      if (
        !/^-?\d{1,19}$/.test(mid) ||
        (typeof m.id === "number" && !Number.isSafeInteger(m.id)) ||
        BigInt(mid) > 9223372036854775807n ||
        BigInt(mid) < -9223372036854775808n
      )
        throw Error("Invalid message ID at index " + idx);
      if (idx) {
        asc = asc && ts >= data[data.length - 1].ts;
        desc = desc && ts <= data[data.length - 1].ts;
      }
      data.push({ a, c, idx, mid, ts, sender, display, body, filename, media, views: m.views ?? null });
    });
    if (!asc && !desc) for (let i = start; i < data.length; i++) data[i].certain = false;
  }
  for (const path of keys) {
    const leaf = base(path).toLowerCase();
    if (leaf.endsWith(".txt") && names.has(path.toLowerCase().replace(/\.txt$/, ".json"))) continue;
    if (keys.length > 1 && leaf.endsWith(".json") && !/^(messages|dialogs|result)\.json$/.test(leaf)) continue;
    const text = read(files[path]).replace(/^\ufeff/, "");
    delete files[path];
    const folder = /(?:^|\/)(group|personal|channel)_(-?\d+)(?:_([^/]*))?\/messages\./i.exec(path);
    let a = /(?:^|\/)account_([^/]+)\//i.exec(path)?.[1] || options.account.trim();
    const tg = (o: Obj, rows?: Obj[]) =>
      add(
        true,
        a,
        clean(o.id ?? folder?.[2]) || (options.title ? hash(options.title) : ""),
        clean(o.name ?? o.title ?? folder?.[3]) || options.title,
        o.type || folder?.[1] || "",
        rows,
      );
    if (leaf.endsWith(".json")) {
      let root;
      try {
        root = JSON.parse(text);
      } catch {
        throw Error("Broken JSON. Choose a complete export.");
      }
      a = clean(root?.personal_information?.user_id) || a;
      if (leaf === "dialogs.json") {
        for (const d of root.dialogs ?? root) tg(d);
      } else if (Array.isArray(root)) tg({}, root);
      else if (Array.isArray(root?.messages)) tg(root.chat ?? root, root.messages);
      else if (root?.chats) {
        for (const set of [root.chats, root.left_chats ?? []])
          for (const chat of set.list ?? set) {
            if (!Array.isArray(chat.messages)) throw Error("Missing messages array");
            tg(chat, chat.messages);
          }
      } else throw Error("Choose a Telegram export, or switch to Document for other JSON.");
    } else if (leaf.endsWith(".txt")) {
      const first = text.trimStart().split("\n", 1)[0];
      if (folder || tgLine.test(first)) tg({}, textRows(text, true, options.order));
      else if (dateLine.test(first)) {
        const title =
          options.title ||
          (/^_?chat.txt$/i.test(leaf) ? file.name : base(path))
            .replace(/\.(zip|txt)$/i, "")
            .replace(/^WhatsApp Chat (with )?/i, "");
        if (/^_?chat$/i.test(title) || !title)
          throw Error("Enter a unique chat name for this WhatsApp export.");
        const rows = textRows(text, false, options.order);
        add(
          false,
          a,
          hash(title),
          title,
          new Set(rows.map((m) => m.from).filter(Boolean)).size > 2 ? "group" : "personal",
          rows,
        );
      }
    }
  }
  if (!chats.size) throw Error("No chats found. For a report or FIR, choose Document.");
  return result();
}
export function chunk(list: Obj[], offset: number) {
  let end = offset,
    size = 0;
  const enc = new TextEncoder();
  while (end < list.length && end - offset < 2000) {
    const n = enc.encode(JSON.stringify(list[end])).length + 1;
    if (n > 1400000) throw Error("An individual record exceeds 1.4 MB. Split the source.");
    if (n + size > 1400000) break;
    size += n;
    end++;
  }
  return list.slice(offset, end);
}
