import { Archive } from "./engine";
const archive = new Archive();
self.onmessage = async ({ data: { seq, op, p } }) => {
  try {
    const value = op === "add" ? await archive.add(p.file, p.account, p.order) : archive.handle(op, p);
    self.postMessage({ seq, value });
  } catch (e) {
    self.postMessage({ seq, error: (e as Error).message });
  }
};
