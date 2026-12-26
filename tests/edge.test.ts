import { it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
afterEach(() => vi.unstubAllGlobals());
it("preserves platform verification on assistant deployments", () => {
  const config = readFileSync("supabase/config.toml", "utf8");
  const section = config.split("[functions.case-assistant]")[1]?.split(/^\[/m)[0];
  expect(section).toMatch(/^verify_jwt\s*=\s*true\s*$/m);
});
it("authenticates the worker, runs one unit, records the exact provider request and returns no credentials", async () => {
  let handler: any;
  const work: Promise<unknown>[] = [];
  const submissions: any[] = [];
  const input = { model: "gpt-4.1-mini", evidence: [{ ref: "M8", text: "Synthetic entry" }] };
  vi.stubGlobal("Deno", {
    env: { get: (k: string) => (k === "SUPABASE_URL" ? "https://local.invalid" : "placeholder") },
    serve: (fn: any) => (handler = fn),
  });
  vi.stubGlobal("EdgeRuntime", { waitUntil: (p: Promise<unknown>) => work.push(p) });
  const endpoint = "https://local.invalid";
  let providerBody: any;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: any) => {
      if (url === endpoint + "/auth/v1/user") {
        if (init.headers.Authorization !== "Bearer test") return Response.json({}, { status: 401 });
        return Response.json({ id: "authenticated" });
      }
      if (url === endpoint + "/rest/v1/rpc/case_dispatch") {
        const p = JSON.parse(init.body);
        submissions.push(p);
        return Response.json(p.op === "claim" ? { input, key: "stand-in-private-value" } : {});
      }
      if (url === "https://api.openai.com/v1/chat/completions") {
        providerBody = JSON.parse(init.body);
        return Response.json({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  answer: "Entry",
                  citations: ["M8"],
                  proposal: { ref: "M9", note: "Unsupported", label: "No" },
                }),
              },
            },
          ],
          usage: { prompt_tokens: 100, completion_tokens: 25 },
        });
      }
      throw Error("Unexpected endpoint");
    }),
  );
  const { validate } = await import("../supabase/functions/case-assistant/index");
  expect(() => validate({ answer: "hello", citations: ["M7"] }, input)).toThrow(/citation/);
  expect((await handler(new Request(endpoint, { method: "POST" }))).status).toBe(401);
  const expired = await handler(
    new Request(endpoint, {
      method: "POST",
      headers: { authorization: "Bearer expired" },
      body: JSON.stringify({ op: "run", cid: "case", id: "job" }),
    }),
  );
  expect(expired.status).toBe(401);
  expect(submissions).toHaveLength(0);
  const call = await handler(
    new Request(endpoint, {
      method: "POST",
      headers: { authorization: "Bearer test" },
      body: JSON.stringify({ me: "pretend", op: "run", id: "job", cid: "case" }),
    }),
  );
  expect(await call.json()).toEqual({ accepted: true });
  await Promise.all(work);
  expect(submissions.length).toBe(2);
  expect(submissions[0].me).toBe("authenticated");
  expect(submissions[1].p.payload).toEqual(providerBody);
  expect(submissions[1].p.output.proposal).toBeNull();
  expect(submissions[1].p.cost).toBeCloseTo(0.00008, 7);
  expect(JSON.stringify(submissions)).not.toContain("stand-in-private-value");
});
