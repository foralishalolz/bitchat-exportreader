import { expect, it } from "vitest";
import { validateProject } from "../src/cloud/client";

const ref = "aaaaaaaaaaaaaaaaaaaa";
const url = "https://" + ref + ".supabase.co";
const token = (role: string, project = ref) =>
  ["test", btoa(JSON.stringify({ ref: project, role })), "test"].join(".");
it("accepts an anon key only for its own project", () => {
  const key = token("anon");
  expect(validateProject({ url: url + "/", key })).toEqual({ url, key });
  expect(() => validateProject({ url, key: token("anon", "wrong-project") })).toThrow();
});
it("rejects privileged keys and destinations outside Supabase", () => {
  for (const key of ["sb_secret_test", token("service_role"), token("authenticated"), ""]) {
    expect(() => validateProject({ url, key })).toThrow();
  }
  expect(() => validateProject({ url: url + ".example.com", key: token("anon") })).toThrow();
});
