import { it, expect } from "vitest";
import { activityOutlook } from "../src/lab/forecast";
import { shortestCasePath, extractEntitiesFromText } from "../src/lab/intelligence";
import { missions, templates } from "../src/lab/prompts";
it("keeps separate location, account and contact candidates, with one match per record", () => {
  const entities = extractEntitiesFromText(
    "Contact admin@example.test or @sender in Delhi. Repeat @sender. INR 750. See https://example.test/report",
  );
  expect(entities.filter((e) => e.kind === "username").map((e) => e.value)).toEqual(["@sender"]);
  for (const k of ["email", "amount", "url", "location"])
    expect(entities.some((e) => e.kind === k)).toBe(true);
});
it("returns exact reference paths and skips inferred containment", () => {
  const links = [
    ["A", "B"],
    ["B", "C"],
    ["A", "C"],
    ["D", "E"],
  ].map(([source, target], i) => ({
    source,
    target,
    id: "R" + i,
    label: "knows",
    origin: i === 2 ? "contained" : "register",
  }));
  expect(shortestCasePath(links, "C", "A")).toEqual({ nodes: ["C", "B", "A"], edges: ["R1", "R0"] });
  expect(shortestCasePath(links, "A", "D")).toBeNull();
});
const date = (i: number) => new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10);
const series = Array.from({ length: 93 }, (_, i) => ({ d: date(i), qty: i % 7 === 0 ? 70 : 7 }));
const input = { first: date(0), last: date(92), partial: 0, days: series };
it("forecasts aggregate counts over a fresh seven-day horizon and tests on unseen weeks", () => {
  const a = activityOutlook(input);
  expect(a.history).toHaveLength(84);
  expect(a.outlook?.[0].d).toEqual(date(93));
  expect(a.outlook?.[6].d).toEqual(date(99));
  expect(a.total).toBe(112);
  expect(a.mae).toBe(0);
  expect(a.baseline).toBeGreaterThan(0);
  expect(
    activityOutlook({ ...input, days: series.map((d, i) => (i === 92 ? { ...d, qty: 90000 } : d)) }),
  ).toEqual(a);
  const changed = activityOutlook({
    ...input,
    days: series.map((d, i) => (i === 91 ? { ...d, qty: 800 } : d)),
  });
  expect(changed.method).toBe(a.method);
  expect(changed.mae).toBeCloseTo((800 - series[91].qty) / 14);
});
it("does not project sparse, interrupted or short histories", () => {
  for (const patch of [{ partial: 1 }, { first: date(60) }, { days: series.slice(0, 7) }, { days: [] }])
    expect(activityOutlook({ ...input, ...patch }).outlook).toBeUndefined();
});
it("offers distinct, editable instructions for eight investigative tasks", () => {
  expect(new Set(templates.map((k) => missions[k][1])).size).toBe(8);
});
