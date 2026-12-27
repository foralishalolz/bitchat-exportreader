import { it, expect } from "vitest";
import { zipSync, strToU8 } from "fflate";
import { Archive } from "../src/reader/engine";
import { istDay } from "../src/lab/TimelineRail";
function sample(n = 112) {
  const messages = Array.from({ length: n }, (_, i) => ({
    id: i + 1,
    sender_id: 74,
    date: Date.UTC(2025, 7, 5, 18, 29 + i) / 1000,
    text: "Receipt " + i,
  }));
  const zip = zipSync({
    "account_7/group_12/messages.json": strToU8(JSON.stringify({ chat: { name: "Group" }, messages })),
  });
  return new File([new Uint8Array(zip)], "group.zip");
}
it("keeps files in an isolated reader, skips re-opened files and paginates without gaps", async () => {
  const a = new Archive();
  const o = await a.add(sample(), "", "auto");
  expect(o).toMatchObject({ files: 1, total: 112, ref: "M112" });
  const duplicate = await a.add(sample(), "", "auto");
  expect(duplicate.duplicate).toBe(true);
  const folders = a.handle("catalog", { platform: "tg" }).rows.map((r: { id: string }) => r.id);
  const last = a.handle("thread", { folders, position: "last", q: "receipt", partial: true });
  expect(last).toMatchObject({ count: 112, older: true, newer: false });
  const prev = a.handle("thread", { folders, position: "before", ref: last.rows[0].ref });
  const front = a.handle("thread", { folders, position: "before", ref: prev.rows[0].ref });
  expect([...front.rows, ...prev.rows, ...last.rows].map((m) => m.idx)).toEqual(
    Array.from({ length: 112 }, (_, i) => i),
  );
  const next = a.handle("thread", { folders, position: "after", ref: prev.rows.at(-1).ref });
  expect(next.rows).toEqual(last.rows);
  expect(istDay(front.rows[0].ts)).toBe("2025-08-05");
  expect(a.handle("thread", { folders, position: "day", day: "2025-08-06" }).rows[0].ref).toBe("M2");
  expect(a.handle("item", { ref: "M2" }).item).toMatchObject({
    mid: "2",
    sender: "74",
    idx: 1,
    name: "Group",
  });
  expect(new Archive().handle("catalog", {}).count).toBe(0);
});
it("reads WhatsApp, Instagram and Telegram together and returns each hit to its original chat", async () => {
  const a = new Archive();
  await a.add(sample(3), "", "auto");
  await a.add(
    new File(
      ["05/08/25, 8:00 pm - A: Receipt sent\nsecond line\n05/08/25, 8:00 pm - B: Looks good"],
      "WhatsApp Chat with B.txt",
    ),
    "work,first",
    "dmy",
  );
  await a.add(
    new File(
      [
        JSON.stringify({
          title: "Inbox",
          messages: [
            {
              timestamp_ms: Date.UTC(2025, 7, 12, 2),
              sender_name: "B",
              content: "Receipt sent",
              photos: [{ uri: "p/item.jpg" }],
            },
          ],
        }),
      ],
      "message_1.json",
    ),
    "",
    "auto",
  );
  const folders = a.handle("catalog", {}).rows.map((r: { id: string }) => r.id);
  const combined = a.handle("thread", { folders, position: "first" });
  expect(combined.count).toBe(6);
  expect(combined.rows.map((m: { ref: string }) => m.ref)).toEqual(["M4", "M5", "M1", "M2", "M3", "M6"]);
  expect(combined.rows[0].body).toBe("Receipt sent\nsecond line");
  const search = a.handle("find", { q: "RECEIPT sent", sort: "recent" });
  expect(search.count).toBe(2);
  expect(search.rows.map((r: { name: string }) => r.name)).toEqual(["Inbox", "B"]);
  const ref = search.rows[0].ref;
  expect(a.handle("thread", { ref, position: "around" }).chats[0].name).toBe("Inbox");
  expect(a.handle("analysis", { folders })).toMatchObject({ total: 6, peopleCount: 4, media: 1, days: 3 });
  expect(a.handle("pin", { ref }).pinned).toBe(true);
  expect(a.handle("thread", { folders, position: "first", kind: "pinned" }).rows[0].filename).toBe(
    "item.jpg",
  );
  expect(a.handle("find", { pins: true }).count).toBe(1);
  expect(a.handle("pin", { ref }).pinned).toBe(false);
  expect(a.handle("find", { pins: true }).count).toBe(0);
  expect(a.handle("catalog", { q: "Inbox" }).count).toBe(1);
});
it("keeps long messages and earlier files intact after malformed inputs", async () => {
  const a = new Archive();
  const text = "🧾".repeat(4000) + " end";
  await a.add(new File(["[11/04/25, 09:00:20] Test: " + text], "_chat.txt"), "", "auto");
  await expect(a.add(new File(["{"], "broken.json"), "", "auto")).rejects.toThrow("Broken JSON");
  expect(a.handle("find", { q: " end" }).rows[0].body).toContain("end");
  expect(a.handle("thread", { ref: "M1", position: "last" }).rows[0].long).toBe(true);
  expect(a.handle("item", { ref: "M1" }).item.body).toEqual(text);
  expect(() => a.handle("thread", { folders: ["absent"] })).toThrow("Choose an open conversation");
});
