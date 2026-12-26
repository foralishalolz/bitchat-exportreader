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
