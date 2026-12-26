import { parse, chunk } from "./parse";
let parsed: Awaited<ReturnType<typeof parse>>;
self.onmessage = async ({ data }) => {
  try {
    if (data.file) {
      parsed = await parse(data.file, data.options);
      self.postMessage({ ok: parsed.meta });
    } else self.postMessage({ ok: chunk(data.step === "chats" ? parsed.chats : parsed.batch, data.offset) });
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : "Invalid file" });
  }
};
