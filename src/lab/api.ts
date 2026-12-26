import { need } from "../cloud/client";
export type RecordData = Record<string, any>;
export const number = (n: number) => n.toLocaleString("en-US");
export const date = (ts: string) =>
  ts
    ? new Date(ts).toLocaleString("en-GB", {
        timeZone: "Asia/Kolkata",
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23",
      }) + " IST"
    : "Undated";
export const sender = (m: RecordData) =>
  m.display ||
  (/^(?:user)?-?\d+$/.test(m.sender) ? "User " + m.sender.replace(/^user/, "") : m.sender) ||
  "Unknown sender";
export async function rpc(
  name: string,
  cid: string,
  op: string,
  p: RecordData = {},
  retry?: (n: number) => void,
): Promise<any> {
  for (let i = 0; ; i++) {
    const { data, error, status } = await need()
      .rpc("case_" + name, { cid, op, p })
      .abortSignal(AbortSignal.timeout(40000));
    if (!error) return data;
    if (
      !retry ||
      i >= 3 ||
      !(
        !status ||
        [408, 429, 502, 503, 504].includes(status) ||
        ["57014", "40P01", "40001"].includes(error.code)
      )
    )
      throw Error(
        error.code === "P0001" || error.code === "42501"
          ? error.message
          : error.code === "PGRST202"
            ? "Run the latest database migrations."
            : "Request interrupted. Retry from the saved checkpoint. " + (error.code || status),
      );
    retry(i + 1);
    await new Promise((ok) => setTimeout(ok, 700 * 2 ** i));
  }
}
