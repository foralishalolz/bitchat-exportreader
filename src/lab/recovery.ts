// The server keeps the checkpoint. Cache an encrypted file locally only while this tab can resume it.
const keyName = (id: string) => "casefile.temp." + id;
export const pending = (id: string) => JSON.parse(sessionStorage.getItem(keyName(id)) || "null");
async function useDB(work: (s: IDBObjectStore) => IDBRequest) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open("casefile.recovery", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("files").createIndex("expiry", "expiry");
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  try {
    return await new Promise<any>((resolve, reject) => {
      const t = db.transaction("files", "readwrite"),
        s = t.objectStore("files");
      const stale = s.index("expiry").openKeyCursor(IDBKeyRange.upperBound(Date.now()));
      stale.onsuccess = () => {
        const c = stale.result;
        if (c) {
          s.delete(c.primaryKey);
          c.continue();
        }
      };
      const r = work(s);
      t.oncomplete = () => resolve(r.result);
      t.onabort = () => reject(t.error);
    });
  } finally {
    db.close();
  }
}
export async function clear(id: string) {
  const current = pending(id);
  sessionStorage.removeItem(keyName(id));
  if (current) await useDB((s) => s.delete(current.token)).catch(() => {});
}
export function logout() {
  for (const k of Object.keys(sessionStorage)) {
    if (k.startsWith("casefile.temp.")) void clear(k.slice("casefile.temp.".length));
    if (k.startsWith("casefile.open.")) sessionStorage.removeItem(k);
  }
}
export async function save(id: string, job: string, file: File) {
  await clear(id);
  const token = crypto.randomUUID(),
    iv = crypto.getRandomValues(new Uint8Array(12)),
    raw = crypto.getRandomValues(new Uint8Array(32));
  const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt"]);
  const data = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(id + job) },
    key,
    await file.arrayBuffer(),
  );
  await useDB((s) => s.put({ data, iv, expiry: Date.now() + 86400000 }, token));
  sessionStorage.setItem(keyName(id), JSON.stringify({ job, token, key: [...raw] }));
}
export async function restore(id: string, name: string) {
  const entry = pending(id),
    item = await useDB((s) => s.get(entry.token));
  if (!item || item.expiry < Date.now()) throw Error("Recovery expired");
  const key = await crypto.subtle.importKey("raw", new Uint8Array(entry.key), "AES-GCM", false, ["decrypt"]);
  const bytes = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: item.iv, additionalData: new TextEncoder().encode(id + entry.job) },
    key,
    item.data,
  );
  return new File([bytes], name);
}
