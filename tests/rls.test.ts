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
  await backend("disconnect");
  expect((await ask("feed")).last4).toBeNull();
});
it("passes the portable rollback proof for hosted projects", async () => {
  await db.exec(readFileSync("tests/hosted-workflow.sql", "utf8"));
});
