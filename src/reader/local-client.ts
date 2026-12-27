declare const OFFLINE_WORKER: string;
let worker: Worker | undefined,
  seq = 0;
const jobs = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
export function run(op: string, p: unknown): Promise<any> {
  if (!worker) {
    const url = OFFLINE_WORKER
      ? URL.createObjectURL(new Blob([OFFLINE_WORKER], { type: "text/javascript" }))
      : "./read-worker.js";
    worker = new Worker(url);
    if (OFFLINE_WORKER) URL.revokeObjectURL(url);
    worker.onmessage = ({ data }) => {
      const job = jobs.get(data.seq);
      jobs.delete(data.seq);
      if (data.error) job?.reject(new Error(data.error));
      else job?.resolve(data.value);
    };
    worker.onerror = () => {
      for (const job of jobs.values())
        job.reject(Error("The reader was interrupted. Reload and open the export again."));
      jobs.clear();
      worker?.terminate();
      worker = undefined;
    };
  }
  return new Promise((resolve, reject) => {
    jobs.set(++seq, { resolve, reject });
    worker!.postMessage({ seq, op, p });
  });
}
// Local build dependency for the shared chat screens. No network client or account initialization.
export const need = () => ({
  rpc: (_: string, args: { op: string; p: unknown }) => ({
    abortSignal: async () => {
      const data = await run(args.op, args.p);
      return { data, error: null, status: 200 };
    },
  }),
});
