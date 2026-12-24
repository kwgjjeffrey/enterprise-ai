import type { Cell, CellResult, InitialTab, Tab } from "./model";

export type Translation = { input: string; rows: number; cols: number };
export type Job =
  | { type: "update"; tabs: Tab[]; cells: Cell[]; full: boolean }
  | { type: "translate"; references: Translation[] }
  | { type: "import"; bytes: Uint8Array }
  | { type: "export" };
type Result = CellResult[] | InitialTab[] | string[] | Uint8Array;
type Request = { resolve: (result: Result) => void; reject: (reason: Error) => void; timer: number };

export class Calculation {
  private worker?: Worker;
  private counter = 0;
  private requests = new Map<number, Request>();

  private start() {
    const worker = new Worker(new URL("./calculation.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }: MessageEvent<{ id: number; result?: Result; error?: string }>) => {
      const request = this.requests.get(data.id);
      if (!request) return;
      clearTimeout(request.timer);
      this.requests.delete(data.id);
      if (data.error || !data.result) request.reject(new Error(data.error || "Calculation failed."));
      else request.resolve(data.result);
    };
    worker.onerror = () => {
      if (this.worker === worker) this.stop("Could not start spreadsheet calculations. Reload to retry.");
    };
    return worker;
  }

  // Fetch and compile the formula engine while the first snapshot travels.
  // A blocked worker is reported through the normal calculation retry path.
  warm() {
    try {
      this.worker ??= this.start();
    } catch {
      // The first update will make a fresh attempt and surface any error.
    }
  }

  run<T extends Result>(job: Job) {
    return new Promise<T>((resolve, reject) => {
      const worker = (this.worker ??= this.start());
      const id = ++this.counter;
      const timer = window.setTimeout(
        () => this.stop("The calculation took too long. Check your formulas and retry."),
        job.type === "import" ? 45_000 : 15_000,
      );
      this.requests.set(id, { resolve: resolve as Request["resolve"], reject, timer });
      worker.postMessage({ id, job }, job.type === "import" ? [job.bytes.buffer] : []);
    });
  }
  stop(reason = "Calculation cancelled.") {
    this.worker?.terminate();
    this.worker = undefined;
    for (const record of this.requests.values()) {
      clearTimeout(record.timer);
      record.reject(new Error(reason));
    }
    this.requests.clear();
  }
}
