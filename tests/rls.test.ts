import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { vector } from "@electric-sql/pglite/vector";
import { readFileSync, readdirSync } from "node:fs";
import { beforeAll, afterAll, describe, expect, it } from "vitest";

const [admin, investigator, viewer, outsider, unverified] = [1, 2, 3, 4, 5].map(
  (n) => String(n).repeat(8) + "-1111-4111-8111-111111111111",
);
let db: PGlite, id: string;
async function as(user: string | null, sql: string, args: unknown[] = []) {
  await db.exec("set role " + (user ? "authenticated" : "anon"));
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user ?? ""]);
  try {
    return (await db.query<any>(sql, args)).rows;
  } finally {
    await db.exec("reset role");
  }
}
async function call(user: string | null, op: string, args = {}, cid: string | null = id) {
  return (
    await as(user, "select public.case_workspace($1,$2,$3) as result", [op, cid, JSON.stringify(args)])
  )[0].result;
}
beforeAll(async () => {
  db = new PGlite({ extensions: { vector, pg_trgm } });
  await db.exec(readFileSync("tests/supabase-shim.sql", "utf8"));
  for (const path of readdirSync("supabase/migrations").sort())
    await db.exec("begin;\n" + readFileSync("supabase/migrations/" + path, "utf8") + "\ncommit;");
  for (const u of [admin, investigator, viewer, outsider, unverified]) {
    await db.query("insert into auth.users values($1,$2,$3)", [
      u,
      u[0] + "@example.test",
      u === unverified ? null : new Date(),
    ]);
  }
  id = (await call(admin, "create", { title: "Test case" }, null)).id;
}, 120000);
afterAll(async () => db.close());
describe.sequential("Case access", () => {
  it("isolates anonymous, unconfirmed and non-member users", async () => {
    await expect(call(null, "list")).rejects.toThrow();
    await expect(call(unverified, "list")).rejects.toThrow(/Verify/);
    expect(await call(outsider, "list")).toEqual([]);
    await expect(call(outsider, "view")).rejects.toThrow(/unavailable/);
    await expect(call(outsider, "invite", { email: "4@example.test", role: "admin" })).rejects.toThrow();
    expect((await call(admin, "view")).case.role).toBe("admin");
  });
  it("enables RLS on every application table", async () => {
    const tables = (
      await db.query<any>(
        "select tablename,rowsecurity from pg_tables where schemaname in ('public','casefile_private')",
      )
    ).rows;
    expect(tables.length).toBeGreaterThanOrEqual(29);
    for (const t of tables) expect(t.rowsecurity, t.tablename).toBe(true);
    await expect(as(admin, "select * from casefile_private.ai_provider_keys")).rejects.toThrow();
  });
  it("grants verified invitations exactly once and preserves roles", async () => {
    for (const [user, role] of [
      [investigator, "investigator"],
      [viewer, "viewer"],
    ]) {
      await call(admin, "invite", { email: user[0] + "@EXAMPLE.test", role });
      expect((await call(user, "list"))[0].role).toBe(role);
      expect((await call(user, "list")).length).toBe(1);
      expect((await call(user, "view")).invitations).toHaveLength(0);
      for (const op of ["delete", "edit", "invite", "role", "remove", "reinstate", "status", "revoke"]) {
        await expect(call(user, op, { user_id: admin, role: "viewer" })).rejects.toThrow(/denied/);
      }
    }
    expect((await call(admin, "view")).people).toHaveLength(3);
  });
  it("blocks self-removal and allows reversible admin actions", async () => {
    await expect(call(admin, "remove", { user_id: admin })).rejects.toThrow(/own/);
    await call(admin, "role", { user_id: viewer, role: "investigator" });
    expect((await call(viewer, "view")).case.role).toBe("investigator");
    await call(admin, "remove", { user_id: viewer });
    expect(await call(viewer, "list")).toEqual([]);
    await expect(call(viewer, "activity")).rejects.toThrow();
    await call(admin, "reinstate", { user_id: viewer });
    expect((await call(viewer, "list")).length).toBe(1);
    await call(admin, "invite", { email: "4@example.test", role: "admin" });
    await call(admin, "revoke", { email: "4@example.test" });
    expect(await call(outsider, "list")).toEqual([]);
  });
  it("edits case details, archives, trashes and restores without losing the team", async () => {
    await call(admin, "edit", { title: "Changed", description: "notes", case_type: "crime" });
    await call(admin, "status", { status: "archived" });
    await call(admin, "delete");
    expect(await call(investigator, "list")).toEqual([]);
    expect((await call(admin, "list"))[0].deleted_at).toBeTruthy();
    await call(admin, "restore");
    const r = await call(investigator, "view");
    expect(r.case).toMatchObject({ title: "Changed", case_type: "crime", status: "archived" });
    expect(r.people).toHaveLength(3);
  });
  it("returns zero rows to a second account even with known IDs", async () => {
    for (const t of ["cases", "case_members", "case_invites", "audit_log"]) {
      const col = t === "cases" ? "id" : "case_id";
      const sql = "select " + col + " from public." + t + " where " + col + "=$1";
      expect((await as(admin, sql, [id])).length).toBeGreaterThan(0);
      expect((await as(outsider, sql, [id])).length).toBe(0);
    }
  });
  it("records real actors and forbids direct reads or audit tampering", async () => {
    const history = await call(admin, "activity");
    expect(history.some((e: any) => e.actor === admin && e.action === "restore")).toBe(true);
    expect(history.some((e: any) => e.actor === viewer && e.action === "view")).toBe(true);
    for (const sql of [
      "delete from public.case_members",
      "update public.cases set title='test'",
      "insert into public.audit_log default values",
      "select title from public.cases",
      "select email from public.case_invites",
      "update public.messages set text=''",
    ]) {
      await expect(as(admin, sql)).rejects.toThrow(/permission denied/);
    }
    await expect(db.exec("delete from public.audit_log")).rejects.toThrow(/immutable/);
  });
  it("keeps storage private and denies browser uploads", async () => {
    expect((await db.query("select public,file_size_limit from storage.buckets")).rows[0]).toEqual({
      public: false,
      file_size_limit: 50000000,
    });
    await expect(
      as(admin, "insert into storage.objects(bucket_id,name) values('case-files','x')"),
    ).rejects.toThrow();
  });
});

import { parse, defaults, chunk } from "../src/lab/parse";
import { zipSync, strToU8 } from "fflate";
async function lab(user: string, op: string, p: any = {}, name = "ingest") {
  return (await as(user, "select public.case_" + name + "($1,$2,$3) result", [id, op, JSON.stringify(p)]))[0]
    .result;
}
it("rejects viewer and outsider imports and preserves repeated, edited and out-of-order messages", async () => {
  await call(admin, "status", { status: "open" });
  await call(admin, "role", { user_id: viewer, role: "viewer" });
  const m = { id: 1, date: 1700000000, sender_id: 55, text: "test uniqueledger" };
  const f = new File(
    [
      JSON.stringify({
        id: 6,
        name: "Two",
        messages: [m, { ...m, text: "edit" }, m, { ...m, id: 2, date: 1600000000, text: "first" }],
      }),
    ],
    "result.json",
  );
  const data = await parse(f, { ...defaults, account: "alpha" });
  expect(data.batch.map((r) => r.idx)).toEqual([0, 1, 2, 3]);
  await expect(lab(viewer, "begin", data.meta)).rejects.toThrow();
  await expect(lab(outsider, "list")).rejects.toThrow();
  const job = (await lab(investigator, "begin", data.meta)).id;
  const send = (offset: number, rows: any[]) => lab(admin, "batch", { job, offset, rows });
  await lab(admin, "chats", { job, offset: 0, rows: data.chats });
  await expect(send(2, data.batch.slice(2))).rejects.toThrow();
  await send(0, data.batch.slice(0, 2));
  expect((await send(0, data.batch.slice(0, 2))).done).toBe(2);
  await lab(admin, "pause", { job });
  expect((await send(2, data.batch.slice(2))).status).toBe("paused");
  await expect(lab(admin, "resume", { job, sha256: "wrong" })).rejects.toThrow();
  await lab(admin, "resume", { job, sha256: data.meta.sha256 });
  expect(await send(2, data.batch.slice(2))).toMatchObject({ done: 4, added: 3, status: "done" });
  expect((await lab(admin, "begin", data.meta)).status).toBe("done");
  expect((await lab(viewer, "list")).messages).toBe(3);
  expect(await as(outsider, "select case_id from public.messages")).toEqual([]);
});
it("accepts FIR document segments and preserves original line breaks", async () => {
  const body = "FIR\r\n" + "a".repeat(6100);
  const d = await parse(new File([body], "report.txt"), { ...defaults, document: true });
  expect(d.batch.map((r) => r.body).join("")).toBe(body);
  const job = (await lab(admin, "begin", d.meta)).id;
  expect((await lab(admin, "batch", { job, offset: 0, rows: d.batch })).added).toBe(2);
});
it("preserves Android and iOS times, repeated lines and attachment metadata", async () => {
  const line = "13/02/25, 01:03 - T: same\n";
  const d = await parse(
    new File([line + line + "13/02/25, 02:04 - T: a.jpg (file attached)\ncaption"], "test.txt"),
    { ...defaults, account: "a" },
  );
  expect(d.batch[0].ts).toBe("2025-02-12T19:33:00.000Z");
  expect(d.batch[0].mid).not.toBe(d.batch[1].mid);
  expect(d.batch[2].filename).toBe("a.jpg");
  const ios = await parse(new File(["[12/25/2024, 8:02:04 PM] Person: file"], "Log.txt"), {
    ...defaults,
    account: "b",
  });
  expect(ios.batch[0].ts).toBe("2024-12-25T14:32:04.000Z");
  await expect(parse({ size: 50000001 } as File, defaults)).rejects.toThrow(/Split/);
});
it.runIf(process.env.SCALE === "1")(
  "imports two generated archives and replays every row",
  async () => {
    const before = await lab(admin, "list");
    for (const [chats, total] of [
      [980, 143490],
      [229, 19418],
    ]) {
      const files: Record<string, Uint8Array> = {};
      for (let k = 0; k < chats; k++) {
        const messages = Array.from(
          { length: Math.floor(total / chats) + (k < total % chats ? 1 : 0) },
          (_, i) => ({
            id: i + 1,
            date: 1700000000 - i * 900,
            sender_id: 50 + (i % 11),
            text: "Synthetic ledger entry " + i + " for shipment " + k + " on account " + chats,
          }),
        );
        const folder = "account_" + chats + "/group_" + k + "_room/";
        files[folder + "messages.json"] = strToU8(
          JSON.stringify({ chat: { id: k, type: "group", name: "Room " + k }, messages }),
        );
        files[folder + "messages.txt"] = strToU8("[2024-01-01] 1: secondary copy");
      }
      const data = await parse(new File([zipSync(files, { level: 1 })], "synthetic.zip"), defaults);
      for (const replay of [false, true]) {
        const header = replay ? { ...data.meta, sha256: (chats === 980 ? "a" : "b").repeat(64) } : data.meta;
        let j = await lab(admin, "begin", header);
        while (j.status === "running") {
          const reg = j.registered < j.chats,
            offset = reg ? j.registered : j.done;
          j = await lab(admin, reg ? "chats" : "batch", {
            job: j.id,
            offset,
            rows: chunk(reg ? data.chats : data.batch, offset),
          });
        }
        console.log({ chats, total, replay, added: j.added });
        expect(j.added).toBe(replay ? 0 : total);
        expect((await lab(admin, "begin", header)).status).toBe("done");
      }
    }
    const after = await lab(admin, "list");
    expect(after.messages - before.messages).toBe(162908);
    expect(after.chats - before.chats).toBe(1209);
    console.log(
      (
        await db.query(
          "select pg_database_size(current_database()) as bytes,(select count(*) from public.embeddings) as vectors,(select count(*) from storage.objects) as media",
        )
      ).rows,
    );
  },
  600000,
);
it("finds original messages, jumps to chronology, appends reviews and undoes triage", async () => {
  const r = (op: string, p: any = {}, u = admin) => lab(u, op, p, "review");
  const hits = await r("find", { q: "uniqueledger", sort: "recent" });
  expect((await r("find", { q: "FIR", partial: true })).count).toBe(2);
  const hit = hits.rows.find((m: any) => m.name === "Two");
  expect(hit.mid).toBe("1");
  await expect(lab(outsider, "message", { ref: hit.ref }, "copy")).rejects.toThrow();
  expect((await lab(viewer, "message", { ref: hit.ref }, "copy")).text).toBe("test uniqueledger");
  expect(
    (await call(admin, "activity")).some((r: any) => r.action === "reader_copy" && r.actor === viewer),
  ).toBe(true);
  const item = await r("item", { ref: hit.ref });
  expect(item.context.map((m: any) => m.idx)).toEqual([3, 0, 1]);
  expect((await r("find", { q: "FIR" })).count).toBe(1);
  const review = { ref: hit.ref, note: "Review", label: "payment", pinned: true, verdict: "disputed" };
  await expect(r("annotate", review, viewer)).rejects.toThrow();
  await expect(r("find", { q: "ledger" }, outsider)).rejects.toThrow();
  await r("annotate", review);
  await expect(r("annotate", review)).rejects.toThrow(/Another/);
  expect((await r("find", { pins: true })).count).toBe(1);
  const folder = item.item.folder;
  await r("organize", { folder, status: "trash" });
  expect((await r("find", { folder })).count).toBe(0);
  await r("organize", { folder, status: "active", category: "Payments" });
  expect((await r("find", { folder })).count).toBe(3);
  expect((await r("item", { ref: hit.ref })).item.body).toBe("test uniqueledger");
  expect((await r("folders")).rows.length).toBeGreaterThan(1);
  await r("links");
}, 30000);
it("authorizes only the edge role, checkpoints a single unit, validates citations and reuses the answer", async () => {
  const ask = (op: string, p: any = {}, u = admin) => lab(u, op, p, "assist");
  const backend = async (op: string, p: any = {}) => {
    await db.exec("set role service_role");
    try {
      return (
        await db.query<any>("select public.case_dispatch($1,$2,$3,$4) as result", [
          admin,
          id,
          op,
          JSON.stringify(p),
        ])
      ).rows[0].result;
    } finally {
      await db.exec("reset role");
    }
  };
  await expect(as(admin, "select public.case_dispatch($1,$2,'claim','{}')", [admin, id])).rejects.toThrow();
  await expect(ask("feed", {}, outsider)).rejects.toThrow();
  await expect(ask("enqueue", { question: "Summarize" }, viewer)).rejects.toThrow();
  const key = "test-only-placeholder-1234";
  expect(await backend("key", { model: "gpt-4.1-mini", key })).toEqual({ last4: "1234" });
  const prompt = { question: "Check statement", q: "uniqueledger" };
  const queued = await ask("enqueue", prompt);
  await ask("pause", { id: queued.id });
  expect((await ask("feed")).next).toBeNull();
  await ask("resume", { id: queued.id });
  const claim = await backend("claim", { id: queued.id });
  expect(claim.key).toBe(key);
  expect(claim.input.evidence).toHaveLength(1);
  expect(await backend("claim", { id: queued.id })).toEqual({});
  const ref = claim.input.evidence[0].ref;
  const output = { answer: "Review needed", citations: [ref] };
  const result = {
    id: queued.id,
    output,
    tokens_in: 50,
    tokens_out: 20,
    cost: 0.0002,
    payload: { test: true },
  };
  await expect(
    backend("finish", { ...result, output: { ...output, citations: ["M99999999"] } }),
  ).rejects.toThrow(/citation/);
  const audit = await backend("finish", result);
  expect((await ask("audit", { id: audit.id })).cited_pks.map(String)).toEqual([ref.slice(1)]);
  expect((await ask("enqueue", prompt)).repeat).toBe(true);
  const feed = await ask("feed");
  expect(feed.pending).toBe(0);
  expect(JSON.stringify(feed)).not.toContain(key);
  expect(feed.jobs[0].result).toEqual(output);
  const j = await ask("enqueue", { ...prompt, question: "Other question", parent: queued.id });
  await ask("cancel", { id: j.id });
  expect((await ask("feed")).pending).toBe(0);
  await ask("publish", { id: audit.id, as: "hypothesis" });
  await ask("publish", { id: audit.id, as: "brief" });
  expect(await ask("board", {}, viewer)).toHaveLength(2);
  await expect(ask("board", {}, outsider)).rejects.toThrow();
  await ask("decide", { id: audit.id, status: "inconclusive", previous: "open" });
  await expect(ask("decide", { id: audit.id, status: "supported", previous: "open" })).rejects.toThrow();
  await expect(ask("enqueue", { question: "Review", refs: [ref, ref] })).rejects.toThrow(/distinct/);
  await expect(ask("enqueue", { question: "Review", refs: [ref, "M999999999"] })).rejects.toThrow(
    /unavailable/,
  );
  const explicit = await ask("enqueue", { question: "Review", refs: [ref], parent: queued.id });
  expect((await backend("claim", { id: explicit.id })).input.evidence.map((e: any) => e.ref)).toEqual([ref]);
  await backend("finish", { ...result, id: explicit.id });
  await backend("disconnect");
  expect((await ask("feed")).last4).toBeNull();
});
it("passes the portable rollback proof for hosted projects", async () => {
  await db.exec(readFileSync("tests/hosted-workflow.sql", "utf8"));
});

it("reads multipart Instagram JSON, preserves versions, scopes review and scrolls mixed chats both ways", async () => {
  const pack = (first: number, length: number) =>
    strToU8(
      JSON.stringify({
        title: "Thread",
        thread_path: "inbox/thread_1",
        participants: [{ name: "A" }, { name: "B" }],
        messages: Array.from({ length }, (_, i) => ({
          sender_name: i % 2 ? "A" : "B",
          timestamp_ms: 1700000000000 - Math.floor((first + i) / 6) * 1000,
          content: "event " + (first + i),
        })),
      }),
    );
  const files = {
    "messages/inbox/thread_1/message_2.json": pack(60, 61),
    "messages/inbox/thread_1/message_1.json": pack(0, 60),
    "messages/inbox/thread_1/photos/1.png": new Uint8Array(20),
  };
  const f = new File([zipSync(files)], "instagram.zip");
  const parsed = await parse(f, { ...defaults, account: "alpha" });
  expect(parsed.meta).toMatchObject({ kind: "instagram_export", chats: 1, total: 121 });
  expect(parsed.batch[60]).toMatchObject({ idx: 60, part_index: 0, body: "event 60" });
  const j = await lab(admin, "begin", parsed.meta);
  await lab(admin, "chats", { job: j.id, rows: parsed.chats, offset: 0 });
  const send = { job: j.id, rows: parsed.batch, offset: 0 };
  expect((await lab(admin, "batch", send)).added).toBe(121);
  expect((await lab(admin, "batch", send)).added).toBe(121);
  const read = (op: string, p: any = {}, u = viewer) => lab(u, op, p, "reader");
  const cat = await read("catalog", { platform: "ig" });
  expect(cat.rows[0]).toMatchObject({ qty: 121, name: "Thread", account: "ig:alpha" });
  const folders = [cat.rows[0].id, (await read("catalog", { q: "Two" })).rows[0].id];
  const walk = async (next: boolean) => {
    let rows: any[] = [],
      page = await read("thread", { folders, position: next ? "first" : "last" });
    for (let n = 0; n < 6; n++) {
      rows = next ? [...rows, ...page.rows] : [...page.rows, ...rows];
      if (!(next ? page.newer : page.older)) break;
      page = await read("thread", {
        folders,
        position: next ? "after" : "before",
        ref: next ? rows.at(-1).ref : rows[0].ref,
      });
    }
    return rows;
  };
  const rows = await walk(true);
  expect(rows).toHaveLength(124);
  expect(new Set(rows.map((m) => m.ref)).size).toBe(124);
  expect((await walk(false)).map((m) => m.ref)).toEqual(rows.map((m) => m.ref));
  expect(rows.every((m, i) => !i || Date.parse(m.ts) >= Date.parse(rows[i - 1].ts))).toBe(true);
  const ref = rows[65].ref;
  const alias = { ref, alias: "Verified by source" };
  await expect(read("alias", alias)).rejects.toThrow();
  await expect(read("alias", alias, outsider)).rejects.toThrow();
  await read("alias", alias, investigator);
  await expect(read("alias", { ...alias, alias: "Race" }, admin)).rejects.toThrow(/changed/);
  expect((await read("thread", { position: "around", folders, ref })).rows[18].alias).toBe(alias.alias);
  expect((await lab(viewer, "list", { q: alias.alias }, "desk")).rows[0].investigator_alias).toBe(
    alias.alias,
  );
  const original = await lab(admin, "item", { ref }, "review");
  expect(original.origin.part).toContain("message_");
  expect(original.item.display).not.toBe(alias.alias);
  await read("alias", { ref, alias: "", previous: alias.alias }, admin);
  expect((await read("thread", { position: "around", folders, ref })).rows[18].ref).toBe(ref);
  expect((await read("thread", { position: "around", ref })).total).toBe(121);
  expect((await read("thread", { folders, position: "day", day: "2023-11-15" })).rows[0].account).toBe(
    "ig:alpha",
  );
  expect((await read("thread", { folders, q: "event 56", partial: true })).count).toBe(1);
  expect((await read("thread", { folders, kind: "versions" })).count).toBe(2);
  expect((await read("thread", { folders, kind: "disputed" })).count).toBe(1);
  expect(await read("analysis", { folders })).toMatchObject({ total: 124, versions: 2, peopleCount: 3 });
  expect((await read("desk", { kind: "open" })).count).toBe(1);
  await lab(investigator, "annotate", { ref, note: "Check source", verdict: "needs context" }, "review");
  const pending = await read("desk", { kind: "needs context" });
  expect(pending.rows[0].ref).toBe(ref);
  const v = await lab(investigator, "item", { ref }, "review");
  await lab(
    investigator,
    "annotate",
    { ref, previous: v.history[0].id, note: "Checked source", verdict: "verified" },
    "review",
  );
  expect((await read("desk", { kind: "verified" })).verified).toBe(1);
  expect((await read("desk", { kind: "needs context" })).count).toBe(0);
  for (const op of ["catalog", "thread", "analysis", "desk"])
    await expect(read(op, { folders }, outsider)).rejects.toThrow(/unavailable/);
  await expect(read("thread", { folders: [folders[1]], ref, position: "around" })).rejects.toThrow(
    /unavailable/,
  );
  await expect(read("thread", { folders: [...folders, folders[0]] })).rejects.toThrow(/unavailable/);
}, 30000);

it("decodes Instagram names and attachment metadata without losing raw strings", async () => {
  const f = new File(
    [
      JSON.stringify({
        thread_path: "inbox/a",
        title: "One",
        messages: [
          {
            timestamp_ms: 1700000000000,
            sender_name: "ZoÃ«",
            content: "cafÃ©",
            photos: [{ uri: "a/1.png" }, { uri: "a/2.png" }],
          },
        ],
      }),
    ],
    "message_1.json",
  );
  const r = await parse(f, { ...defaults, account: "device" });
  expect(r.batch[0]).toMatchObject({
    display: "Zoë",
    body: "café",
    original_name: "ZoÃ«",
    original_text: "cafÃ©",
    filename: "1.png, 2.png",
  });
  await expect(parse(f, defaults)).rejects.toThrow(/account/);
});

it("isolates provider keys, keeps queued work on its original provider, separates caches and revokes pending work", async () => {
  const ask = (op: string, p: any = {}) => lab(admin, op, p, "assist");
  const dispatch = async (op: string, p: any = {}) => {
    await db.exec("set role service_role");
    try {
      return (await db.query<any>("select public.case_dispatch($1,$2,$3,$4) result", [admin, id, op, p]))
        .rows[0].result;
    } finally {
      await db.exec("reset role");
    }
  };
  const a = {
    model: "same",
    key: "stand-in-key-for-one",
    provider: "gemini",
    endpoint: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
  };
  const b = {
    model: "same",
    key: "stand-in-key-for-two",
    provider: "kimi",
    endpoint: "https://api.moonshot.ai/v1/chat/completions",
  };
  const q = { question: "Find the context", q: "uniqueledger" };
  await dispatch("key", a);
  const j = await ask("enqueue", { ...q, provider: a.provider });
  await dispatch("key", b);
  await expect(ask("enqueue", { ...q, provider: a.provider })).rejects.toThrow(/changed/);
  const claim = await dispatch("claim", { id: j.id });
  expect(claim.input.provider).toBe(a.provider);
  expect(claim.key).toBe(a.key);
  await dispatch("finish", {
    id: j.id,
    output: { answer: "Result", citations: [claim.input.evidence[0].ref] },
    tokens_in: 34,
    tokens_out: 21,
    payload: { model: "same" },
  });
  const k = await ask("enqueue", { ...q, provider: b.provider });
  expect(k.status).toBe("queued");
  const history = await ask("feed");
  expect(history.connections).toHaveLength(2);
  expect(JSON.stringify(history)).not.toContain("stand-in-key");
  expect((await lab(investigator, "feed", {}, "assist")).connections).toHaveLength(0);
  expect(history.jobs.find((x: any) => x.id === j.id).cost_usd_est).toBeNull();
  await dispatch("key", { model: a.model, provider: a.provider, endpoint: a.endpoint });
  expect((await ask("enqueue", { ...q, provider: a.provider })).repeat).toBe(true);
  await dispatch("disconnect", { provider: b.provider });
  expect((await ask("feed")).jobs.find((x: any) => x.id === k.id).status).toBe("cancelled");
  expect((await ask("feed")).provider).toBe(a.provider);
  await dispatch("disconnect", { provider: a.provider });
});

it("shares the register, retrieval, source inventory, questions and links while keeping versions and case isolation", async () => {
  const desk = (op: string, p: any = {}, u = admin) => lab(u, op, p, "desk");
  const summary = await desk("summary");
  expect(summary.messages).toBeGreaterThan(100);
  expect((await desk("inventory")).rows[0].sha256).toHaveLength(64);
  const boards = await desk("list", { kind: "board" });
  expect(boards.count).toBe(2);
  expect((await desk("detail", { ref: boards.rows[0].ref })).text).toBe("Review needed");
  const list = await desk("list", { q: "uniqueledger" });
  expect(list.rows[0].kind).toBe("telegram");
  const ref = list.rows[0].ref;
  const record = { title: "What other source can confirm it?", kind: "question", refs: [ref] };
  await expect(desk("save", record, viewer)).rejects.toThrow();
  await expect(desk("save", { ...record, refs: ["M999999999"] })).rejects.toThrow();
  const saved = await desk("save", record, investigator);
  expect((await desk("list", { state: "pending", kind: "question" })).count).toBe(1);
  const saved_filter = { kind: "messages", sort: "oldest", q: "ledger", partial: false };
  const view = await desk("save", { kind: "watch", title: "Ledger timeline", saved_filter });
  const hidden = await desk("remove", view);
  await desk("restore", hidden);
  expect((await desk("list", { kind: "watch" }, viewer)).rows[0].saved_filter).toEqual(saved_filter);
  await expect(desk("save", { kind: "watch", title: "bad", saved_filter: { refs: [ref] } })).rejects.toThrow(
    /filters/,
  );
  const event = await desk("save", { kind: "event", title: "Crossed midnight", ts: "2026-12-21T18:31:00Z" });
  expect((await desk("list", { kind: "event", from: "2026-12-22", to: "2026-12-22" })).rows[0].ref).toBe(
    event.ref,
  );
  expect((await desk("list", { kind: "event", from: "2026-12-21", to: "2026-12-21" })).count).toBe(0);
  expect((await as(outsider, "select case_id from public.case_entries")).length).toBe(0);
  const answered = await desk("save", {
    ...record,
    ref: saved.ref,
    body: "Filed in register",
    state: "answered",
  });
  expect((await desk("entry", saved, viewer)).item.body).toBe("");
  expect((await desk("entry", answered)).history).toHaveLength(2);
  await expect(desk("save", { ...record, ref: saved.ref })).rejects.toThrow(/changed/);
  expect((await desk("list", { kind: "question", q: "register" })).rows[0].ref).toBe(answered.ref);
  const removed = await desk("remove", answered);
  expect((await desk("list", { kind: "question" })).count).toBe(0);
  expect((await desk("removed")).rows[0].ref).toEqual(removed.ref);
  const restored = await desk("restore", removed);
  const link = await desk("save", {
    kind: "link",
    subject: "A",
    object: "B",
    title: "Test link",
    refs: [ref],
  });
  expect((await desk("graph")).rows[0].ref).toBe(link.ref);
  expect((await desk("packet", { refs: [ref, link.ref, restored.ref] })).rows).toHaveLength(3);
  for (const op of ["list", "summary", "graph", "scan", "entry", "packet", "save"])
    await expect(desk(op, restored, outsider)).rejects.toThrow();
  const apply = async (op: string, p: any) => {
    await db.exec("set role service_role");
    try {
      return (await db.query<any>("select public.case_dispatch($1,$2,$3,$4) as r", [admin, id, op, p]))
        .rows[0].r;
    } finally {
      await db.exec("reset role");
    }
  };
  await apply("key", { key: "simulation-placeholder", model: "gpt-4.1-mini" });
  const packet = await desk("packet", {});
  const question = { question: "Draft a brief", workspace: {}, coverage: { ...packet, rows: undefined } };
  const second = await desk("packet", { offset: 32 });
  expect(second.rows.some((r: any) => packet.rows.some((a: any) => a.ref === r.ref))).toBe(false);
  expect(Object.values(packet.breakdown).reduce((a: number, b: any) => a + b, 0)).toEqual(packet.count);
  expect(packet.rows.length).toBe(32);
  await expect(
    lab(
      admin,
      "enqueue",
      { ...question, preview: packet.rows, coverage: { ...question.coverage, count: 1 } },
      "assist",
    ),
  ).rejects.toThrow(/changed/);
  await expect(lab(admin, "enqueue", { ...question, preview: [] }, "assist")).rejects.toThrow(/changed/);
  const job = await lab(admin, "enqueue", { ...question, preview: packet.rows }, "assist");
  const claim = await apply("claim", job);
  expect(claim.input.coverage.count).toBe(packet.count);
  expect(claim.input.coverage.largest_files.length).toBeGreaterThan(0);
  expect(Object.keys(claim.input.coverage.recent_months_ist).length).toBeGreaterThan(0);
  expect(claim.input.evidence).toEqual(packet.rows);
  expect(claim.input.evidence.some((r: any) => r.kind === "question")).toBe(true);
  await apply("fail", { ...job, code: "format" });
  await desk("save", { ...record, ref: restored.ref, title: "Updated question", state: "review" });
  await expect(lab(admin, "enqueue", { ...question, preview: packet.rows }, "assist")).rejects.toThrow(
    /changed/,
  );
  await apply("disconnect", {});
}, 90000);
